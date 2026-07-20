from __future__ import annotations

import asyncio
import base64
import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterator, Protocol

from app.services.voice_presets import VoicePresetError, get_voice_preset_store


logger = logging.getLogger(__name__)
SendEvent = Callable[[str, dict[str, Any]], Any]
_END = object()


class PCMSynthesizer(Protocol):
    sample_rate: int
    channels: int

    def stream_pcm(self, text: str) -> Iterator[bytes]: ...


@dataclass(frozen=True)
class VoiceDescriptor:
    voice_id: str
    display_name: str
    language: str = "en-US"


@dataclass(frozen=True)
class ProviderDescriptor:
    model_id: str
    display_name: str
    license: str
    sample_rate: int
    channels: int
    voices: tuple[VoiceDescriptor, ...]
    installed: bool = True


SynthesizerFactory = Callable[[str], PCMSynthesizer]


class SynthesizerRegistry:
    def __init__(self) -> None:
        self._entries: dict[str, tuple[ProviderDescriptor, SynthesizerFactory]] = {}

    def register(self, descriptor: ProviderDescriptor, factory: SynthesizerFactory) -> None:
        if descriptor.model_id in self._entries:
            raise ValueError(f"Duplicate TTS model id: {descriptor.model_id}")
        self._entries[descriptor.model_id] = (descriptor, factory)

    def descriptor(self, model_id: str) -> ProviderDescriptor:
        try:
            return self._entries[model_id][0]
        except KeyError as exc:
            raise ValueError(f"Unsupported TTS model: {model_id}") from exc

    def create(self, model_id: str, voice_id: str) -> PCMSynthesizer:
        descriptor, factory = self._entries.get(model_id, (None, None))
        if descriptor is None or factory is None:
            raise ValueError(f"Unsupported TTS model: {model_id}")
        valid_voices = {voice.voice_id for voice in descriptor.voices}
        if voice_id not in valid_voices:
            raise ValueError(f"Unsupported voice '{voice_id}' for {model_id}")
        return factory(voice_id)

    def catalog(self) -> list[dict[str, Any]]:
        return [
            {**descriptor.__dict__, "voices": [voice.__dict__ for voice in descriptor.voices]}
            for descriptor, _factory in self._entries.values()
        ]


class ModelManager:
    """Keeps exactly one model/voice pair resident in memory."""

    def __init__(self, registry: SynthesizerRegistry) -> None:
        self.registry = registry
        self._synthesizer: PCMSynthesizer | None = None
        self.selection: tuple[str, str] | None = None
        self.last_selection_was_reused = False

    def select(self, model_id: str, voice_id: str) -> PCMSynthesizer:
        selection = (model_id, voice_id)
        if self._synthesizer is not None and self.selection == selection:
            self.last_selection_was_reused = True
            return self._synthesizer
        self.last_selection_was_reused = False
        previous = self._synthesizer
        self._synthesizer = None
        self.selection = None
        if previous is not None:
            unload = getattr(previous, "unload", None)
            if callable(unload):
                unload()
        selected = self.registry.create(model_id, voice_id)
        self._synthesizer = selected
        self.selection = selection
        return selected


@dataclass
class _Generation:
    generation_id: str
    project_id: str
    message_id: str
    send: SendEvent
    model_id: str = ""
    voice_id: str = ""
    playback_status: tuple[str, float] | None = None
    synthesizer: PCMSynthesizer | None = None
    queue: asyncio.Queue[tuple[int, str] | None] = field(default_factory=asyncio.Queue)
    cancelled: threading.Event = field(default_factory=threading.Event)
    task: asyncio.Task[None] | None = None
    finished: bool = False


class PocketTTSSynthesizer:
    sample_rate = 24_000
    channels = 1

    def __init__(self, voice: str = "anshuman-normal-custom") -> None:
        self.voice = voice
        self._model: Any = None
        self._voice_state: Any = None
        self.last_load_time_ms: float | None = None

    def stream_pcm(self, text: str) -> Iterator[bytes]:
        self._ensure_loaded()
        for audio in self._model.generate_audio_stream(self._voice_state, text):
            yield _float_audio_to_pcm16(audio)

    def _ensure_loaded(self) -> None:
        if self._model is not None and self._voice_state is not None:
            return
        started = time.perf_counter()
        import torch
        from pocket_tts import TTSModel

        torch.set_num_threads(2)
        try:
            torch.set_num_interop_threads(1)
        except RuntimeError:
            logger.warning("Torch inter-op thread pool was already initialized")
        try:
            self._model = TTSModel.load_model(language="english")
            preset_path = get_voice_preset_store().artifact_path("pocket-tts", self.voice)
            self._voice_state = self._model.get_state_for_audio_prompt(preset_path)
            self.sample_rate = int(self._model.sample_rate)
            self.last_load_time_ms = round((time.perf_counter() - started) * 1000, 2)
        except Exception:
            self._voice_state = None
            self._model = None
            raise

    def unload(self) -> None:
        self._voice_state = None
        self._model = None


class PiperSynthesizer:
    sample_rate = 22_050
    channels = 1

    def __init__(self, model_path: Path, voice_id: str) -> None:
        self.model_path = model_path
        self.voice_id = voice_id
        self._model: Any = None
        self.last_load_time_ms: float | None = None

    def stream_pcm(self, text: str) -> Iterator[bytes]:
        self._ensure_loaded()
        from piper.config import SynthesisConfig

        config = SynthesisConfig()
        for chunk in self._model.synthesize(text, config):
            self.sample_rate = int(chunk.sample_rate)
            self.channels = int(chunk.sample_channels)
            yield bytes(chunk.audio_int16_bytes)

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        if not self.model_path.exists():
            raise RuntimeError(f"Piper voice is not installed: {self.voice_id}")
        started = time.perf_counter()
        from piper import PiperVoice

        self._model = PiperVoice.load(str(self.model_path))
        self.last_load_time_ms = round((time.perf_counter() - started) * 1000, 2)
        config = getattr(self._model, "config", None)
        if config is not None:
            self.sample_rate = int(getattr(config, "sample_rate", self.sample_rate))

    def unload(self) -> None:
        self._model = None


def _piper_model_path(root: Path) -> Path:
    direct = root / "piper" / "en_US-lessac-medium.onnx"
    nested = root / "piper" / "en" / "en_US" / "lessac" / "medium" / "en_US-lessac-medium.onnx"
    return direct if direct.exists() or not nested.exists() else nested


def build_default_registry(model_root: Path | None = None) -> SynthesizerRegistry:
    root = model_root or Path.home() / ".studybuddy" / "models"
    registry = SynthesizerRegistry()
    try:
        get_voice_preset_store().artifact_path("pocket-tts", "anshuman-normal-custom")
        pocket_installed = True
    except VoicePresetError:
        pocket_installed = False
    registry.register(
        ProviderDescriptor(
            "pocket-tts", "Pocket TTS", "MIT", 24_000, 1,
            (VoiceDescriptor("anshuman-normal-custom", "Anshuman (default)"),),
            installed=pocket_installed,
        ),
        lambda voice: PocketTTSSynthesizer(voice=voice),
    )
    piper_model_path = _piper_model_path(root)
    registry.register(
        ProviderDescriptor(
            "piper", "Piper (fallback)", "GPL-3.0", 22_050, 1,
            (VoiceDescriptor("en_US-lessac-medium", "Lessac (US English)"),),
            installed=piper_model_path.exists(),
        ),
        lambda voice: PiperSynthesizer(piper_model_path, voice),
    )
    return registry


class TTSGenerationManager:
    """Owns the one globally active, FIFO TTS generation."""

    def __init__(self, model_manager: ModelManager | None = None) -> None:
        self._model_manager = model_manager or ModelManager(build_default_registry())
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tts-synthesis")
        self._active_id: str | None = None
        self._generations: dict[str, _Generation] = {}
        self._lock = asyncio.Lock()
        self._playback_events: dict[str, asyncio.Event] = {}

    async def begin(
        self,
        project_id: str,
        message_id: str,
        send: SendEvent,
        *,
        model_id: str | None = None,
        voice_id: str | None = None,
    ) -> str:
        async with self._lock:
            if self._active_id:
                await self._cancel_locked(self._active_id)
            selected_model = model_id or "pocket-tts"
            selected_voice = voice_id or "anshuman-normal-custom"
            synthesizer = self._model_manager.select(selected_model, selected_voice)
            generation_id = f"tts_{uuid.uuid4().hex}"
            generation = _Generation(
                generation_id, project_id, message_id, send,
                model_id=selected_model, voice_id=str(selected_voice), synthesizer=synthesizer,
            )
            self._generations[generation_id] = generation
            self._active_id = generation_id
            await _send(send, "TTS_START", {
                "project_id": project_id,
                "message_id": message_id,
                "generation_id": generation_id,
                "model_id": generation.model_id,
                "voice_id": generation.voice_id,
                "sample_rate": synthesizer.sample_rate,
                "channels": getattr(synthesizer, "channels", 1),
                "encoding": "pcm_s16le",
            })
            generation.task = asyncio.create_task(self._consume(generation))
            return generation_id

    async def enqueue(self, generation_id: str, sentence_index: int, text: str) -> bool:
        generation = self._generations.get(generation_id)
        if not generation or generation.cancelled.is_set() or generation.finished:
            return False
        await generation.queue.put((sentence_index, text))
        return True

    async def finish(self, generation_id: str) -> None:
        generation = self._generations.get(generation_id)
        if generation and not generation.finished:
            await generation.queue.put(None)

    async def cancel(self, generation_id: str) -> None:
        async with self._lock:
            await self._cancel_locked(generation_id)

    async def wait(self, generation_id: str) -> None:
        generation = self._generations.get(generation_id)
        if generation and generation.task:
            await generation.task

    async def report_playback_status(self, generation_id: str, outcome: str, audio_played_ms: float) -> None:
        generation = self._generations.get(generation_id)
        if generation is None:
            return
        generation.playback_status = (outcome, audio_played_ms)
        event = self._playback_events.get(generation_id)
        if event is not None:
            event.set()

    async def _cancel_locked(self, generation_id: str) -> None:
        generation = self._generations.get(generation_id)
        if not generation or generation.cancelled.is_set() or generation.finished:
            return
        self._playback_events[generation_id] = asyncio.Event()
        generation.cancelled.set()
        while not generation.queue.empty():
            try:
                generation.queue.get_nowait()
            except asyncio.QueueEmpty:
                break
        await generation.queue.put(None)
        if self._active_id == generation_id:
            self._active_id = None

    async def _consume(self, generation: _Generation) -> None:
        chunk_count = 0
        synthesis_error: Exception | None = None
        try:
            while not generation.cancelled.is_set():
                item = await generation.queue.get()
                if item is None:
                    break
                sentence_index, sentence_text = item
                assert generation.synthesizer is not None
                iterator = generation.synthesizer.stream_pcm(sentence_text)
                sequence = 0
                try:
                    while not generation.cancelled.is_set():
                        chunk = await asyncio.get_running_loop().run_in_executor(
                            self._executor, _next_or_end, iterator
                        )
                        if chunk is _END:
                            break
                        if generation.cancelled.is_set() or self._active_id != generation.generation_id:
                            break
                        await _send(generation.send, "TTS_CHUNK", {
                            "project_id": generation.project_id,
                            "message_id": generation.message_id,
                            "generation_id": generation.generation_id,
                            "model_id": generation.model_id,
                            "voice_id": generation.voice_id,
                            "sentence_index": sentence_index,
                            "sentence_text": sentence_text,
                            "sequence": sequence,
                            "sample_rate": generation.synthesizer.sample_rate,
                            "channels": getattr(generation.synthesizer, "channels", 1),
                            "audio_base64": base64.b64encode(chunk).decode("ascii"),
                        })
                        sequence += 1
                        chunk_count += 1
                finally:
                    await asyncio.get_running_loop().run_in_executor(
                        self._executor, _close_iterator, iterator
                    )
        except Exception as exc:
            if generation.cancelled.is_set():
                return
            synthesis_error = exc
            logger.exception("TTS generation failed")
            await _send(generation.send, "TTS_ERROR", {
                "project_id": generation.project_id,
                "message_id": generation.message_id,
                "generation_id": generation.generation_id,
                "model_id": generation.model_id,
                "voice_id": generation.voice_id,
                "code": "tts_generation_failed",
                "retryable": True,
                "message": str(exc),
            })
        finally:
            generation.finished = True
            if self._active_id == generation.generation_id:
                self._active_id = None
            status = "cancelled" if generation.cancelled.is_set() else ("failure" if synthesis_error is not None else "success")
            if status == "cancelled":
                wait_event = self._playback_events.pop(generation.generation_id, None)
                if wait_event is not None:
                    try:
                        await asyncio.wait_for(wait_event.wait(), timeout=1.5)
                    except asyncio.TimeoutError:
                        pass
            await _send(generation.send, "TTS_DONE", {
                "project_id": generation.project_id,
                "message_id": generation.message_id,
                "generation_id": generation.generation_id,
                "model_id": generation.model_id,
                "voice_id": generation.voice_id,
                "cancelled": generation.cancelled.is_set(),
                "status": status,
                "metrics": {"chunk_count": chunk_count},
            })


async def _send(send: SendEvent, event: str, data: dict[str, Any]) -> None:
    result = send(event, data)
    if asyncio.iscoroutine(result):
        await result


def _next_or_end(iterator: Iterator[bytes]) -> bytes | object:
    try:
        return next(iterator)
    except StopIteration:
        return _END


def _close_iterator(iterator: Iterator[bytes]) -> None:
    close = getattr(iterator, "close", None)
    if callable(close):
        close()


def _float_audio_to_pcm16(audio: Any) -> bytes:
    import numpy as np

    if hasattr(audio, "detach"):
        audio = audio.detach().cpu().numpy()
    values = np.asarray(audio, dtype=np.float32).reshape(-1)
    return (np.clip(values, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()


_manager: TTSGenerationManager | None = None


def get_tts_manager() -> TTSGenerationManager:
    global _manager
    if _manager is None:
        _manager = TTSGenerationManager()
    return _manager
