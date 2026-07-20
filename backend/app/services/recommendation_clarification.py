"""Short-lived, project-scoped continuation state for paper discovery."""
from __future__ import annotations

import json
import os
import secrets
import tempfile
import threading
import time
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field


class ClarificationChoice(BaseModel):
    id: str
    label: str
    resolved_values: dict[str, str | int | bool] = Field(default_factory=dict)


class RecommendationCoverage(BaseModel):
    requested: int
    returned: int
    complete: bool
    message: str | None = None


class RecommendationResult(BaseModel):
    kind: Literal["recommendations"] = "recommendations"
    papers: list[dict[str, Any]] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    coverage: RecommendationCoverage


class RecommendationClarification(BaseModel):
    kind: Literal["clarification_required"] = "clarification_required"
    clarification_token: str
    question: str
    choices: list[ClarificationChoice]
    expires_at: datetime


RecommendationOutcome = RecommendationResult | RecommendationClarification


class ClarificationStateError(LookupError):
    pass


class ClarificationExpiredError(ClarificationStateError):
    pass


class ClarificationProjectError(ClarificationStateError):
    pass


class PendingRecommendation(BaseModel):
    token: str
    project_id: str
    query: str
    project_context_enabled: bool
    plan: dict[str, Any]
    question_key: str
    choices: list[ClarificationChoice]
    created_at: float
    expires_at: float


class RecommendationClarificationStore:
    """Atomic JSON continuation store with consume-once semantics."""

    _lock = threading.Lock()

    def __init__(self, root: str | None = None, ttl_seconds: int = 600) -> None:
        self.root = root or os.path.expanduser("~/.studybuddy/recommendation_clarifications")
        self.ttl_seconds = max(60, ttl_seconds)
        os.makedirs(self.root, exist_ok=True)

    def _path(self, token: str) -> str:
        if not token or any(ch not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for ch in token):
            raise ClarificationStateError("Clarification token was not found.")
        return os.path.join(self.root, f"{token}.json")

    def create(
        self,
        *,
        project_id: str,
        query: str,
        project_context_enabled: bool,
        plan: dict[str, Any],
        question_key: str,
        choices: list[ClarificationChoice],
    ) -> PendingRecommendation:
        now = time.time()
        pending = PendingRecommendation(
            token=secrets.token_urlsafe(24),
            project_id=project_id,
            query=query,
            project_context_enabled=project_context_enabled,
            plan=plan,
            question_key=question_key,
            choices=choices,
            created_at=now,
            expires_at=now + self.ttl_seconds,
        )
        path = self._path(pending.token)
        descriptor, temporary = tempfile.mkstemp(
            prefix=f".{pending.token}.", suffix=".tmp", dir=self.root, text=True
        )
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as file:
                json.dump(pending.model_dump(mode="json"), file, indent=2)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.remove(temporary)
        return pending

    def consume(self, *, project_id: str, token: str) -> PendingRecommendation:
        path = self._path(token)
        with self._lock:
            try:
                with open(path, encoding="utf-8") as file:
                    pending = PendingRecommendation.model_validate(json.load(file))
            except FileNotFoundError as exc:
                raise ClarificationStateError("Clarification token was not found or was already used.") from exc
            except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
                raise ClarificationStateError("Clarification state could not be read.") from exc
            if pending.project_id != project_id:
                raise ClarificationProjectError("Clarification token belongs to another project.")
            try:
                os.remove(path)
            except FileNotFoundError as exc:
                raise ClarificationStateError("Clarification token was already used.") from exc
        if pending.expires_at <= time.time():
            raise ClarificationExpiredError("Clarification token has expired.")
        return pending

    @staticmethod
    def expires_at_datetime(pending: PendingRecommendation) -> datetime:
        return datetime.fromtimestamp(pending.expires_at, tz=timezone.utc)
