"""Durable log of MemoryCandidate objects that already passed
MemoryPromotionGate at capture time (e.g. an explicit name/address
signal) but have not yet been flushed to Cognee. Merged into the Commit
batch without being re-gated. See
docs/commit-memory-adaptation-architecture.md.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from app.services.durable_jsonl_log import advance_cursor as _advance_cursor
from app.services.durable_jsonl_log import append_line, read_exact_range, read_pending_range
from app.services.memory_candidates import MemoryCandidate

_ROOT = Path(os.path.expanduser("~/.studybuddy/memory_integrity/approved_profile_staging"))
_CURSOR_FIELD = "flushed_through_offset"


def _jsonl_path(project_id: str) -> Path:
    return _ROOT / f"{project_id}.jsonl"


def _cursor_path(project_id: str) -> Path:
    return _ROOT / f"{project_id}.cursor.json"


def append(project_id: str, candidate: MemoryCandidate) -> None:
    append_line(_jsonl_path(project_id), json.loads(candidate.model_dump_json()))


def read_pending(project_id: str) -> tuple[list[MemoryCandidate], int, int]:
    lines, from_offset, through_offset = read_pending_range(
        _jsonl_path(project_id), _cursor_path(project_id), _CURSOR_FIELD,
    )
    candidates = [MemoryCandidate.model_validate_json(line) for line in lines]
    return candidates, from_offset, through_offset


def read_range(project_id: str, from_offset: int, through_offset: int) -> list[MemoryCandidate]:
    """Read exactly [from_offset, through_offset) -- used to retry a pending
    review against its exact original batch, not a possibly-expanded one."""
    lines = read_exact_range(_jsonl_path(project_id), from_offset, through_offset)
    return [MemoryCandidate.model_validate_json(line) for line in lines]


def advance_cursor(project_id: str, through_offset: int) -> None:
    _advance_cursor(_cursor_path(project_id), _CURSOR_FIELD, through_offset)
