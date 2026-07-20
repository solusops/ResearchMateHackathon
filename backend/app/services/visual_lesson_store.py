from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path

from pydantic import ValidationError

from app.schemas.composition import CheckpointUpdate, CompositionSpec, RuntimeCheckpoint
from app.schemas.visual_lesson import ArrayAlgorithmSpec, DifferentialEquationSpec, GraphAlgorithmSpec, NucleicAcidSpec, ProteinLessonSpec, ThermodynamicsSpec, VisualLessonSpec


StoredLessonSpec = VisualLessonSpec | ProteinLessonSpec | NucleicAcidSpec | ThermodynamicsSpec | DifferentialEquationSpec | GraphAlgorithmSpec | ArrayAlgorithmSpec | CompositionSpec


SPEC_REGISTRY = {
    "attention": VisualLessonSpec,
    "protein": ProteinLessonSpec,
    "nucleic_acid": NucleicAcidSpec,
    "thermodynamics": ThermodynamicsSpec,
    "differential_equation": DifferentialEquationSpec,
    "graph_algorithm": GraphAlgorithmSpec,
    "array_algorithm": ArrayAlgorithmSpec,
    "composition": CompositionSpec,
}


class LessonNotFoundError(FileNotFoundError):
    pass


class LessonVersionError(ValueError):
    pass


class CheckpointConflictError(ValueError):
    pass


class VisualLessonStore:
    def __init__(self, root: str | Path | None = None) -> None:
        self.root = Path(root or Path.home() / ".studybuddy" / "visual_lessons")
        self.root.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _safe(value: str) -> str:
        return (value or "project").replace("/", "_").replace("\\", "_").replace("..", "_")

    def _project_dir(self, project_id: str) -> Path:
        return self.root / self._safe(project_id)

    @staticmethod
    def _canonical(spec: StoredLessonSpec) -> str:
        return json.dumps(spec.model_dump(mode="json"), ensure_ascii=False, sort_keys=True, separators=(",", ":"))

    def save(self, spec: StoredLessonSpec) -> str:
        canonical = self._canonical(spec)
        lesson_id = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        project_dir = self._project_dir(spec.project_id)
        project_dir.mkdir(parents=True, exist_ok=True)
        destination = project_dir / f"{lesson_id}.json"
        if destination.exists():
            return lesson_id
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", delete=False, dir=project_dir, prefix=f".{lesson_id}.", suffix=".tmp"
        ) as handle:
            handle.write(json.dumps(spec.model_dump(mode="json"), ensure_ascii=False, indent=2) + "\n")
            temp_name = handle.name
        os.replace(temp_name, destination)
        return lesson_id

    def load(self, project_id: str, lesson_id: str) -> StoredLessonSpec:
        if not lesson_id or any(ch not in "0123456789abcdef" for ch in lesson_id.lower()) or len(lesson_id) != 64:
            raise LessonNotFoundError("Visual lesson not found")
        path = self._project_dir(project_id) / f"{lesson_id}.json"
        if not path.exists():
            raise LessonNotFoundError("Visual lesson not found")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise LessonNotFoundError("Visual lesson could not be read") from exc
        if raw.get("version") != "1.0":
            raise LessonVersionError(f"Unsupported visual lesson version: {raw.get('version')}")
        try:
            capability = raw.get("capability", "attention")
            model = SPEC_REGISTRY.get(capability)
            if model is None:
                raise LessonVersionError(f"Unsupported visual lesson capability: {capability}")
            spec = model.model_validate(raw)
        except ValidationError as exc:
            raise LessonVersionError("Stored visual lesson does not match version 1.0") from exc
        if spec.project_id != project_id:
            raise LessonNotFoundError("Visual lesson does not belong to this project")
        return spec

    def save_asset(self, project_id: str, data: bytes, coordinate_format: str) -> str:
        if coordinate_format not in {"bcif", "cif"}:
            raise ValueError("Unsupported molecular coordinate format")
        asset_id = hashlib.sha256(data).hexdigest()
        asset_dir = self._project_dir(project_id) / "assets"
        asset_dir.mkdir(parents=True, exist_ok=True)
        destination = asset_dir / f"{asset_id}.{coordinate_format}"
        if destination.exists():
            return asset_id
        with tempfile.NamedTemporaryFile("wb", delete=False, dir=asset_dir, prefix=f".{asset_id}.", suffix=".tmp") as handle:
            handle.write(data)
            temp_name = handle.name
        os.replace(temp_name, destination)
        return asset_id

    def load_checkpoint(self, project_id: str, lesson_id: str) -> RuntimeCheckpoint | None:
        self.load(project_id, lesson_id)
        path = self._project_dir(project_id) / f"{lesson_id}.checkpoint.json"
        if not path.exists():
            return None
        try:
            return RuntimeCheckpoint.model_validate_json(path.read_text(encoding="utf-8"))
        except (OSError, ValidationError, ValueError) as exc:
            raise LessonVersionError("Stored visualization checkpoint is invalid") from exc

    def save_checkpoint(self, project_id: str, lesson_id: str, update: CheckpointUpdate) -> RuntimeCheckpoint:
        spec = self.load(project_id, lesson_id)
        if not isinstance(spec, CompositionSpec):
            raise LessonVersionError("Runtime checkpoints are supported only for compositions")
        current = self.load_checkpoint(project_id, lesson_id)
        current_revision = current.checkpoint_revision if current else 0
        if update.base_checkpoint_revision != current_revision:
            raise CheckpointConflictError("The visualization was changed by another runtime")
        checkpoint = RuntimeCheckpoint(
            composition_id=lesson_id,
            checkpoint_revision=current_revision + 1,
            parameter_revision=update.parameter_revision,
            parameter_values=update.parameter_values,
            compiler_versions=update.compiler_versions,
        )
        project_dir = self._project_dir(project_id)
        destination = project_dir / f"{lesson_id}.checkpoint.json"
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False, dir=project_dir, prefix=f".{lesson_id}.checkpoint.", suffix=".tmp") as handle:
            handle.write(checkpoint.model_dump_json(indent=2) + "\n")
            temp_name = handle.name
        os.replace(temp_name, destination)
        return checkpoint

    def asset_path(self, project_id: str, asset_id: str, coordinate_format: str) -> Path:
        if len(asset_id) != 64 or any(ch not in "0123456789abcdef" for ch in asset_id.lower()):
            raise LessonNotFoundError("Molecular structure asset not found")
        if coordinate_format not in {"bcif", "cif"}:
            raise LessonNotFoundError("Molecular structure asset not found")
        path = self._project_dir(project_id) / "assets" / f"{asset_id}.{coordinate_format}"
        if not path.exists():
            raise LessonNotFoundError("Molecular structure asset not found")
        return path

    def delete_project(self, project_id: str) -> None:
        project_dir = self._project_dir(project_id)
        if project_dir.exists() and project_dir.parent == self.root:
            shutil.rmtree(project_dir)
