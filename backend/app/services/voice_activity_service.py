"""Voice activity detection helpers for STT benchmarking.

This service owns VAD-only facts. It does not transcribe and it does not write
benchmark rows; callers decide how VAD output participates in a pipeline.
"""
from __future__ import annotations

import tempfile
import time
import wave
from array import array
from shutil import copyfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

VADEngine = Literal["none", "silero"]
MAX_SAFE_TRIM_RATIO = 0.85
MIN_SPEECH_DURATION_MS = 300.0
SHORT_NO_SPEECH_PASS_THROUGH_MS = 1500.0


@dataclass
class VADResult:
    audio_path: str
    vad_enabled: bool
    vad_engine: str | None
    vad_time_ms: float = 0.0
    speech_duration_ms: float | None = None
    vad_segments_count: int = 0
    speech_regions: list[dict] | None = None
    speech_start_ms: float | None = None
    speech_end_ms: float | None = None
    silence_trimmed_ms: float = 0.0
    trim_ratio: float = 0.0
    fallback_used: bool = False
    fallback_reason: str | None = None
    temp_path: str | None = None
    processed_audio_duration_ms: float | None = None
    error: str | None = None

    def model_dump(self) -> dict:
        return asdict(self)


class VoiceActivityService:
    """Optional VAD preprocessing for 16 kHz mono PCM WAV files."""

    _silero_model = None
    _silero_get_speech_timestamps = None

    def process(self, wav_path: str, engine: str = "none", processed_output_path: str | None = None) -> VADResult:
        normalized = (engine or "none").strip().lower()
        if normalized == "none":
            return self._no_vad(wav_path, processed_output_path)
        if normalized == "silero":
            return self._silero(wav_path, processed_output_path)
        return self._unsupported(wav_path, f"unsupported_vad_engine:{normalized}", normalized, processed_output_path)

    def _no_vad(self, wav_path: str, processed_output_path: str | None = None) -> VADResult:
        duration_ms = _wav_duration_ms(wav_path)
        audio_path = _copy_or_original(wav_path, processed_output_path)
        return VADResult(
            audio_path=audio_path,
            vad_enabled=False,
            vad_engine=None,
            speech_duration_ms=duration_ms,
            vad_segments_count=0,
            speech_regions=[],
            speech_start_ms=None,
            speech_end_ms=None,
            silence_trimmed_ms=0.0,
            trim_ratio=0.0,
            fallback_used=False,
            fallback_reason=None,
            processed_audio_duration_ms=duration_ms,
        )

    def _unsupported(self, wav_path: str, error: str, engine: str, processed_output_path: str | None = None) -> VADResult:
        duration_ms = _wav_duration_ms(wav_path)
        audio_path = _copy_or_original(wav_path, processed_output_path)
        return VADResult(
            audio_path=audio_path,
            vad_enabled=False,
            vad_engine=engine,
            speech_duration_ms=duration_ms,
            vad_segments_count=0,
            speech_regions=[],
            speech_start_ms=None,
            speech_end_ms=None,
            silence_trimmed_ms=0.0,
            trim_ratio=0.0,
            fallback_used=True,
            fallback_reason=error,
            processed_audio_duration_ms=duration_ms,
            error=error,
        )

    def _ten(self, wav_path: str, processed_output_path: str | None = None) -> VADResult:
        start = time.perf_counter()
        try:
            from ten_vad import TenVad  # type: ignore
            import numpy as np  # type: ignore

            samples, sample_rate, channels, sample_width = _read_pcm_wav(wav_path)
            if sample_rate != 16000 or channels != 1 or sample_width != 2:
                raise ValueError("ten_vad_requires_16khz_mono_s16_wav")

            hop_size = 256
            detector = TenVad(hop_size=hop_size, threshold=0.5)
            segments: list[dict] = []
            speech_open = False
            speech_start = 0
            for start_idx in range(0, len(samples), hop_size):
                frame = samples[start_idx:start_idx + hop_size]
                if len(frame) < hop_size:
                    frame = array("h", list(frame) + [0] * (hop_size - len(frame)))
                frame_np = np.asarray(frame, dtype=np.int16)
                _, flags = detector.process(frame_np)
                is_speech = bool(flags)
                if is_speech and not speech_open:
                    speech_open = True
                    speech_start = start_idx
                elif not is_speech and speech_open:
                    speech_open = False
                    segments.append({"start": speech_start, "end": start_idx})
            if speech_open:
                segments.append({"start": speech_start, "end": len(samples)})

            duration_ms = _duration_ms_from_samples(len(samples), sample_rate)
            metrics = _segment_metrics(segments, sample_rate, duration_ms)
            fallback_reason = _fallback_reason(metrics, duration_ms)
            vad_time_ms = round((time.perf_counter() - start) * 1000, 2)

            if fallback_reason:
                audio_path = _copy_or_original(wav_path, processed_output_path)
                return VADResult(
                    audio_path=audio_path,
                    vad_enabled=True,
                    vad_engine="ten",
                    vad_time_ms=vad_time_ms,
                    fallback_used=True,
                    fallback_reason=fallback_reason,
                    processed_audio_duration_ms=duration_ms,
                    **metrics,
                )

            speech_samples = _collect_segments(samples, segments)
            processed_path = _write_pcm_wav(speech_samples, sample_rate, processed_output_path)
            return VADResult(
                audio_path=processed_path,
                vad_enabled=True,
                vad_engine="ten",
                vad_time_ms=vad_time_ms,
                fallback_used=False,
                fallback_reason=None,
                temp_path=None if processed_output_path else processed_path,
                processed_audio_duration_ms=metrics["speech_duration_ms"],
                **metrics,
            )
        except Exception as exc:
            duration_ms = _wav_duration_ms(wav_path)
            audio_path = _copy_or_original(wav_path, processed_output_path)
            return VADResult(
                audio_path=audio_path,
                vad_enabled=True,
                vad_engine="ten",
                vad_time_ms=round((time.perf_counter() - start) * 1000, 2),
                speech_duration_ms=duration_ms,
                vad_segments_count=0,
                speech_regions=[],
                speech_start_ms=None,
                speech_end_ms=None,
                silence_trimmed_ms=0.0,
                trim_ratio=0.0,
                fallback_used=True,
                fallback_reason="vad_error",
                processed_audio_duration_ms=duration_ms,
                error=repr(exc),
            )

    def _silero(self, wav_path: str, processed_output_path: str | None = None) -> VADResult:
        start = time.perf_counter()
        try:
            model, get_speech_timestamps = self._load_silero()
            samples, sample_rate, channels, sample_width = _read_pcm_wav(wav_path)
            if sample_rate != 16000 or channels != 1 or sample_width != 2:
                raise ValueError("silero_vad_requires_16khz_mono_s16_wav")

            import torch  # type: ignore

            wav_tensor = torch.tensor([sample / 32768.0 for sample in samples], dtype=torch.float32)
            timestamps = get_speech_timestamps(wav_tensor, model, sampling_rate=sample_rate, return_seconds=False)
            duration_ms = _duration_ms_from_samples(len(samples), sample_rate)
            metrics = _segment_metrics(timestamps, sample_rate, duration_ms)
            fallback_reason = _fallback_reason(metrics, duration_ms)
            vad_time_ms = round((time.perf_counter() - start) * 1000, 2)

            if fallback_reason:
                audio_path = _copy_or_original(wav_path, processed_output_path)
                return VADResult(
                    audio_path=audio_path,
                    vad_enabled=True,
                    vad_engine="silero",
                    vad_time_ms=vad_time_ms,
                    fallback_used=True,
                    fallback_reason=fallback_reason,
                    processed_audio_duration_ms=duration_ms,
                    **metrics,
                )

            speech_samples = _collect_segments(samples, timestamps)
            temp_path = _write_pcm_wav(speech_samples, sample_rate, processed_output_path)
            return VADResult(
                audio_path=temp_path,
                vad_enabled=True,
                vad_engine="silero",
                vad_time_ms=vad_time_ms,
                fallback_used=False,
                fallback_reason=None,
                temp_path=None if processed_output_path else temp_path,
                processed_audio_duration_ms=metrics["speech_duration_ms"],
                **metrics,
            )
        except Exception as exc:
            duration_ms = _wav_duration_ms(wav_path)
            audio_path = _copy_or_original(wav_path, processed_output_path)
            return VADResult(
                audio_path=audio_path,
                vad_enabled=True,
                vad_engine="silero",
                vad_time_ms=round((time.perf_counter() - start) * 1000, 2),
                speech_duration_ms=duration_ms,
                vad_segments_count=0,
                speech_regions=[],
                speech_start_ms=None,
                speech_end_ms=None,
                silence_trimmed_ms=0.0,
                trim_ratio=0.0,
                fallback_used=True,
                fallback_reason="vad_error",
                processed_audio_duration_ms=duration_ms,
                error=repr(exc),
            )

    def _load_silero(self):
        if self._silero_model is None or self._silero_get_speech_timestamps is None:
            try:
                import torch  # type: ignore

                torch.set_num_threads(1)
            except Exception:
                pass
            from silero_vad import get_speech_timestamps, load_silero_vad  # type: ignore

            try:
                self._silero_model = load_silero_vad(onnx=True)
            except TypeError:
                self._silero_model = load_silero_vad()
            self._silero_get_speech_timestamps = get_speech_timestamps
        return self._silero_model, self._silero_get_speech_timestamps


def _read_pcm_wav(wav_path: str) -> tuple[array, int, int, int]:
    with wave.open(wav_path, "rb") as wav:
        sample_rate = wav.getframerate()
        channels = wav.getnchannels()
        sample_width = wav.getsampwidth()
        frames = wav.readframes(wav.getnframes())
    if sample_width != 2:
        raise ValueError("expected_16bit_pcm_wav")
    samples = array("h")
    samples.frombytes(frames)
    if channels > 1:
        samples = array("h", samples[::channels])
    return samples, sample_rate, channels, sample_width


def _write_pcm_wav(samples: array, sample_rate: int, output_path: str | None = None) -> str:
    path = output_path or tempfile.NamedTemporaryFile(suffix=".wav", delete=False).name
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with wave.open(path, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(samples.tobytes())
    return path


def _copy_or_original(wav_path: str, output_path: str | None = None) -> str:
    if not output_path:
        return wav_path
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    copyfile(wav_path, output_path)
    return output_path


def _collect_segments(samples: array, timestamps: list[dict]) -> array:
    out = array("h")
    for segment in timestamps:
        start = max(0, int(segment.get("start", 0)))
        end = min(len(samples), int(segment.get("end", start)))
        if end > start:
            out.extend(samples[start:end])
    return out


def _wav_duration_ms(wav_path: str) -> float:
    with wave.open(wav_path, "rb") as wav:
        return _duration_ms_from_samples(wav.getnframes(), wav.getframerate())


def _duration_ms_from_samples(sample_count: int, sample_rate: int) -> float:
    return round((sample_count / sample_rate) * 1000, 2) if sample_rate else 0.0


def _segment_metrics(timestamps: list[dict], sample_rate: int, duration_ms: float) -> dict:
    if not timestamps:
        return {
            "speech_duration_ms": 0.0,
            "vad_segments_count": 0,
            "speech_regions": [],
            "speech_start_ms": None,
            "speech_end_ms": None,
            "silence_trimmed_ms": duration_ms,
            "trim_ratio": 1.0 if duration_ms > 0 else 0.0,
        }

    speech_samples = 0
    starts: list[int] = []
    ends: list[int] = []
    for segment in timestamps:
        start = max(0, int(segment.get("start", 0)))
        end = max(start, int(segment.get("end", start)))
        starts.append(start)
        ends.append(end)
        speech_samples += end - start

    speech_duration_ms = _duration_ms_from_samples(speech_samples, sample_rate)
    silence_trimmed_ms = round(max(0.0, duration_ms - speech_duration_ms), 2)
    trim_ratio = round(silence_trimmed_ms / duration_ms, 4) if duration_ms > 0 else 0.0
    return {
        "speech_duration_ms": speech_duration_ms,
        "vad_segments_count": len(timestamps),
        "speech_regions": [
            {
                "start_ms": _duration_ms_from_samples(max(0, int(segment.get("start", 0))), sample_rate),
                "end_ms": _duration_ms_from_samples(max(0, int(segment.get("end", segment.get("start", 0)))), sample_rate),
            }
            for segment in timestamps
        ],
        "speech_start_ms": _duration_ms_from_samples(min(starts), sample_rate),
        "speech_end_ms": _duration_ms_from_samples(max(ends), sample_rate),
        "silence_trimmed_ms": silence_trimmed_ms,
        "trim_ratio": trim_ratio,
    }


def _fallback_reason(metrics: dict, duration_ms: float) -> str | None:
    if metrics["trim_ratio"] > MAX_SAFE_TRIM_RATIO:
        return "trim_ratio_gt_0.85"
    if metrics["speech_duration_ms"] < MIN_SPEECH_DURATION_MS:
        if metrics["vad_segments_count"] == 0 and duration_ms < SHORT_NO_SPEECH_PASS_THROUGH_MS:
            return "short_no_speech_pass_original"
        return "speech_duration_lt_300ms"
    return None


def cleanup_vad_result(result: VADResult) -> None:
    if result.temp_path:
        try:
            Path(result.temp_path).unlink(missing_ok=True)
        except OSError:
            pass
