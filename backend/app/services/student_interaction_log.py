"""Durable, append-only log of student-authored interaction text, used as
input to the Commit adaptation reviewer. Never truncated — see
docs/commit-memory-adaptation-architecture.md.
"""
from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

from app.services.commit_candidate_adapters import StudentInteraction
from app.services.durable_jsonl_log import advance_cursor as _advance_cursor
from app.services.durable_jsonl_log import append_line, read_exact_range, read_pending_range

_ROOT = Path(os.path.expanduser("~/.studybuddy/memory_integrity/student_interactions"))
_CURSOR_FIELD = "reviewed_through_offset"


def _jsonl_path(project_id: str) -> Path:
    return _ROOT / f"{project_id}.jsonl"


def _cursor_path(project_id: str) -> Path:
    return _ROOT / f"{project_id}.cursor.json"


def append_student_interaction(
    *, project_id: str, source: str, agent_id: str, text: str,
) -> StudentInteraction:
    interaction = StudentInteraction(
        interaction_id=str(uuid.uuid4()),
        timestamp=time.time(),
        actor="student",
        source=source,
        agent_id=agent_id,
        text=text,
    )
    append_line(_jsonl_path(project_id), {
        "interaction_id": interaction.interaction_id,
        "timestamp": interaction.timestamp,
        "actor": interaction.actor,
        "source": interaction.source,
        "agent_id": interaction.agent_id,
        "text": interaction.text,
    })
    return interaction


def read_pending(project_id: str) -> tuple[list[StudentInteraction], int, int]:
    lines, from_offset, through_offset = read_pending_range(
        _jsonl_path(project_id), _cursor_path(project_id), _CURSOR_FIELD,
    )
    interactions = [StudentInteraction(**json.loads(line)) for line in lines]
    return interactions, from_offset, through_offset


def read_range(project_id: str, from_offset: int, through_offset: int) -> list[StudentInteraction]:
    """Read exactly [from_offset, through_offset) -- used to retry a pending
    review against its exact original batch, not a possibly-expanded one."""
    lines = read_exact_range(_jsonl_path(project_id), from_offset, through_offset)
    return [StudentInteraction(**json.loads(line)) for line in lines]


def advance_cursor(project_id: str, through_offset: int) -> None:
    _advance_cursor(_cursor_path(project_id), _CURSOR_FIELD, through_offset)
