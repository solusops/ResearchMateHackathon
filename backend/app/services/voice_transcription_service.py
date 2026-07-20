from __future__ import annotations

import logging
import math
import os
import re
import tempfile
import time
import wave
from array import array
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Literal, cast

from app.services.pause_detection_service import PauseDetectionService
from app.services.transcript_diagnostics import repetition_diagnostics
from app.services.transcription_service import STTResult, STTSegment, TranscriptionService
from app.services.voice_telemetry import record_voice_event

logger = logging.getLogger(__name__)

VoiceTarget = Literal["chat", "buddy", "paper_question", "note", "search"]
VOICE_TARGETS: tuple[VoiceTarget, ...] = ("chat", "buddy", "paper_question", "note", "search")


@dataclass(frozen=True)
class VoiceTargetPolicy:
    expose_pause_text: bool = True
    preserve_self_corrections: bool = True
    destructive_trimming: bool = False
    max_audio_duration_ms: float | None = None
    auto_submit: bool = False


VOICE_TARGET_POLICIES: dict[VoiceTarget, VoiceTargetPolicy] = {
    target: VoiceTargetPolicy() for target in VOICE_TARGETS
}


@dataclass(frozen=True)
class VoiceAudioInput:
    content: bytes
    mime_type: str = "application/octet-stream"


@dataclass
class VoiceDiagnostics:
    segment_count: int = 0
    avg_logprob_weighted: float | None = None
    min_segment_avg_logprob: float | None = None
    max_no_speech_prob: float | None = None
    repetition_detected: bool = False
    low_energy_audio: bool = False

    def model_dump(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class VoiceTranscriptResult:
    transcript: str
    pause_text: str
    pauses: list[dict[str, Any]]
    segments: list[dict[str, Any]]
    words: list[dict[str, Any]]
    audio_duration_ms: float
    inference_time_ms: float
    total_backend_time_ms: float
    backend: str
    model: str
    fallback_used: bool
    warnings: list[str]
    diagnostics: VoiceDiagnostics
    request_id: str
    target: VoiceTarget
    success: bool
    error: str | None = None

    def model_dump(self) -> dict[str, Any]:
        value = asdict(self)
        value["text"] = self.transcript  # Temporary transport compatibility.
        value["stt_inference_time_ms"] = self.inference_time_ms
        return value


class VoiceTranscriptionService:
    _instance: "VoiceTranscriptionService | None" = None

    def __init__(self) -> None:
        self._stt = TranscriptionService.get()
        self._pause_detector = PauseDetectionService()

    @classmethod
    def get(cls) -> "VoiceTranscriptionService":
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    @property
    def is_available(self) -> bool:
        return self._stt.is_available

    def is_model_loading(self) -> bool:
        return self._stt.is_model_loading()

    @property
    def model_config(self):
        return self._stt.model_config

    def transcribe_voice(
        self,
        audio: VoiceAudioInput,
        target: VoiceTarget,
        project_id: str | None = None,
        request_id: str | None = None,
    ) -> VoiceTranscriptResult:
        request_id = request_id or _new_request_id()
        target = validate_voice_target(target)
        started = time.perf_counter()
        wav_path: str | None = None
        result: STTResult | None = None
        transcript = ""
        diagnostic_transcript = ""
        pause_text = ""
        pauses: list[dict[str, Any]] = []
        warnings: list[str] = []
        audio_duration_ms = 0.0
        diagnostics = VoiceDiagnostics()
        model_config = self._stt.model_config
        fallback_used = False

        try:
            if not audio.content:
                raise ValueError("missing_audio")
            if not self._stt.is_available:
                warnings.append("stt_backend_unavailable")
                raise RuntimeError("stt_backend_unavailable")

            wav_path, audio_duration_ms = _decode_normalize_audio(audio)
            energy = _wav_energy(wav_path)
            pause_detector_name = os.getenv("STT_DEFAULT_PAUSE_DETECTOR", "silero").strip().lower()
            if pause_detector_name not in {"rms_energy", "silero"}:
                pause_detector_name = "silero"
            pause_result = self._pause_detector.detect(wav_path, pause_detector_name)
            fallback_used = bool(pause_result.fallback_used)
            if pause_result.fallback_used or pause_result.error:
                warnings.append("pause_detector_fallback")

            result = self._stt.transcribe(
                wav_path, include_word_timestamps=False,
            )
            if not result.success:
                raise RuntimeError(result.error or "stt_failed")
            transcript = result.transcript.strip()
            diagnostic_transcript = transcript
            diagnostics = _build_diagnostics(result.segments or [], transcript, energy)
            warnings.extend(_diagnostic_warnings(diagnostics))

            if _should_suppress_low_energy_filler(transcript, energy):
                transcript = ""
                diagnostics.low_energy_audio = True
                warnings.extend(["low_energy_audio", "silence_hallucination_suppressed"])
            if not transcript:
                warnings.append("empty_transcript")

            pause_aware = self._pause_detector.build_pause_text(
                transcript,
                result.segments,
                pause_result.pauses,
            )
            pause_text = pause_aware.pause_text
            pauses = [pause.model_dump() for pause in pause_result.pauses]
            total_ms = round((time.perf_counter() - started) * 1000, 2)
            voice_result = VoiceTranscriptResult(
                transcript=transcript,
                pause_text=pause_text,
                pauses=pauses,
                segments=[segment.model_dump() for segment in (result.segments or [])],
                words=[word.model_dump() for word in (result.words or [])],
                audio_duration_ms=audio_duration_ms,
                inference_time_ms=result.inference_time_ms,
                total_backend_time_ms=total_ms,
                backend=model_config.backend,
                model=model_config.model,
                fallback_used=fallback_used,
                warnings=_dedupe(warnings),
                diagnostics=diagnostics,
                request_id=request_id,
                target=target,
                success=True,
            )
            self._record_result(voice_result, project_id, diagnostic_transcript=diagnostic_transcript)
            logger.info(
                "Voice transcription complete request=%s target=%s backend=%s model=%s "
                "audio_ms=%.2f inference_ms=%.2f total_backend_ms=%.2f chars=%d "
                "pauses=%d fallback=%s warnings=%s",
                request_id,
                target,
                voice_result.backend,
                voice_result.model,
                voice_result.audio_duration_ms,
                voice_result.inference_time_ms,
                voice_result.total_backend_time_ms,
                len(voice_result.transcript),
                len(voice_result.pauses),
                voice_result.fallback_used,
                ",".join(voice_result.warnings) or "none",
            )
            return voice_result
        except Exception as exc:
            total_ms = round((time.perf_counter() - started) * 1000, 2)
            error = _error_code(exc)
            if error == "stt_backend_unavailable":
                warnings.append("stt_backend_unavailable")
            voice_result = VoiceTranscriptResult(
                transcript=transcript,
                pause_text=pause_text,
                pauses=pauses,
                segments=[segment.model_dump() for segment in (result.segments or [])] if result else [],
                words=[word.model_dump() for word in (result.words or [])] if result else [],
                audio_duration_ms=audio_duration_ms,
                inference_time_ms=result.inference_time_ms if result else 0.0,
                total_backend_time_ms=total_ms,
                backend=model_config.backend,
                model=model_config.model,
                fallback_used=fallback_used,
                warnings=_dedupe(warnings),
                diagnostics=diagnostics,
                request_id=request_id,
                target=target,
                success=False,
                error=error,
            )
            self._record_result(voice_result, project_id, include_transcript=True)
            logger.warning("Voice transcription failed request=%s error=%s", request_id, error)
            return voice_result
        finally:
            if wav_path:
                Path(wav_path).unlink(missing_ok=True)

    def _record_result(
        self,
        result: VoiceTranscriptResult,
        project_id: str | None,
        include_transcript: bool = False,
        diagnostic_transcript: str | None = None,
    ) -> None:
        diagnostic_result = any(
            warning in {
                "low_segment_confidence",
                "high_no_speech_probability",
                "low_energy_audio",
                "silence_hallucination_suppressed",
                "repetition_detected",
            }
            for warning in result.warnings
        )
        payload: dict[str, Any] = {
            "request_id": result.request_id,
            "project_id": project_id,
            "target": result.target,
            "backend": result.backend,
            "model": result.model,
            "audio_duration_ms": result.audio_duration_ms,
            "inference_time_ms": result.inference_time_ms,
            "total_backend_time_ms": result.total_backend_time_ms,
            "transcript_char_count": len(result.transcript),
            "pause_count": len(result.pauses),
            "fallback_used": result.fallback_used,
            "warning_codes": result.warnings,
            "diagnostics": result.diagnostics.model_dump(),
            "success": result.success,
            "error": result.error,
        }
        if include_transcript or diagnostic_result:
            payload["transcript"] = diagnostic_transcript if diagnostic_transcript is not None else result.transcript
            payload["pause_text"] = result.pause_text
        record_voice_event("voice_transcription", payload)
        if not result.success:
            record_voice_event("voice_error", payload)


def transcribe_voice(
    audio: VoiceAudioInput,
    target: VoiceTarget,
    project_id: str | None = None,
    request_id: str | None = None,
) -> VoiceTranscriptResult:
    return VoiceTranscriptionService.get().transcribe_voice(audio, target, project_id, request_id)


def validate_voice_target(value: str) -> VoiceTarget:
    normalized = str(value or "").strip().lower()
    if normalized not in VOICE_TARGETS:
        raise ValueError("invalid_voice_target")
    return cast(VoiceTarget, normalized)


def _decode_normalize_audio(audio: VoiceAudioInput) -> tuple[str, float]:
    raw_path: str | None = None
    wav_path = tempfile.NamedTemporaryFile(suffix=".wav", delete=False).name
    container = None
    try:
        suffix = _audio_suffix(audio.mime_type)
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as raw:
            raw.write(audio.content)
            raw_path = raw.name
        import av  # type: ignore

        container = av.open(raw_path)
        stream = next((item for item in container.streams if item.type == "audio"), None)
        if stream is None:
            raise ValueError("no_audio_stream")
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        normalized = bytearray()
        for frame in container.decode(stream):
            frames = resampler.resample(frame) or []
            if not isinstance(frames, list):
                frames = [frames]
            for item in frames:
                pcm = item.to_ndarray().reshape(-1).astype("<i2", copy=False)
                normalized.extend(pcm.tobytes())
        flushed = resampler.resample(None) or []
        if not isinstance(flushed, list):
            flushed = [flushed]
        for item in flushed:
            pcm = item.to_ndarray().reshape(-1).astype("<i2", copy=False)
            normalized.extend(pcm.tobytes())
        if not normalized:
            raise ValueError("decoded_audio_empty")
        with wave.open(wav_path, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(16000)
            wav.writeframes(normalized)
        return wav_path, round(len(normalized) / 2 / 16000 * 1000, 2)
    except Exception:
        Path(wav_path).unlink(missing_ok=True)
        raise
    finally:
        if container is not None:
            container.close()
        if raw_path:
            Path(raw_path).unlink(missing_ok=True)


def _wav_energy(wav_path: str) -> dict[str, float]:
    with wave.open(wav_path, "rb") as wav:
        samples = array("h")
        samples.frombytes(wav.readframes(wav.getnframes()))
    if not samples:
        return {"rms": 0.0, "peak": 0.0}
    scale = 32768.0
    rms = math.sqrt(sum((sample / scale) ** 2 for sample in samples) / len(samples))
    peak = max(abs(sample) for sample in samples) / scale
    return {"rms": round(rms, 6), "peak": round(peak, 6)}


def _build_diagnostics(
    segments: list[STTSegment],
    transcript: str,
    energy: dict[str, float],
) -> VoiceDiagnostics:
    weighted_total = 0.0
    weight_sum = 0.0
    logprobs: list[float] = []
    no_speech: list[float] = []
    for segment in segments:
        if segment.avg_logprob is not None:
            duration = max(1.0, float((segment.end_ms or 0.0) - (segment.start_ms or 0.0)))
            weighted_total += segment.avg_logprob * duration
            weight_sum += duration
            logprobs.append(segment.avg_logprob)
        if segment.no_speech_prob is not None:
            no_speech.append(segment.no_speech_prob)
    repetition = repetition_diagnostics(transcript)
    low_energy = energy.get("rms", 0.0) <= float(os.getenv("STT_LOW_ENERGY_RMS_MAX", "0.003"))
    return VoiceDiagnostics(
        segment_count=len(segments),
        avg_logprob_weighted=round(weighted_total / weight_sum, 4) if weight_sum else None,
        min_segment_avg_logprob=round(min(logprobs), 4) if logprobs else None,
        max_no_speech_prob=round(max(no_speech), 4) if no_speech else None,
        repetition_detected=bool(repetition["possible_repetition_loop"]),
        low_energy_audio=low_energy,
    )


def _diagnostic_warnings(diagnostics: VoiceDiagnostics) -> list[str]:
    warnings: list[str] = []
    low_logprob = float(os.getenv("STT_LOW_CONFIDENCE_MIN_LOGPROB", "-1.0"))
    high_no_speech = float(os.getenv("STT_HIGH_NO_SPEECH_PROB", "0.6"))
    if diagnostics.min_segment_avg_logprob is not None and diagnostics.min_segment_avg_logprob < low_logprob:
        warnings.append("low_segment_confidence")
    if diagnostics.max_no_speech_prob is not None and diagnostics.max_no_speech_prob > high_no_speech:
        warnings.append("high_no_speech_probability")
    if diagnostics.repetition_detected:
        warnings.append("repetition_detected")
    if diagnostics.low_energy_audio:
        warnings.append("low_energy_audio")
    return warnings


def _should_suppress_low_energy_filler(transcript: str, energy: dict[str, float]) -> bool:
    low_rms = energy.get("rms", 0.0) <= float(os.getenv("STT_SILENCE_HALLUCINATION_RMS_MAX", "0.003"))
    low_peak = energy.get("peak", 0.0) <= float(os.getenv("STT_SILENCE_HALLUCINATION_PEAK_MAX", "0.025"))
    normalized = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", transcript.lower())).strip()
    fillers = {
        "you", "thank you", "thank you very much", "thank you so much", "thanks",
        "thanks very much", "thanks for watching", "thank you for watching",
    }
    return low_rms and low_peak and normalized in fillers


def _audio_suffix(mime_type: str) -> str:
    value = mime_type.lower()
    if "webm" in value:
        return ".webm"
    if "ogg" in value:
        return ".ogg"
    if "mp4" in value or "m4a" in value:
        return ".m4a"
    if "wav" in value:
        return ".wav"
    return ".audio"


def _new_request_id() -> str:
    import uuid
    return f"voice_{uuid.uuid4().hex}"


def _error_code(exc: Exception) -> str:
    message = str(exc).strip("'\"")
    for code in ("invalid_voice_target", "missing_audio", "stt_backend_unavailable", "decoded_audio_empty", "no_audio_stream"):
        if code in message:
            return code
    return "stt_failed"


def _dedupe(values: list[str]) -> list[str]:
    return list(dict.fromkeys(value for value in values if value))
