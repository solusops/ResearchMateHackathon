from __future__ import annotations

import json
import re
import subprocess
import time
import uuid
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1


def repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


LOG_DIR = repo_root() / "logs"
VOICE_LOG_DIR = LOG_DIR / "voice"
VOICE_ARCHIVE_DIR = VOICE_LOG_DIR / "archive"
VOICE_RUNS_DIR = VOICE_LOG_DIR / "runs"
BROWSER_PIPELINE_LOG_PATH = VOICE_LOG_DIR / "browser_pipeline.jsonl"
OFFLINE_MODEL_BENCHMARK_LOG_PATH = VOICE_LOG_DIR / "offline_model_benchmark.jsonl"
VAD_BENCHMARK_LOG_PATH = VOICE_LOG_DIR / "vad_benchmark.jsonl"
ERROR_LOG_PATH = VOICE_LOG_DIR / "errors.jsonl"
LATEST_SUMMARY_PATH = VOICE_LOG_DIR / "latest_summary.txt"
LATEST_SUMMARY_JSON_PATH = VOICE_LOG_DIR / "latest_summary.json"
LATEST_TRANSCRIPT_FAILURES_TOP20_PATH = VOICE_LOG_DIR / "latest_transcript_failures_top20.jsonl"
LATEST_PAUSE_FAILURES_TOP20_PATH = VOICE_LOG_DIR / "latest_pause_failures_top20.jsonl"
LATEST_TERM_FAILURES_PATH = VOICE_LOG_DIR / "latest_term_failures.jsonl"
LATEST_TIMINGS_PATH = VOICE_LOG_DIR / "latest_timings.json"

# Backward-compatible alias retained for code that still imports the old name.
STT_LOG_PATH = OFFLINE_MODEL_BENCHMARK_LOG_PATH


def now_iso() -> str:
    return datetime.now().astimezone().isoformat()


def new_request_id(prefix: str = "stt") -> str:
    return f"{prefix}_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"


def default_run_id() -> str:
    return f"faster_whisper_small_en_int8_no_vad_{datetime.now().strftime('%Y%m%d')}_01"


def infer_quantization_from_filename(model_path: str) -> str:
    name = Path(model_path).name.lower()
    match = re.search(r"-(q\d+_\d+)\.bin$", name)
    if match:
        return match.group(1)
    if name.endswith(".bin"):
        return "none"
    return "unknown"


def git_commit() -> str | None:
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=repo_root(),
            capture_output=True,
            text=True,
            timeout=2,
        )
        if result.returncode == 0:
            return result.stdout.strip() or None
    except Exception:
        return None
    return None


def git_dirty() -> bool | None:
    try:
        result = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=repo_root(),
            capture_output=True,
            text=True,
            timeout=2,
        )
        if result.returncode == 0:
            return bool(result.stdout.strip())
    except Exception:
        return None
    return None


def app_version() -> str | None:
    package_json = repo_root() / "package.json"
    try:
        data = json.loads(package_json.read_text(encoding="utf-8"))
        return data.get("version")
    except Exception:
        return None


def log_jsonl(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(payload, ensure_ascii=False, default=str) + "\n")


def write_text_atomic(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False, dir=path.parent, prefix=f".{path.name}.", suffix=".tmp") as handle:
        handle.write(content)
        temp_path = Path(handle.name)
    temp_path.replace(path)


def write_json_atomic(path: Path, payload: Any) -> None:
    write_text_atomic(path, json.dumps(payload, ensure_ascii=False, indent=2, default=str) + "\n")


def write_jsonl_atomic(path: Path, rows: list[dict[str, Any]]) -> None:
    if rows:
        content = "\n".join(json.dumps(row, ensure_ascii=False, default=str) for row in rows) + "\n"
    else:
        content = ""
    write_text_atomic(path, content)


class Timer:
    def __enter__(self) -> "Timer":
        self.start = time.perf_counter()
        self.end = self.start
        self.ms = 0.0
        return self

    def __exit__(self, *args: object) -> None:
        self.end = time.perf_counter()
        self.ms = round((self.end - self.start) * 1000, 2)
