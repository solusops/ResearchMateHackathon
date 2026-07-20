"""Structured ingestion orchestration for papers, regions, and annotations."""

from __future__ import annotations

import io
import json
import os
import threading
from pathlib import Path
from typing import Any, Callable, Sequence

from pydantic import BaseModel

from app.observability.operation import Operation, observe_operation, observe_stage
from app.rag.academic_parser import AcademicDocumentParser
from app.rag.chromadb_client import ChromaDBClient
from app.rag.evidence_store import EvidenceStore
from app.rag.models import (
    BoundingBox,
    EvidenceRelation,
    EvidenceType,
    EvidenceUnit,
    ParsedAcademicDocument,
    RelationType,
    SourceKind,
    make_evidence_id,
    normalize_evidence_text,
)
from app.rag.project_memory import ProjectMemoryRecord, ProjectMemoryStore, make_project_memory_id
from app.rag.vector_indexes import PaperEvidenceIndex
from app.schemas.annotation import StudentAnnotation


DEFAULT_REGION_ROOT = Path(os.path.expanduser("~/.studybuddy/regions"))


class IngestionResult(BaseModel):
    project_id: str
    document_id: str
    filename: str
    page_count: int
    evidence_unit_count: int
    indexed_unit_count: int
    project_memory_count: int = 0
    parse_quality: str
    quality_flags: list[str]


class EvidenceIngestionService:
    _mutation_lock = threading.RLock()

    def __init__(
        self,
        *,
        parser: AcademicDocumentParser | None = None,
        store: EvidenceStore | None = None,
        paper_index: PaperEvidenceIndex | None = None,
        project_memory: ProjectMemoryStore | None = None,
        db: ChromaDBClient | None = None,
        region_root: Path | str | None = None,
        annotation_loader: Callable[[str], Sequence[StudentAnnotation]] | None = None,
    ) -> None:
        shared_db = db or ChromaDBClient()
        self.parser = parser or AcademicDocumentParser()
        self.store = store or EvidenceStore()
        self.paper_index = paper_index or PaperEvidenceIndex(shared_db)
        self.project_memory = project_memory or ProjectMemoryStore(shared_db)
        self.region_root = Path(region_root) if region_root is not None else DEFAULT_REGION_ROOT
        self.annotation_loader = annotation_loader or self._default_annotations

    def ingest_file(self, file_bytes: bytes, filename: str, project_id: str) -> IngestionResult:
        if not project_id:
            raise ValueError("project_id is required for evidence ingestion")
        document_id = ChromaDBClient.file_hash(file_bytes)
        with observe_operation(
            "rag.ingestion",
            subsystem="ingestion",
            attributes={"parser": "pymupdf4llm", "evidence_schema": 1},
        ) as op:
            with observe_stage(op, "pdf_parse", subsystem="ingestion"):
                parsed = self._parse(file_bytes, filename, project_id, document_id)
            indexed_count, memory_count = self._persist(parsed, observer=op)
            self._record_ingestion_result(op, parsed, indexed_count, memory_count)
            return IngestionResult(
                project_id=project_id,
                document_id=document_id,
                filename=filename,
                page_count=parsed.document.page_count,
                evidence_unit_count=len(parsed.units),
                indexed_unit_count=indexed_count,
                project_memory_count=memory_count,
                parse_quality=parsed.document.parse_quality,
                quality_flags=parsed.document.quality_flags,
            )

    def ingest_text(
        self,
        text: str,
        source_label: str,
        project_id: str,
        *,
        document_id: str | None = None,
    ) -> IngestionResult:
        """Ingest transcript/plain-text evidence without fixed-width chunks."""

        if not project_id:
            raise ValueError("project_id is required for evidence ingestion")
        stable_id = document_id or ChromaDBClient.file_hash(text.encode("utf-8"))
        with observe_operation(
            "rag.ingestion",
            subsystem="ingestion",
            attributes={"parser": "structured_text", "evidence_schema": 1},
        ) as op:
            with observe_stage(op, "pdf_parse", subsystem="ingestion"):
                parsed = self.parser.parse_text(text, source_label, project_id, stable_id)
            indexed_count, memory_count = self._persist(parsed, observer=op)
            self._record_ingestion_result(op, parsed, indexed_count, memory_count)
            return IngestionResult(
                project_id=project_id,
                document_id=stable_id,
                filename=source_label,
                page_count=parsed.document.page_count,
                evidence_unit_count=len(parsed.units),
                indexed_unit_count=indexed_count,
                project_memory_count=memory_count,
                parse_quality=parsed.document.parse_quality,
                quality_flags=parsed.document.quality_flags,
            )

    def ingest_project(self, project_id: str, files: Sequence[tuple[bytes, str]]) -> list[IngestionResult]:
        return [self.ingest_file(content, filename, project_id) for content, filename in files]

    def refresh_regions(self, project_id: str, document_id: str) -> int:
        """Reparse the source so removed/changed regions cannot leave stale units."""

        with self._mutation_lock:
            from app.services.project_files import list_project_files

            previous_count = len(self.store.get_units(project_id, document_ids=[document_id]))
            for source_path in map(Path, list_project_files(project_id)):
                payload = source_path.read_bytes()
                if ChromaDBClient.file_hash(payload) == document_id:
                    result = self.ingest_file(payload, source_path.name, project_id)
                    return result.evidence_unit_count - previous_count
            raise FileNotFoundError(f"source file missing for evidence refresh: {document_id}")

    def refresh_annotation(self, annotation: StudentAnnotation) -> int:
        return self.refresh_annotations(annotation.project_id, annotation.document_id)

    def refresh_annotations(self, project_id: str, document_id: str) -> int:
        with self._mutation_lock:
            parsed = self._load_parsed(project_id, document_id)
            removed_ids = {
                unit.evidence_id
                for unit in parsed.units
                if unit.source_kind is SourceKind.STUDENT_ANNOTATION
            }
            parsed.units = [unit for unit in parsed.units if unit.evidence_id not in removed_ids]
            parsed.relations = [
                relation
                for relation in parsed.relations
                if relation.source_evidence_id not in removed_ids and relation.target_evidence_id not in removed_ids
            ]
            self.project_memory.delete_annotation_document(project_id, document_id)
            memories = self._merge_annotations(
                parsed,
                self._project_annotations(project_id, document_id),
            )
            self.store.replace_document(parsed.document, parsed.units, parsed.relations)
            self.paper_index.replace_document(project_id, document_id, parsed.indexable_units())
            if memories:
                self.project_memory.upsert(memories)
            return len(memories)

    def remove_document(self, project_id: str, document_id: str) -> None:
        with self._mutation_lock:
            evidence_ids = [
                unit.evidence_id
                for unit in self.store.get_units(project_id, document_ids=[document_id])
            ]
            self.paper_index.delete_document(project_id, document_id)
            self.project_memory.delete_by_evidence_ids(project_id, evidence_ids)
            self.project_memory.delete_document(project_id, document_id)
            self.store.delete_document(project_id, document_id)

    def reset_project(self, project_id: str) -> None:
        """Discard all derived project evidence; uploaded source files are untouched."""

        with self._mutation_lock:
            self.store.clear_derived_data(project_id)
            self.paper_index.delete_project(project_id)
            self.project_memory.delete_project(project_id)

    def _persist(
        self,
        parsed: ParsedAcademicDocument,
        *,
        observer: Operation | None = None,
    ) -> tuple[int, int]:
        with self._mutation_lock:
            self._merge_regions(
                parsed,
                self._load_regions(
                    parsed.document.project_id,
                    parsed.document.document_id,
                ),
            )
            memories = self._merge_annotations(
                parsed,
                self._project_annotations(
                    parsed.document.project_id,
                    parsed.document.document_id,
                ),
            )
            if observer is None:
                self.store.replace_document(parsed.document, parsed.units, parsed.relations)
            else:
                with observe_stage(observer, "canonical_store", subsystem="ingestion"):
                    self.store.replace_document(parsed.document, parsed.units, parsed.relations)

            # PaperEvidenceIndex owns embedding plus Chroma replacement as one
            # atomic derived-index write. Its child operations expose the
            # embedding/upsert split; this parent stage truthfully measures the
            # complete index mutation without pretending to isolate either.
            if observer is None:
                indexed_count = self.paper_index.replace_document(
                    parsed.document.project_id,
                    parsed.document.document_id,
                    parsed.indexable_units(),
                )
            else:
                with observe_stage(observer, "dense_index_write", subsystem="ingestion"):
                    indexed_count = self.paper_index.replace_document(
                        parsed.document.project_id,
                        parsed.document.document_id,
                        parsed.indexable_units(),
                    )
            if memories and observer is not None:
                with observe_stage(observer, "project_memory_write", subsystem="memory"):
                    memory_count = self.project_memory.upsert(memories)
            else:
                memory_count = self.project_memory.upsert(memories) if memories else 0
            return indexed_count, memory_count

    @staticmethod
    def _record_ingestion_result(
        op: Operation,
        parsed: ParsedAcademicDocument,
        indexed_count: int,
        memory_count: int,
    ) -> None:
        """Export bounded structural ingestion facts, never document content."""

        op.add_count("page_count", parsed.document.page_count)
        op.add_count("evidence_unit_count", len(parsed.units))
        op.add_count("indexed_unit_count", indexed_count)
        op.add_count("project_memory_count", memory_count)
        for evidence_type in EvidenceType:
            count = sum(1 for unit in parsed.units if unit.element_type is evidence_type)
            if count:
                op.add_count(f"evidence_type.{evidence_type.value}", count)
        quality_flag_count = len(parsed.document.quality_flags) + sum(
            len(unit.quality_flags) for unit in parsed.units
        )
        op.add_count("quality_flag_count", quality_flag_count)
        op.set("parse_quality", parsed.document.parse_quality)
        op.set("has_quality_flags", bool(quality_flag_count))
        if parsed.document.parse_quality == "empty":
            op.mark_terminal("success_empty")
        elif parsed.document.parse_quality == "degraded":
            op.mark_terminal("degraded")

    def _project_annotations(
        self,
        project_id: str,
        document_id: str,
    ) -> list[StudentAnnotation]:
        return [
            annotation
            for annotation in self.annotation_loader(document_id)
            if annotation.project_id == project_id
        ]

    def _parse(
        self,
        file_bytes: bytes,
        filename: str,
        project_id: str,
        document_id: str,
    ) -> ParsedAcademicDocument:
        extension = Path(filename).suffix.lower()
        with observe_operation("academic.parse", subsystem="ingestion"):
            if extension == ".pdf":
                return self.parser.parse_pdf(file_bytes, filename, project_id, document_id)
            if extension == ".docx":
                import docx

                document = docx.Document(io.BytesIO(file_bytes))
                blocks: list[str] = []
                for paragraph in document.paragraphs:
                    text = paragraph.text.strip()
                    if not text:
                        continue
                    style_name = str(getattr(paragraph.style, "name", "") or "")
                    if style_name.startswith("Heading"):
                        level_text = style_name.removeprefix("Heading").strip()
                        level = int(level_text) if level_text.isdigit() else 1
                        blocks.append(f"{'#' * min(max(level, 1), 6)} {text}")
                    else:
                        blocks.append(text)
                return self.parser.parse_text("\n\n".join(blocks), filename, project_id, document_id)
            return self.parser.parse_text(
                file_bytes.decode("utf-8", errors="replace"),
                filename,
                project_id,
                document_id,
            )

    def _load_parsed(self, project_id: str, document_id: str) -> ParsedAcademicDocument:
        document = self.store.get_document(project_id, document_id)
        if document is None:
            raise KeyError(f"document is not indexed for project: {document_id}")
        units = self.store.get_units(project_id, document_ids=[document_id])
        relations = self.store.get_relations([unit.evidence_id for unit in units])
        return ParsedAcademicDocument(document=document, units=units, relations=relations)

    def _load_regions(
        self,
        project_id: str,
        document_id: str,
    ) -> dict[str, list[dict[str, Any]]]:
        path = self.region_root / project_id / f"{document_id}.json"
        if not path.exists():
            return {}
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            return payload if isinstance(payload, dict) else {}
        except (OSError, ValueError, json.JSONDecodeError):
            return {}

    def _merge_regions(
        self,
        parsed: ParsedAcademicDocument,
        region_cache: dict[str, list[dict[str, Any]]],
    ) -> None:
        if not region_cache:
            return
        next_ordinal = max((unit.ordinal for unit in parsed.units), default=-1) + 1
        for page_key, regions in region_cache.items():
            try:
                page_number = int(page_key) + 1  # region API uses zero-based pages
            except (TypeError, ValueError):
                continue
            for region in regions if isinstance(regions, list) else []:
                bbox = _region_box(region.get("bbox_norm"))
                if bbox is None:
                    continue
                element_type = _region_type(str(region.get("type") or "figure"))
                caption = normalize_evidence_text(str(region.get("caption") or ""))
                description = normalize_evidence_text(str(region.get("extracted_content") or ""))
                region_id = str(region.get("id") or "")
                match = _matching_visual(parsed.units, page_number, bbox)
                if match is not None:
                    if element_type is not EvidenceType.FIGURE:
                        match.element_type = element_type
                    if caption:
                        match.caption = caption
                    if description:
                        if element_type is EvidenceType.TABLE:
                            match.table_markdown = description
                        else:
                            match.visual_description = description
                    match.metadata["region_id"] = region_id
                    match.quality_flags = [
                        flag
                        for flag in match.quality_flags
                        if flag not in {"visual_description_pending", "content_empty"}
                    ]
                    match.retrieval_text = _append_visual_context(match.retrieval_text, caption, description)
                    continue
                section_path, parent_id = _nearby_section(parsed.units, page_number, bbox)
                content_key = region_id or caption or description or json.dumps(bbox.rounded(), sort_keys=True)
                evidence_id = make_evidence_id(
                    parsed.document.project_id,
                    parsed.document.document_id,
                    page_number,
                    bbox,
                    element_type,
                    content_key,
                )
                parsed.units.append(
                    EvidenceUnit(
                        evidence_id=evidence_id,
                        project_id=parsed.document.project_id,
                        document_id=parsed.document.document_id,
                        element_type=element_type,
                        page_start=page_number,
                        page_end=page_number,
                        parent_id=parent_id,
                        section_path=section_path,
                        ordinal=next_ordinal,
                        bbox_norm=bbox,
                        retrieval_text=_append_visual_context(
                            f"Paper: {parsed.document.title}\n"
                            f"Section: {' > '.join(section_path)}\n"
                            f"Element: {element_type.value}",
                            caption,
                            description,
                        ),
                        caption=caption,
                        table_markdown=description if element_type is EvidenceType.TABLE else "",
                        visual_description="" if element_type is EvidenceType.TABLE else description,
                        quality_flags=[] if description else ["visual_description_pending"],
                        metadata={"region_id": region_id, "region_source": "region_cache"},
                    )
                )
                next_ordinal += 1

    def _merge_annotations(
        self,
        parsed: ParsedAcademicDocument,
        annotations: Sequence[StudentAnnotation],
    ) -> list[ProjectMemoryRecord]:
        memories: list[ProjectMemoryRecord] = []
        next_ordinal = max((unit.ordinal for unit in parsed.units), default=-1) + 1
        existing_ids = {unit.evidence_id for unit in parsed.units}
        for annotation in annotations:
            target_ids: list[str] = []
            annotation_unit_ids: list[str] = []
            for snippet_index, snippet in enumerate(annotation.target_snippets):
                boxes = [
                    BoundingBox(x=box.x, y=box.y, w=box.w, h=box.h)
                    for box in snippet.boxes
                    if box.w > 0 and box.h > 0
                ]
                target_ids.extend(
                    _resolve_units(parsed.units, snippet.page_number, boxes, snippet.text)
                )
                bbox = boxes[0] if boxes else None
                evidence_id = make_evidence_id(
                    parsed.document.project_id,
                    parsed.document.document_id,
                    max(1, snippet.page_number),
                    bbox,
                    EvidenceType.ANNOTATION,
                    f"{annotation.annotation_id}:{snippet_index}",
                )
                if evidence_id in existing_ids:
                    continue
                annotation_unit_ids.append(evidence_id)
                existing_ids.add(evidence_id)
                parsed.units.append(
                    EvidenceUnit(
                        evidence_id=evidence_id,
                        project_id=annotation.project_id,
                        document_id=annotation.document_id,
                        element_type=EvidenceType.ANNOTATION,
                        page_start=max(1, snippet.page_number),
                        page_end=max(1, snippet.page_number),
                        section_path=_section_for_targets(parsed.units, target_ids),
                        ordinal=next_ordinal,
                        bbox_norm=bbox,
                        raw_text=annotation.note_text or "",
                        retrieval_text=annotation.note_text or "",
                        annotation_ids=[annotation.annotation_id],
                        source_kind=SourceKind.STUDENT_ANNOTATION,
                        metadata={
                            "annotation_id": annotation.annotation_id,
                            "selected_text": snippet.text,
                            "snippet_index": snippet_index,
                        },
                    )
                )
                next_ordinal += 1
            for annotation_unit_id in annotation_unit_ids:
                for target_id in dict.fromkeys(target_ids):
                    parsed.relations.append(
                        EvidenceRelation(
                            source_evidence_id=annotation_unit_id,
                            target_evidence_id=target_id,
                            relation_type=RelationType.ANNOTATES,
                            derivation="user",
                        )
                    )
            note = normalize_evidence_text(annotation.note_text or "")
            if note:
                novelty_key = f"annotation:{annotation.annotation_id}"
                memories.append(
                    ProjectMemoryRecord(
                        memory_id=make_project_memory_id(
                            annotation.project_id,
                            "annotation_note",
                            novelty_key,
                            note,
                        ),
                        project_id=annotation.project_id,
                        kind="annotation_note",
                        statement=note,
                        evidence_ids=list(dict.fromkeys(target_ids)),
                        interaction_ids=[annotation.annotation_id],
                        attribution="explicit_student",
                        confidence=1.0,
                        novelty_key=novelty_key,
                        metadata={"document_id": annotation.document_id},
                    )
                )
        return memories

    @staticmethod
    def _default_annotations(document_id: str) -> Sequence[StudentAnnotation]:
        from app.services.annotation_service import get_annotation_service

        return get_annotation_service().get_for_document(document_id)


def _region_box(payload: Any) -> BoundingBox | None:
    if not isinstance(payload, dict):
        return None
    try:
        return BoundingBox(
            x=float(payload["x"]),
            y=float(payload["y"]),
            w=float(payload["w"]),
            h=float(payload["h"]),
        )
    except (KeyError, TypeError, ValueError):
        return None


def _region_type(value: str) -> EvidenceType:
    normalized = value.casefold().strip()
    if "table" in normalized:
        return EvidenceType.TABLE
    if "plot" in normalized or "chart" in normalized or "graph" in normalized:
        return EvidenceType.PLOT
    if "diagram" in normalized:
        return EvidenceType.DIAGRAM
    if "formula" in normalized or "equation" in normalized:
        return EvidenceType.FORMULA
    return EvidenceType.FIGURE


def _matching_visual(
    units: Sequence[EvidenceUnit],
    page_number: int,
    bbox: BoundingBox,
) -> EvidenceUnit | None:
    compatible = {
        EvidenceType.FIGURE,
        EvidenceType.PLOT,
        EvidenceType.DIAGRAM,
        EvidenceType.TABLE,
        EvidenceType.FORMULA,
    }
    candidates = [
        (unit.bbox_norm.intersection_ratio(bbox), unit)
        for unit in units
        if unit.page_start == page_number
        and unit.element_type in compatible
        and unit.bbox_norm is not None
    ]
    if not candidates:
        return None
    score, unit = max(candidates, key=lambda item: item[0])
    return unit if score >= 0.45 else None


def _nearby_section(
    units: Sequence[EvidenceUnit],
    page_number: int,
    bbox: BoundingBox,
) -> tuple[list[str], str | None]:
    candidates = [
        unit
        for unit in units
        if unit.page_start == page_number
        and unit.section_path
        and unit.bbox_norm is not None
        and unit.source_kind is SourceKind.PAPER
    ]
    if not candidates:
        return [], None
    nearest = min(
        candidates,
        key=lambda unit: abs((unit.bbox_norm.y + unit.bbox_norm.h / 2) - (bbox.y + bbox.h / 2)),
    )
    return list(nearest.section_path), nearest.parent_id


def _append_visual_context(base: str, caption: str, description: str) -> str:
    parts = [base.strip()]
    if caption:
        parts.append(f"Caption: {caption}")
    if description:
        parts.append(f"Visual content: {description}")
    return "\n".join(part for part in parts if part)


def _resolve_units(
    units: Sequence[EvidenceUnit],
    page_number: int,
    boxes: Sequence[BoundingBox],
    text: str,
) -> list[str]:
    normalized = normalize_evidence_text(text).casefold()
    scores: list[tuple[float, str]] = []
    for unit in units:
        if unit.page_start > page_number or unit.page_end < page_number:
            continue
        box_score = 0.0
        if boxes and unit.bbox_norm:
            box_score = max(unit.bbox_norm.intersection_ratio(box) for box in boxes)
        unit_text = normalize_evidence_text(unit.raw_text or unit.table_markdown or unit.caption).casefold()
        text_score = 1.0 if normalized and normalized in unit_text else 0.0
        if not text_score and normalized and unit_text:
            query_terms = set(normalized.split())
            text_score = len(query_terms.intersection(unit_text.split())) / max(1, len(query_terms))
        score = box_score * 2 + text_score
        if score > 0:
            scores.append((score, unit.evidence_id))
    scores.sort(reverse=True)
    return [evidence_id for _, evidence_id in scores[:6]]


def _section_for_targets(units: Sequence[EvidenceUnit], target_ids: Sequence[str]) -> list[str]:
    targets = set(target_ids)
    for unit in units:
        if unit.evidence_id in targets and unit.section_path:
            return list(unit.section_path)
    return []
