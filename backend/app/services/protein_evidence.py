from __future__ import annotations

import asyncio
import os

from app.schemas.visual_lesson import EvidenceSource, VisualizationRequest
from app.services.visual_evidence import VisualEvidenceResolver, _clean


class ProteinEvidenceResolver:
    """Collect explanatory context; official identity facts are added by ProteinResolver."""

    def __init__(self, base: VisualEvidenceResolver | None = None) -> None:
        self.base = base or VisualEvidenceResolver()

    async def resolve_context(self, project_id: str, request: VisualizationRequest) -> tuple[list[EvidenceSource], list[str]]:
        warnings: list[str] = []
        sources = self.base._selection_sources(request)
        queries = list(dict.fromkeys(filter(None, [
            _clean(request.prompt),
            _clean(request.selection_text),
            "protein structure chains domains ligands binding site",
        ])))
        project_task = (
            asyncio.create_task(self.base._project_search(project_id, queries, request.active_document_ids))
            if request.project_context_enabled else None
        )
        image_task = asyncio.create_task(self.base._image_source(request))
        web_rows: list[dict] = []
        if os.getenv("TAVILY_API_KEY"):
            try:
                search = self.base._web_search or self.base._default_web_search
                batches = await asyncio.gather(*(search(query) for query in queries[:2]), return_exceptions=True)
                for batch in batches:
                    if isinstance(batch, list):
                        web_rows.extend(batch)
                if not web_rows:
                    warnings.append("Live web research returned no explanatory protein sources.")
            except Exception:
                warnings.append("Live web research failed; official database and project evidence were still used.")
        else:
            warnings.append("Live web research was unavailable; official database and project evidence were used.")
        if project_task is not None:
            try:
                project_rows = await project_task
                sources.extend(self.base._candidate_sources(project_rows, "project"))
            except Exception:
                warnings.append("Project evidence retrieval failed; official protein databases were still used.")
        image_source = await image_task
        if image_source:
            sources.append(image_source)
        elif request.selection_image_base64:
            warnings.append("The selected image could not be interpreted for protein resolution.")
        sources.extend(self.base._candidate_sources(web_rows, "web"))
        return sources, warnings
