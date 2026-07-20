"""STT transcription service -> lazy loaded, English-only.

Dictation is optimized for English input: no translation and no language
auto-detection. Model loads in the background at first use, not at startup.
"""
from __future__ import annotations

import logging
import os
import re
import threading
import wave
from urllib.request import Request, urlopen
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Optional

from app.services.voice_benchmark_logger import Timer

logger = logging.getLogger(__name__)
_SHERPA_ONNX_DLL_HANDLES: list[Any] = []

# Default active route is faster-whisper small.en int8. Keep Sherpa ONNX,
# NeMo Parakeet, and whisper.cpp selectable through env for comparisons.
STT_BACKEND = os.getenv("STT_BACKEND", "faster-whisper").strip().lower()
STT_LANGUAGE = "en"
STT_TASK = "transcribe"
STT_TRANSLATE = False
FASTER_WHISPER_MODEL = os.getenv("FASTER_WHISPER_MODEL", "small.en")
FASTER_WHISPER_DEVICE = os.getenv("FASTER_WHISPER_DEVICE", "cpu")
FASTER_WHISPER_COMPUTE_TYPE = os.getenv("FASTER_WHISPER_COMPUTE_TYPE", "int8")
NEMO_ASR_MODEL = os.getenv("NEMO_ASR_MODEL", "nvidia/parakeet-tdt-0.6b-v2")
NEMO_DEVICE = os.getenv("NEMO_DEVICE", "auto")
SHERPA_ONNX_MODEL_ID = os.getenv(
    "SHERPA_ONNX_MODEL_ID",
    "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
)
SHERPA_ONNX_MODEL_DIR = os.getenv("SHERPA_ONNX_MODEL_DIR", "").strip()
SHERPA_ONNX_PROVIDER = os.getenv("SHERPA_ONNX_PROVIDER", "cpu").strip().lower() or "cpu"
SHERPA_ONNX_NUM_THREADS = int(os.getenv("SHERPA_ONNX_NUM_THREADS", "4"))
SHERPA_ONNX_SAMPLE_RATE = int(os.getenv("SHERPA_ONNX_SAMPLE_RATE", "16000"))
SHERPA_ONNX_FEATURE_DIM = int(os.getenv("SHERPA_ONNX_FEATURE_DIM", "80"))
SHERPA_ONNX_DECODING_METHOD = os.getenv("SHERPA_ONNX_DECODING_METHOD", "greedy_search")
WHISPERCPP_MODEL = os.getenv("WHISPERCPP_MODEL", "medium.en-q5_0")
WHISPERCPP_MODEL_SOURCE = os.getenv("STT_MODEL_PATH", WHISPERCPP_MODEL)

# Familiarity → interjection threshold (fraction of semantic drift that triggers correction)
FAMILIARITY_THRESHOLDS = {
    "eli5": 0.70,
    "high_school": 0.40,
    "graduate": 0.15,
    "expert": 0.05,
}


@dataclass
class STTModelConfig:
    backend: str = STT_BACKEND
    wrapper: str = "unknown"
    model: str = "unknown"
    model_file: str | None = None
    model_path: str | None = None
    language: str = STT_LANGUAGE
    task: str = STT_TASK
    translate: bool = STT_TRANSLATE
    device: str = "unknown"
    quantization: str = "unknown"
    compute_type: str = "unknown"

    def model_dump(self) -> dict:
        return asdict(self)


@dataclass
class STTSegment:
    text: str
    start_ms: float | None = None
    end_ms: float | None = None
    probability: float | None = None
    avg_logprob: float | None = None
    no_speech_prob: float | None = None
    words: list["STTWord"] | None = None

    def model_dump(self) -> dict:
        return asdict(self)


@dataclass
class STTWord:
    text: str
    start_ms: float
    end_ms: float
    probability: float | None = None

    def model_dump(self) -> dict:
        return asdict(self)


@dataclass
class STTResult:
    transcript: str = ""
    segments_count: int = 0
    segments: list[STTSegment] | None = None
    words: list[STTWord] | None = None
    detected_language: str | None = None
    detected_language_probability: float | None = None
    inference_time_ms: float = 0.0
    model_config: STTModelConfig | None = None
    success: bool = False
    error: str | None = None


class TranscriptionService:
    _instance: Optional["TranscriptionService"] = None
    _lock = threading.Lock()

    def __init__(self) -> None:
        self._pipeline = None
        self._inference_lock = threading.Lock()
        self._sherpa_onnx_model_dir: Path | None = None
        self._loading = False
        self._ready = threading.Event()
        if os.getenv("DEPLOYMENT_ENV", "desktop") == "demo":
            # Demo deployments (e.g. a constrained HF Space) must never download/load
            # the STT model in the background -> it was causing a boot crash-loop.
            logger.info("Demo mode: skipping STT model load")
            return
        # Start background load
        threading.Thread(target=self._load, daemon=True).start()

    @classmethod
    def get(cls) -> "TranscriptionService":
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls()
        return cls._instance

    def _load(self) -> None:
        try:
            self._loading = True
            if _active_backend() == "faster-whisper":
                logger.info(
                    "Loading faster-whisper STT model=%s device=%s compute_type=%s",
                    FASTER_WHISPER_MODEL,
                    FASTER_WHISPER_DEVICE,
                    FASTER_WHISPER_COMPUTE_TYPE,
                )
                from faster_whisper import WhisperModel  # type: ignore
                self._pipeline = WhisperModel(
                    FASTER_WHISPER_MODEL,
                    device=FASTER_WHISPER_DEVICE,
                    compute_type=FASTER_WHISPER_COMPUTE_TYPE,
                )
                logger.info("faster-whisper model loaded and ready.")
            elif _active_backend() == "nemo":
                logger.info("Loading NeMo ASR model=%s device=%s", NEMO_ASR_MODEL, NEMO_DEVICE)
                import nemo.collections.asr as nemo_asr  # type: ignore

                self._pipeline = nemo_asr.models.ASRModel.from_pretrained(model_name=NEMO_ASR_MODEL)
                device = _nemo_device()
                if device:
                    self._pipeline = self._pipeline.to(device)
                try:
                    self._pipeline.eval()
                except Exception:
                    pass
                logger.info("NeMo ASR model loaded and ready.")
            elif _active_backend() == "sherpa-onnx":
                logger.info(
                    "Loading Sherpa ONNX STT model=%s provider=%s threads=%s",
                    SHERPA_ONNX_MODEL_ID,
                    SHERPA_ONNX_PROVIDER,
                    SHERPA_ONNX_NUM_THREADS,
                )
                self._pipeline = self._load_sherpa_onnx_recognizer()
                logger.info("Sherpa ONNX model loaded and ready.")
            else:
                logger.info("Loading whisper.cpp STT model from %s", WHISPERCPP_MODEL_SOURCE)
                from pywhispercpp.model import Model  # type: ignore
                self._pipeline = self._load_whispercpp_model_with_recovery(Model)
                logger.info("whisper.cpp model loaded and ready.")
        except Exception as exc:
            logger.warning(f"STT model failed to load: {exc}. STT unavailable; text fallback active.")
            self._pipeline = None
        finally:
            self._loading = False
            self._ready.set()

    def _load_whispercpp_model_with_recovery(self, model_cls: Any) -> Any:
        self._purge_incomplete_managed_cache()
        try:
            return model_cls(str(WHISPERCPP_MODEL_SOURCE))
        except Exception as exc:
            if not self._should_retry_model_load(exc):
                raise
            if os.getenv("STT_DISABLE_MODEL_RECOVERY") == "1":
                raise
            if os.getenv("STT_MODEL_PATH"):
                raise
            model_path = self._resolved_model_path()
            if model_path is None or not model_path.exists():
                raise
            logger.warning("Removing corrupt whisper.cpp cache file and retrying: %s", model_path)
            try:
                model_path.unlink()
            except Exception:
                raise
            return model_cls(str(WHISPERCPP_MODEL_SOURCE))

    @classmethod
    def validate_model(cls) -> None:
        """Fail fast if the configured STT model cannot load cleanly."""
        if _active_backend() == "faster-whisper":
            from faster_whisper import WhisperModel  # type: ignore

            WhisperModel(
                FASTER_WHISPER_MODEL,
                device=FASTER_WHISPER_DEVICE,
                compute_type=FASTER_WHISPER_COMPUTE_TYPE,
            )
            return
        if _active_backend() == "nemo":
            import nemo.collections.asr as nemo_asr  # type: ignore

            model = nemo_asr.models.ASRModel.from_pretrained(model_name=NEMO_ASR_MODEL)
            device = _nemo_device()
            if device:
                model.to(device)
            return
        if _active_backend() == "sherpa-onnx":
            cls._create_sherpa_onnx_recognizer()
            return

        from pywhispercpp.model import Model  # type: ignore

        model = str(WHISPERCPP_MODEL_SOURCE)
        Model(model)

    @classmethod
    def preflight_benchmark_model_cache(cls) -> None:
        """Abort benchmarks early when the managed pywhispercpp cache is incomplete."""
        if _active_backend() != "whisper.cpp":
            if _active_backend() == "sherpa-onnx":
                cls._validate_sherpa_onnx_model_files(cls._resolve_sherpa_onnx_model_dir())
            return
        mismatch = cls._managed_cache_size_mismatch()
        if mismatch is None:
            return

        cache_path, expected_size, actual_size = mismatch
        cache_path.unlink()
        raise RuntimeError(
            "corrupt_stt_model_cache:"
            f" model={WHISPERCPP_MODEL_SOURCE}"
            f" path={cache_path}"
            f" expected_bytes={expected_size}"
            f" actual_bytes={actual_size}"
            " removed=true rerun_benchmark=true"
        )

    @classmethod
    def _purge_incomplete_managed_cache(cls) -> None:
        mismatch = cls._managed_cache_size_mismatch()
        if mismatch is None:
            return

        cache_path, expected_size, actual_size = mismatch
        logger.warning(
            "Removing incomplete whisper.cpp model cache: %s expected_bytes=%s actual_bytes=%s",
            cache_path,
            expected_size,
            actual_size,
        )
        cache_path.unlink()

    @classmethod
    def _managed_cache_size_mismatch(cls) -> tuple[Path, int, int] | None:
        if os.getenv("STT_MODEL_PATH"):
            return None

        source = str(WHISPERCPP_MODEL_SOURCE)
        if Path(source).is_file():
            return None

        from pywhispercpp.constants import MODELS_BASE_URL, MODELS_DIR, MODELS_PREFIX_URL  # type: ignore

        model_name = source.strip()
        model_url_path = f"{MODELS_PREFIX_URL}-{model_name}.bin"
        model_filename = f"ggml-{model_name}.bin"
        cache_path = Path(MODELS_DIR) / model_filename
        if not cache_path.exists():
            return None

        expected_size = _remote_content_length(f"{MODELS_BASE_URL}/{model_url_path}")
        if expected_size is None:
            return None

        actual_size = cache_path.stat().st_size
        if actual_size == expected_size:
            return None

        return cache_path, expected_size, actual_size

    def _resolved_model_path(self) -> Path | None:
        source = str(WHISPERCPP_MODEL_SOURCE)
        if Path(source).is_file():
            return Path(source)
        from pywhispercpp import utils as whisper_utils  # type: ignore
        resolved = whisper_utils.resolve_model_path(source)
        return Path(resolved) if resolved else None

    def _should_retry_model_load(self, exc: Exception) -> bool:
        message = str(exc).lower()
        if "not all tensors loaded" in message:
            return True
        if "failed to load model" in message:
            return True
        if "loading model from" in message and "(null)" in message:
            return True
        return False

    def _load_sherpa_onnx_recognizer(self) -> Any:
        model_dir = self._resolve_sherpa_onnx_model_dir()
        self._sherpa_onnx_model_dir = model_dir
        return self._create_sherpa_onnx_recognizer(model_dir)

    @classmethod
    def _create_sherpa_onnx_recognizer(cls, model_dir: Path | None = None) -> Any:
        import inspect

        _prepare_sherpa_onnx_runtime()
        import sherpa_onnx  # type: ignore

        model_dir = model_dir or cls._resolve_sherpa_onnx_model_dir()
        cls._validate_sherpa_onnx_model_files(model_dir)
        kwargs: dict[str, Any] = {
            "encoder": str(model_dir / "encoder.int8.onnx"),
            "decoder": str(model_dir / "decoder.int8.onnx"),
            "joiner": str(model_dir / "joiner.int8.onnx"),
            "tokens": str(model_dir / "tokens.txt"),
            "num_threads": SHERPA_ONNX_NUM_THREADS,
            "sample_rate": SHERPA_ONNX_SAMPLE_RATE,
            "feature_dim": SHERPA_ONNX_FEATURE_DIM,
            "decoding_method": SHERPA_ONNX_DECODING_METHOD,
            "debug": False,
        }
        signature = inspect.signature(sherpa_onnx.OfflineRecognizer.from_transducer)
        optional_kwargs = {
            "model_type": "nemo_transducer",
            "provider": SHERPA_ONNX_PROVIDER,
            "blank_penalty": 0.0,
        }
        for key, value in optional_kwargs.items():
            if key in signature.parameters:
                kwargs[key] = value
        return sherpa_onnx.OfflineRecognizer.from_transducer(**kwargs)

    @classmethod
    def _resolve_sherpa_onnx_model_dir(cls) -> Path:
        if SHERPA_ONNX_MODEL_DIR:
            return Path(SHERPA_ONNX_MODEL_DIR).expanduser().resolve()

        try:
            from huggingface_hub import snapshot_download  # type: ignore
        except Exception as exc:
            raise RuntimeError(
                "huggingface_hub is required to download Sherpa ONNX model snapshots. "
                "Set SHERPA_ONNX_MODEL_DIR to an existing local model directory or install huggingface_hub."
            ) from exc

        logger.info("Resolving Sherpa ONNX model snapshot from Hugging Face: %s", SHERPA_ONNX_MODEL_ID)
        path = snapshot_download(
            repo_id=SHERPA_ONNX_MODEL_ID,
            allow_patterns=[
                "encoder.int8.onnx",
                "decoder.int8.onnx",
                "joiner.int8.onnx",
                "tokens.txt",
            ],
        )
        return Path(path).resolve()

    @classmethod
    def _validate_sherpa_onnx_model_files(cls, model_dir: Path) -> None:
        required_files = [
            "encoder.int8.onnx",
            "decoder.int8.onnx",
            "joiner.int8.onnx",
            "tokens.txt",
        ]
        missing = [name for name in required_files if not (model_dir / name).is_file()]
        if missing:
            raise RuntimeError(f"sherpa_onnx_model_incomplete: model_dir={model_dir} missing={missing}")

        empty = [name for name in required_files if (model_dir / name).stat().st_size <= 0]
        if empty:
            raise RuntimeError(f"sherpa_onnx_model_corrupt: model_dir={model_dir} empty={empty}")

    @property
    def is_ready(self) -> bool:
        return self._ready.is_set()

    @property
    def is_available(self) -> bool:
        return self._pipeline is not None

    def _model_config(self) -> STTModelConfig:
        backend = _active_backend()
        if backend == "faster-whisper":
            model_path = getattr(self._pipeline, "model_path", None) if self._pipeline is not None else None
            return STTModelConfig(
                backend="faster-whisper",
                wrapper="faster-whisper",
                model=FASTER_WHISPER_MODEL,
                model_file=str(model_path).split("/")[-1].split("\\")[-1] if model_path else None,
                model_path=str(model_path) if model_path else None,
                quantization=FASTER_WHISPER_COMPUTE_TYPE,
                compute_type=FASTER_WHISPER_COMPUTE_TYPE,
            )
        if backend == "nemo":
            return STTModelConfig(
                backend="nemo",
                wrapper="nemo",
                model=NEMO_ASR_MODEL,
                model_file=None,
                model_path=NEMO_ASR_MODEL,
                device=_nemo_device() or "unknown",
                quantization="none",
                compute_type="fp32",
            )
        if backend == "sherpa-onnx":
            model_dir = self._sherpa_onnx_model_dir
            if model_dir is None and SHERPA_ONNX_MODEL_DIR:
                model_dir = Path(SHERPA_ONNX_MODEL_DIR).expanduser().resolve()
            if model_dir is None and self._pipeline is not None:
                try:
                    model_dir = self._resolve_sherpa_onnx_model_dir()
                except Exception:
                    model_dir = None
            return STTModelConfig(
                backend="sherpa-onnx",
                wrapper="sherpa-onnx",
                model=SHERPA_ONNX_MODEL_ID,
                model_file="encoder.int8.onnx",
                model_path=str(model_dir) if model_dir else SHERPA_ONNX_MODEL_ID,
                device=SHERPA_ONNX_PROVIDER,
                quantization="int8",
                compute_type="int8",
            )

        model_path = getattr(self._pipeline, "model_path", None) if self._pipeline is not None else WHISPERCPP_MODEL_SOURCE
        model_file = str(model_path).split("/")[-1].split("\\")[-1] if model_path else None
        quantization = "none"
        if model_path:
            from app.services.voice_benchmark_logger import infer_quantization_from_filename
            quantization = infer_quantization_from_filename(str(model_path))
        return STTModelConfig(
            backend="whisper.cpp",
            wrapper="pywhispercpp",
            model=WHISPERCPP_MODEL,
            model_file=model_file,
            model_path=str(model_path) if model_path else None,
            quantization=quantization,
            compute_type="unknown",
        )

    @property
    def model_config(self) -> STTModelConfig:
        return self._model_config()

    def transcribe(self, wav_path: str, *, include_word_timestamps: bool = False) -> STTResult:
        """Transcribe a 16 kHz mono WAV file and return STT facts only."""
        model_config = self._model_config()
        if not self.is_available:
            return STTResult(model_config=model_config, success=False, error="stt_unavailable")
        try:
            with self._inference_lock, Timer() as timer:
                stt_segments, detected_language, detected_language_probability = self._transcribe_segments(
                    wav_path, include_word_timestamps=include_word_timestamps,
                )
            transcript = " ".join(segment.text.strip() for segment in stt_segments).strip()
            words = [word for segment in stt_segments for word in (segment.words or [])]
            segments_count = len(stt_segments)
            return STTResult(
                transcript=transcript,
                segments_count=segments_count,
                segments=stt_segments,
                words=words,
                detected_language=detected_language,
                detected_language_probability=detected_language_probability,
                inference_time_ms=timer.ms,
                model_config=model_config,
                success=True,
                error=None,
            )
        except Exception as exc:
            logger.warning(f"Transcription failed: {exc}")
            return STTResult(model_config=model_config, success=False, error=repr(exc))

    def _transcribe_segments(
        self, wav_path: str, *, include_word_timestamps: bool = False,
    ) -> tuple[list[STTSegment], str | None, float | None]:
        if _active_backend() == "faster-whisper":
            segments_iter, info = self._pipeline.transcribe(
                wav_path,
                language=STT_LANGUAGE,
                task=STT_TASK,
                word_timestamps=include_word_timestamps,
            )
            segments = list(segments_iter)
            stt_segments = [
                STTSegment(
                    text=str(segment.text).strip(),
                    start_ms=_seconds_to_ms(getattr(segment, "start", None)),
                    end_ms=_seconds_to_ms(getattr(segment, "end", None)),
                    probability=None,
                    avg_logprob=_safe_float(getattr(segment, "avg_logprob", None)),
                    no_speech_prob=_safe_probability(getattr(segment, "no_speech_prob", None)),
                    words=[
                        STTWord(
                            text=str(getattr(word, "word", "")).strip(),
                            start_ms=float(getattr(word, "start", 0.0)) * 1000.0,
                            end_ms=float(getattr(word, "end", 0.0)) * 1000.0,
                            probability=_safe_probability(getattr(word, "probability", None)),
                        )
                        for word in (getattr(segment, "words", None) or [])
                        if str(getattr(word, "word", "")).strip()
                    ] if include_word_timestamps else None,
                )
                for segment in segments
            ]
            return (
                stt_segments,
                getattr(info, "language", None),
                _safe_probability(getattr(info, "language_probability", None)),
            )

        if _active_backend() == "nemo":
            outputs = self._pipeline.transcribe([wav_path], timestamps=True)
            first = outputs[0] if outputs else None
            text = _nemo_output_text(first)
            stt_segments = _nemo_output_segments(first, text)
            return stt_segments, STT_LANGUAGE, None

        if _active_backend() == "sherpa-onnx":
            samples, sample_rate = _read_wave_float32(wav_path)
            stream = self._pipeline.create_stream()
            stream.accept_waveform(sample_rate, samples)
            if hasattr(self._pipeline, "decode_stream"):
                self._pipeline.decode_stream(stream)
            else:
                self._pipeline.decode_streams([stream])
            result = getattr(stream, "result", None)
            text = str(getattr(result, "text", "") or "").strip()
            stt_segments = [STTSegment(text=text)] if text else []
            return stt_segments, STT_LANGUAGE, None

        segments = self._pipeline.transcribe(
            wav_path, translate=STT_TRANSLATE, language=STT_LANGUAGE,
            token_timestamps=include_word_timestamps,
        )
        whispercpp_words = _whispercpp_word_timestamps(self._pipeline) if include_word_timestamps else {}
        stt_segments = [
            STTSegment(
                text=str(segment.text).strip(),
                start_ms=_whisper_time_to_ms(getattr(segment, "t0", None)),
                end_ms=_whisper_time_to_ms(getattr(segment, "t1", None)),
                probability=_safe_probability(getattr(segment, "probability", None)),
                words=whispercpp_words.get(index),
            )
            for index, segment in enumerate(segments)
        ]
        detected_language = None
        detected_language_probability = None
        if segments:
            detected_language = getattr(segments[0], "language", None)
            detected_language_probability = getattr(segments[0], "language_probability", None)
        return stt_segments, detected_language, detected_language_probability

    def is_model_loading(self) -> bool:
        return self._loading


def _active_backend() -> str:
    backend = STT_BACKEND.replace("_", "-").strip().lower()
    if backend in {"faster", "faster-whisper", "fasterwhisper"}:
        return "faster-whisper"
    if backend in {"nemo", "nvidia-nemo", "parakeet"}:
        return "nemo"
    if backend in {"sherpa", "sherpa-onnx", "sherpa_onnx", "parakeet-onnx"}:
        return "sherpa-onnx"
    if backend in {"whisper.cpp", "whispercpp", "pywhispercpp"}:
        return "whisper.cpp"
    return backend


def _safe_float(value: Any) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _nemo_device() -> str | None:
    requested = NEMO_DEVICE.strip().lower()
    if requested in {"", "none"}:
        return None
    if requested != "auto":
        return requested
    try:
        import torch  # type: ignore

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


def _nemo_output_text(output: object) -> str:
    if output is None:
        return ""
    text = getattr(output, "text", None)
    if text is not None:
        return str(text).strip()
    if isinstance(output, dict):
        value = output.get("text") or output.get("pred_text") or output.get("transcript")
        if value is not None:
            return str(value).strip()
    return str(output).strip()


def _nemo_output_segments(output: object, fallback_text: str) -> list[STTSegment]:
    timestamp = getattr(output, "timestamp", None)
    if timestamp is None and isinstance(output, dict):
        timestamp = output.get("timestamp")
    segments = timestamp.get("segment") if isinstance(timestamp, dict) else None
    if not segments:
        return [STTSegment(text=fallback_text)] if fallback_text else []

    stt_segments: list[STTSegment] = []
    for segment in segments:
        if not isinstance(segment, dict):
            continue
        text = str(segment.get("segment") or segment.get("text") or "").strip()
        if not text:
            continue
        stt_segments.append(STTSegment(
            text=text,
            start_ms=_seconds_to_ms(segment.get("start")),
            end_ms=_seconds_to_ms(segment.get("end")),
            probability=None,
        ))
    return stt_segments or ([STTSegment(text=fallback_text)] if fallback_text else [])


def _whispercpp_word_timestamps(pipeline: Any) -> dict[int, list[STTWord]]:
    """Read token timestamps from the pywhispercpp context and group them into words."""
    try:
        import _pywhispercpp as pw  # type: ignore
        context = getattr(pipeline, "_ctx", None)
        if context is None:
            return {}
        output: dict[int, list[STTWord]] = {}
        for segment_index in range(int(pw.whisper_full_n_segments(context))):
            words: list[STTWord] = []
            current_text = ""
            current_start: float | None = None
            current_end: float | None = None
            probabilities: list[float] = []

            def flush() -> None:
                nonlocal current_text, current_start, current_end, probabilities
                text = current_text.strip()
                if text and current_start is not None and current_end is not None:
                    words.append(STTWord(
                        text=text,
                        start_ms=round(current_start, 2),
                        end_ms=round(max(current_start, current_end), 2),
                        probability=(sum(probabilities) / len(probabilities)) if probabilities else None,
                    ))
                current_text = ""
                current_start = None
                current_end = None
                probabilities = []

            for token_index in range(int(pw.whisper_full_n_tokens(context, segment_index))):
                raw = pw.whisper_full_get_token_text(context, segment_index, token_index)
                token_text = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else str(raw or "")
                if not token_text or "<|" in token_text:
                    continue
                data = pw.whisper_full_get_token_data(context, segment_index, token_index)
                start_ms = float(getattr(data, "t0", 0.0)) * 10.0
                end_ms = float(getattr(data, "t1", getattr(data, "t0", 0.0))) * 10.0
                probability = _safe_probability(getattr(data, "p", None))
                for piece in re.findall(r"\s+|\S+", token_text):
                    if piece.isspace():
                        flush()
                        continue
                    if current_text and token_text[:1].isspace():
                        flush()
                    if current_start is None:
                        current_start = start_ms
                    current_end = max(end_ms, current_end or end_ms)
                    current_text += piece
                    if probability is not None:
                        probabilities.append(probability)
            flush()
            if words:
                output[segment_index] = words
        return output
    except Exception as exc:
        logger.warning("Could not extract whisper.cpp word timestamps: %s", exc)
        return {}


def _whisper_time_to_ms(value: object) -> float | None:
    if value is None:
        return None
    try:
        return round(float(value) * 10.0, 2)
    except (TypeError, ValueError):
        return None


def _seconds_to_ms(value: object) -> float | None:
    if value is None:
        return None
    try:
        return round(float(value) * 1000.0, 2)
    except (TypeError, ValueError):
        return None


def _safe_probability(value: object) -> float | None:
    try:
        probability = float(value)
    except (TypeError, ValueError):
        return None
    if probability != probability:
        return None
    return probability


def _prepare_sherpa_onnx_runtime() -> None:
    """Prefer the venv ONNX Runtime DLL over stale system copies on Windows."""
    if os.name != "nt":
        return
    if _SHERPA_ONNX_DLL_HANDLES:
        return

    try:
        import ctypes
        import onnxruntime  # type: ignore
    except Exception:
        return

    capi_dir = Path(onnxruntime.__file__).resolve().parent / "capi"
    runtime_dll = capi_dir / "onnxruntime.dll"
    if not runtime_dll.exists():
        return

    try:
        os.add_dll_directory(str(capi_dir))
    except Exception:
        pass
    _SHERPA_ONNX_DLL_HANDLES.append(ctypes.CDLL(str(runtime_dll)))
    logger.info("Preloaded ONNX Runtime for Sherpa ONNX from %s", runtime_dll)


def _read_wave_float32(wav_path: str) -> tuple[Any, int]:
    import numpy as np

    with wave.open(wav_path, "rb") as handle:
        channels = handle.getnchannels()
        sample_width = handle.getsampwidth()
        sample_rate = handle.getframerate()
        frames = handle.readframes(handle.getnframes())

    if channels != 1:
        raise ValueError(f"sherpa_onnx_requires_mono_wav channels={channels}")
    if sample_width != 2:
        raise ValueError(f"sherpa_onnx_requires_s16_wav sample_width={sample_width}")

    samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    return samples, sample_rate


def _remote_content_length(url: str, timeout_s: float = 10.0) -> int | None:
    try:
        request = Request(url, method="HEAD")
        with urlopen(request, timeout=timeout_s) as response:
            value = response.headers.get("Content-Length")
        return int(value) if value else None
    except Exception:
        return None
