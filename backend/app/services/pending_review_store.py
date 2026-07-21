"""Crash-safe pending-review state machine for Commit adaptation batches.
States: ready_to_flush -> cognee_flush_started -> cognee_flush_succeeded
(cleanup + delete) or cognee_flush_uncertain (archived, never auto-replayed).
Once a batch reaches cognee_flush_started, no automatic transition back to
ready_to_flush is permitted -- see
docs/commit-memory-adaptation-architecture.md.
"""
from __future__ import annotations

import json
import os
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from app.schemas.commit_adaptation import CommitAdaptationReview

if TYPE_CHECKING:
    from app.services.memory_candidates import MemoryCandidate

_ROOT = Path(os.path.expanduser("~/.studybuddy/memory_integrity/pending_reviews"))
_UNCERTAIN_ROOT = Path(os.path.expanduser("~/.studybuddy/memory_integrity/uncertain_flushes"))

PendingStatus = Literal["ready_to_flush", "cognee_flush_started", "cognee_flush_succeeded", "cognee_flush_uncertain"]


@dataclass
class PendingReview:
    status: PendingStatus
    candidate_ids: list[str]
    interaction_from_offset: int
    interaction_through_offset: int
    profile_staging_from_offset: int
    profile_staging_through_offset: int
    review: CommitAdaptationReview
    flush_attempt_id: str | None = field(default=None)
    # Transient, in-memory-only fields -- never persisted to disk. Populated
    # by run_commit_adaptation() while re-deriving candidates from the
    # stored review (fresh batch or retry); not part of the state machine.
    promoted_project: list["MemoryCandidate"] = field(default_factory=list)
    promoted_student: list["MemoryCandidate"] = field(default_factory=list)


def _path(project_id: str) -> Path:
    return _ROOT / f"{project_id}.json"


def _write_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2)
        os.replace(tmp_path, path)
    except BaseException:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise


def load_pending_review(project_id: str) -> PendingReview | None:
    path = _path(project_id)
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return PendingReview(
        status=data["status"],
        candidate_ids=data["candidate_ids"],
        interaction_from_offset=data["interaction_from_offset"],
        interaction_through_offset=data["interaction_through_offset"],
        profile_staging_from_offset=data["profile_staging_from_offset"],
        profile_staging_through_offset=data["profile_staging_through_offset"],
        review=CommitAdaptationReview(**data["review"]),
        flush_attempt_id=data.get("flush_attempt_id"),
    )


def save_pending_review(
    project_id: str, *, status: PendingStatus, candidate_ids: list[str],
    interaction_from_offset: int, interaction_through_offset: int,
    profile_staging_from_offset: int, profile_staging_through_offset: int,
    review: CommitAdaptationReview, flush_attempt_id: str | None = None,
) -> None:
    _write_atomic(_path(project_id), {
        "status": status,
        "candidate_ids": candidate_ids,
        "interaction_from_offset": interaction_from_offset,
        "interaction_through_offset": interaction_through_offset,
        "profile_staging_from_offset": profile_staging_from_offset,
        "profile_staging_through_offset": profile_staging_through_offset,
        "review": json.loads(review.model_dump_json()),
        "flush_attempt_id": flush_attempt_id,
    })


def update_pending_status(project_id: str, *, status: PendingStatus, flush_attempt_id: str | None = None) -> None:
    pending = load_pending_review(project_id)
    if pending is None:
        raise RuntimeError(f"No pending review to update for project {project_id!r}")
    save_pending_review(
        project_id, status=status, candidate_ids=pending.candidate_ids,
        interaction_from_offset=pending.interaction_from_offset,
        interaction_through_offset=pending.interaction_through_offset,
        profile_staging_from_offset=pending.profile_staging_from_offset,
        profile_staging_through_offset=pending.profile_staging_through_offset,
        review=pending.review,
        flush_attempt_id=flush_attempt_id if flush_attempt_id is not None else pending.flush_attempt_id,
    )


def delete_pending_review(project_id: str) -> None:
    path = _path(project_id)
    if path.exists():
        path.unlink()


def archive_as_uncertain(project_id: str, pending: PendingReview) -> None:
    _UNCERTAIN_ROOT.mkdir(parents=True, exist_ok=True)
    run_id = pending.flush_attempt_id or str(uuid.uuid4())
    _write_atomic(_UNCERTAIN_ROOT / f"{run_id}.json", {
        "project_id": project_id,
        "candidate_ids": pending.candidate_ids,
        "interaction_from_offset": pending.interaction_from_offset,
        "interaction_through_offset": pending.interaction_through_offset,
        "profile_staging_from_offset": pending.profile_staging_from_offset,
        "profile_staging_through_offset": pending.profile_staging_through_offset,
        "flush_attempt_id": pending.flush_attempt_id,
        "timestamp": time.time(),
        "inferred_persona_proposal": pending.review.inferred_persona_text,
    })
