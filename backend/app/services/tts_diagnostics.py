from __future__ import annotations

import json
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


logger = logging.getLogger("studybuddy.voice.tts")
logger.setLevel(logging.DEBUG if os.getenv("VOICE_DIAGNOSTICS_DEBUG", "false").strip().lower() in {"1", "true", "yes", "on"} else logging.INFO)
if not logger.handlers:
    _terminal = logging.StreamHandler()
    _terminal.setFormatter(logging.Formatter("%(asctime)s %(levelname)s voice.tts %(message)s"))
    logger.addHandler(_terminal)
logger.propagate = False
DIAGNOSTIC_PATH = Path(__file__).resolve().parents[3] / "logs" / "voice" / "tts_diagnostics.jsonl"
_LOCK = threading.Lock()
_MAX_BYTES = 5 * 1024 * 1024
_BACKUPS = 3


def tts_diagnostic(event: str, *, level: int = logging.INFO, **fields: Any) -> None:
    row = {
        "event": event,
        "created_at": datetime.now(timezone.utc).isoformat(),
        **{key: value for key, value in fields.items() if key not in {"audio", "audio_base64", "pcm"}},
    }
    logger.log(
        level,
        "%s %s",
        event,
        " ".join(f"{key}={value}" for key, value in fields.items()),
        exc_info=level >= logging.ERROR,
    )
    encoded = json.dumps(row, ensure_ascii=True, separators=(",", ":"))
    with _LOCK:
        DIAGNOSTIC_PATH.parent.mkdir(parents=True, exist_ok=True)
        _rotate_if_needed(len(encoded) + 1)
        with DIAGNOSTIC_PATH.open("a", encoding="utf-8") as handle:
            handle.write(encoded + "\n")


def tts_debug(event: str, **fields: Any) -> None:
    if os.getenv("VOICE_DIAGNOSTICS_DEBUG", "false").strip().lower() in {"1", "true", "yes", "on"}:
        tts_diagnostic(event, level=logging.DEBUG, **fields)


def _rotate_if_needed(incoming_bytes: int) -> None:
    if not DIAGNOSTIC_PATH.exists() or DIAGNOSTIC_PATH.stat().st_size + incoming_bytes <= _MAX_BYTES:
        return
    oldest = DIAGNOSTIC_PATH.with_suffix(f".jsonl.{_BACKUPS}")
    oldest.unlink(missing_ok=True)
    for index in range(_BACKUPS - 1, 0, -1):
        source = DIAGNOSTIC_PATH.with_suffix(f".jsonl.{index}")
        if source.exists():
            source.replace(DIAGNOSTIC_PATH.with_suffix(f".jsonl.{index + 1}"))
    DIAGNOSTIC_PATH.replace(DIAGNOSTIC_PATH.with_suffix(".jsonl.1"))
