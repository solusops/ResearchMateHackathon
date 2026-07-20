"""Deterministic clean rebuild of derived evidence from preserved project sources."""

from __future__ import annotations

import threading
import time
import hashlib
from pathlib import Path
from typing import Any

from app.observability.operation import observe_operation, observe_stage
from app.rag.evidence_ingestion import EvidenceIngestionService
from app.services.project_files import list_project_files


class EvidenceRebuildService:
    _lock = threading.Lock()
    _status: dict[str, dict[str, Any]] = {}

    def __init__(self, ingestion: EvidenceIngestionService | None = None) -> None:
        self.ingestion = ingestion or EvidenceIngestionService()

    def status(self, project_id: str) -> dict[str, Any]:
        return dict(self._status.get(project_id) or {
            "project_id": project_id,
            "state": "not_started",
            "documents_total": 0,
            "documents_completed": 0,
            "evidence_units": 0,
            "errors": [],
        })

    def rebuild_project(self, project_id: str) -> dict[str, Any]:
        if not project_id:
            raise ValueError("project_id is required")
        with self._lock:
            files = [Path(path) for path in list_project_files(project_id)]
            status = {
                "project_id": project_id,
                "state": "running",
                "documents_total": len(files),
                "documents_completed": 0,
                "evidence_units": 0,
                "errors": [],
                "started_at": time.time(),
            }
            self._status[project_id] = status
            with observe_operation(
                "rag.rebuild_project",
                subsystem="ingestion",
                attributes={"document_count": len(files), "evidence_schema": 1},
            ) as op:
                self.ingestion.reset_project(project_id)
                from app.services.graph_state import GraphStateManager

                graph_state = GraphStateManager()
                graph_state.clear_session(project_id)
                successful_hashes: list[str] = []
                for path in files:
                    try:
                        # Do not attach the filename, document hash, or path to
                        # the stage. The child span covers validation and the
                        # normal ingestion path while retaining safe counts.
                        with observe_stage(op, "rebuild_document", subsystem="ingestion") as document_op:
                            payload = path.read_bytes()
                            document_digest = hashlib.sha256(payload).hexdigest()
                            result = self.ingestion.ingest_file(payload, path.name, project_id)
                            document_op.add_count("evidence_unit_count", result.evidence_unit_count)
                        status["documents_completed"] += 1
                        status["evidence_units"] += result.evidence_unit_count
                        successful_hashes.append(document_digest)
                    except Exception as exc:  # noqa: BLE001
                        op.record_exception(
                            exc,
                            escaped=False,
                            stage="rebuild_document",
                            category="rebuild_document_failure",
                        )
                        status["errors"].append({"filename": path.name, "error": type(exc).__name__})
                if successful_hashes:
                    combined_id = hashlib.sha256(
                        "|".join(sorted(successful_hashes)).encode("utf-8")
                    ).hexdigest()
                    graph_state.clear_document_graph(combined_id)
                status["state"] = "degraded" if status["errors"] else "ready"
                status["completed_at"] = time.time()
                op.add_count("documents_total", status["documents_total"])
                op.add_count("documents_completed", status["documents_completed"])
                op.add_count("documents_succeeded", status["documents_completed"])
                op.add_count("documents_failed", len(status["errors"]))
                op.add_count("evidence_unit_count", status["evidence_units"])
                op.add_count("error_count", len(status["errors"]))
                if status["errors"]:
                    op.mark_terminal("degraded")
            return dict(status)
