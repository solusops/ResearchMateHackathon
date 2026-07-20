from __future__ import annotations

import json
import statistics
import threading
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


VOICE_TELEMETRY_PATH = Path(__file__).resolve().parents[3] / "logs" / "voice" / "production.jsonl"
_WRITE_LOCK = threading.Lock()


def record_voice_event(event: str, payload: dict[str, Any]) -> None:
    row = {
        "event": event,
        "created_at": datetime.now(timezone.utc).isoformat(),
        **payload,
    }
    VOICE_TELEMETRY_PATH.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(row, ensure_ascii=True, separators=(",", ":"))
    with _WRITE_LOCK:
        with VOICE_TELEMETRY_PATH.open("a", encoding="utf-8") as handle:
            handle.write(encoded + "\n")


def voice_metrics_summary() -> dict[str, Any]:
    rows = _read_rows()
    transcriptions = [row for row in rows if row.get("event") == "voice_transcription"]
    cancels = [row for row in rows if row.get("event") == "voice_cancel"]
    retries = [row for row in rows if row.get("event") == "voice_retry"]
    latencies = _numbers(transcriptions, "total_backend_time_ms")
    durations = _numbers(transcriptions, "audio_duration_ms")
    warning_counts: Counter[str] = Counter()
    failure_targets: Counter[str] = Counter()
    for row in transcriptions:
        warning_counts.update(str(item) for item in row.get("warning_codes", []) if item)
        if not row.get("success", False):
            failure_targets[str(row.get("target") or "unknown")] += 1

    count = len(transcriptions)
    return {
        "transcription_count": count,
        "median_backend_latency_ms": round(statistics.median(latencies), 2) if latencies else None,
        "p95_backend_latency_ms": _percentile(latencies, 0.95),
        "empty_transcript_rate": _rate(transcriptions, lambda row: int(row.get("transcript_char_count", 0)) == 0),
        "fallback_rate": _rate(transcriptions, lambda row: bool(row.get("fallback_used"))),
        "cancel_rate": round(len(cancels) / count, 4) if count else 0.0,
        "retry_rate": round(len(retries) / count, 4) if count else 0.0,
        "average_audio_duration_ms": round(statistics.fmean(durations), 2) if durations else None,
        "warning_counts": dict(sorted(warning_counts.items())),
        "failure_counts_by_target": dict(sorted(failure_targets.items())),
    }


def _read_rows() -> list[dict[str, Any]]:
    if not VOICE_TELEMETRY_PATH.exists():
        return []
    rows: list[dict[str, Any]] = []
    try:
        with VOICE_TELEMETRY_PATH.open("r", encoding="utf-8") as handle:
            for line in handle:
                try:
                    value = json.loads(line)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    continue
                if isinstance(value, dict):
                    rows.append(value)
    except OSError:
        return []
    return rows


def _numbers(rows: list[dict[str, Any]], field: str) -> list[float]:
    values: list[float] = []
    for row in rows:
        try:
            values.append(float(row[field]))
        except (KeyError, TypeError, ValueError):
            continue
    return values


def _rate(rows: list[dict[str, Any]], predicate: Any) -> float:
    return round(sum(1 for row in rows if predicate(row)) / len(rows), 4) if rows else 0.0


def _percentile(values: list[float], percentile: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, int((len(ordered) - 1) * percentile + 0.999999)))
    return round(ordered[index], 2)
