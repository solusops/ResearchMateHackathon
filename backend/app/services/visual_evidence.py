from __future__ import annotations

import asyncio
import hashlib
import os
import re
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from app.rag.chromadb_client import ChromaDBClient
from app.rag.models import ConsumerType, EvidenceRequest
from app.rag.retrieval_service import PaperEvidenceService
from app.schemas.visual_lesson import (
    EvidenceBox,
    EvidenceBundle,
    EvidenceClaim,
    EvidenceSource,
    VisualizationRequest,
)


CANONICAL_SOURCE = EvidenceSource(
    source_id="builtin:vaswani-2017",
    origin="builtin",
    title="Attention Is All You Need",
    url="https://arxiv.org/abs/1706.03762",
    authority="canonical",
)

_QUERIES = (
    "scaled dot-product attention",
    "attention query key value projections Q K V",
    "attention Q K transpose square root d_k scaling",
    "row-wise softmax attention weights",
    "causal attention mask weighted value aggregation",
)

_CLAIMS = (
    (
        "qkv-projections",
        "Queries, keys, and values are projections used by the attention computation.",
        ("query", "queries", "key", "keys", "value", "values", "q", "k", "v"),
    ),
    (
        "query-key-products",
        "Attention logits are formed from query-key products before normalization.",
        ("qk", "query-key", "dot product", "transpose", "logit"),
    ),
    (
        "scale-key-dimension",
        "Scaled dot-product attention divides logits by the square root of the key dimension.",
        ("sqrt", "square root", "d_k", "dimension", "scale"),
    ),
    (
        "row-softmax",
        "Softmax normalizes each query row into attention weights.",
        ("softmax", "normalize", "attention weight"),
    ),
    (
        "value-aggregation",
        "Attention weights combine the value vectors into output vectors.",
        ("weighted", "aggregate", "output", "value vectors"),
    ),
    (
        "causal-mask",
        "A causal mask prevents a position from attending to later positions.",
        ("causal", "mask", "future", "later position"),
    ),
)


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def _anchor(text: str, maximum: int = 120) -> str:
    cleaned = _clean(text)
    if not cleaned:
        return ""
    return cleaned[:maximum].rstrip()


def _source_id(prefix: str, *parts: str) -> str:
    digest = hashlib.sha256("|".join(parts).encode("utf-8", errors="ignore")).hexdigest()[:16]
    return f"{prefix}:{digest}"


def _authority(url: str) -> str:
    lowered = (url or "").lower()
    if any(domain in lowered for domain in ("arxiv.org", "acm.org", "ieee.org")):
        return "primary"
    if any(domain in lowered for domain in ("pytorch.org", "tensorflow.org", "google.", ".edu/")):
        return "official"
    return "secondary"


def _contains_keyword(text: str, keyword: str) -> bool:
    if len(keyword) <= 2:
        return re.search(rf"(?<!\w){re.escape(keyword)}(?!\w)", text) is not None
    return keyword in text


class VisualEvidenceResolver:
    def __init__(
        self,
        *,
        project_search: Callable[[str, list[str], list[str]], Awaitable[list[dict[str, Any]]]] | None = None,
        web_search: Callable[[str], Awaitable[list[dict[str, Any]]]] | None = None,
        web_available: bool | None = None,
        senses: Any | None = None,
    ) -> None:
        self._project_search = project_search or self._default_project_search
        self._web_search = web_search
        self._web_available = bool(os.getenv("TAVILY_API_KEY")) if web_available is None else web_available
        self._senses = senses

    async def _default_project_search(self, project_id: str, queries: list[str], document_ids: list[str]) -> list[dict[str, Any]]:
        loop = asyncio.get_running_loop()

        def run_structured_retrieval() -> list[dict[str, Any]]:
            rows: list[dict[str, Any]] = []
            service = PaperEvidenceService()
            for query in queries:
                result = service.retrieve(EvidenceRequest(
                    query=query,
                    consumer=ConsumerType.VISUALIZATION,
                    project_id=project_id,
                    document_ids=document_ids,
                    token_budget=2200,
                    project_memory_policy="none",
                    student_memory_policy="none",
                ))
                citations = {citation.evidence_id: citation for citation in result.citations}
                rows.extend({
                    "text": item.evidence.index_text,
                    "source": citations.get(item.evidence.evidence_id).filename
                    if item.evidence.evidence_id in citations else item.evidence.document_id,
                    "document_id": item.evidence.document_id,
                    "evidence_id": item.evidence.evidence_id,
                    "page": item.evidence.page_start,
                    "bbox_norm": item.evidence.bbox_norm.rounded() if item.evidence.bbox_norm else None,
                } for item in result.evidence[:5])
            return rows

        return await loop.run_in_executor(None, run_structured_retrieval)

    @staticmethod
    def _page_search(project_id: str, queries: list[str], document_ids: list[str]) -> list[dict[str, Any]]:
        try:
            import fitz
            from app.services.project_files import list_project_files
        except Exception:
            return []

        query_terms = {
            term.lower()
            for query in queries
            for term in re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,}", query)
            if term.lower() not in {"the", "and", "with", "from", "into"}
        }
        rows: list[dict[str, Any]] = []
        for file_path in list_project_files(project_id):
            try:
                path = Path(file_path)
                content = path.read_bytes()
                document_id = ChromaDBClient.file_hash(content)
                if document_ids and document_id not in document_ids:
                    continue
                document = fitz.open(file_path)
                scored_pages: list[tuple[int, int, str]] = []
                for index, page in enumerate(document):
                    text = _clean(page.get_text("text"))
                    lowered = text.lower()
                    score = sum(lowered.count(term) for term in query_terms)
                    if score:
                        scored_pages.append((score, index + 1, text))
                for _, page_number, text in sorted(scored_pages, reverse=True)[:3]:
                    rows.append({
                        "text": text[:1800],
                        "source": path.name,
                        "document_id": document_id,
                        "page_number": page_number,
                    })
            except Exception:
                continue
        return rows

    async def _default_web_search(self, query: str) -> list[dict[str, Any]]:
        from app.agents.wiki_agent import WikiAgent

        return await WikiAgent().search_tavily(query)

    async def _research_queries(self, request: VisualizationRequest, base_queries: list[str]) -> list[str]:
        """Reuse the net-research decomposer without allowing it to disable required research."""
        if self._web_search is not None:
            return base_queries
        try:
            from app.agents.net_research_agent import NetResearchAgent

            loop = asyncio.get_running_loop()
            plan = await loop.run_in_executor(
                None,
                NetResearchAgent().plan,
                request.prompt,
                request.selection_text or request.surrounding_context,
            )
            decomposed = [item.search_query for item in plan.sub_queries]
            return list(dict.fromkeys([*decomposed, *base_queries]))
        except Exception:
            return base_queries

    async def _image_source(self, request: VisualizationRequest) -> EvidenceSource | None:
        if not request.selection_image_base64:
            return None
        try:
            if self._senses is None:
                from app.agents.senses_agent import SensesAgent

                self._senses = SensesAgent()
            loop = asyncio.get_running_loop()
            description = await loop.run_in_executor(
                None,
                lambda: self._senses.describe_region(request.selection_image_base64, "equation or diagram"),
            )
            excerpt = _clean(f"{description.caption} {description.extracted_content}")
            return EvidenceSource(
                source_id=_source_id("selection-image", excerpt),
                origin="selection",
                title="Selected paper region",
                anchor=_anchor(excerpt),
                excerpt=excerpt,
                authority="explicit",
            )
        except Exception:
            return None

    @staticmethod
    def _selection_sources(request: VisualizationRequest) -> list[EvidenceSource]:
        sources: list[EvidenceSource] = []
        selection = _clean(request.selection_text)
        if selection:
            snippet = request.selection_snippets[0] if request.selection_snippets else None
            boxes = snippet.boxes if snippet else []
            page_number = snippet.page_number if snippet else 0
            sources.append(EvidenceSource(
                source_id=_source_id("selection", selection),
                origin="selection",
                title="Explicit selection",
                page_number=page_number,
                anchor=_anchor(selection),
                excerpt=selection[:2400],
                boxes=boxes,
                authority="explicit",
            ))
        surrounding = _clean(request.surrounding_context)
        if surrounding and surrounding != selection:
            sources.append(EvidenceSource(
                source_id=_source_id("selection-context", surrounding),
                origin="selection",
                title="Surrounding selection context",
                anchor=_anchor(surrounding),
                excerpt=surrounding[:2400],
                authority="explicit",
            ))
        return sources

    @staticmethod
    def _candidate_sources(rows: list[dict[str, Any]], origin: str) -> list[EvidenceSource]:
        output: list[EvidenceSource] = []
        seen: set[str] = set()
        for row in rows:
            excerpt = _clean(str(row.get("text") or row.get("content") or ""))[:2400]
            if not excerpt:
                continue
            title = str(row.get("title") or row.get("source") or "Source")
            url = str(row.get("url") or "")
            document_id = str(row.get("document_id") or "")
            key = hashlib.sha256(f"{title}|{url}|{document_id}|{excerpt}".encode()).hexdigest()
            if key in seen:
                continue
            seen.add(key)
            output.append(EvidenceSource(
                source_id=_source_id(origin, title, url, document_id, excerpt),
                origin="web" if origin == "web" else "project",
                title=title,
                url=url,
                document_id=document_id,
                page_number=int(row.get("page_number") or 0),
                anchor=_anchor(excerpt),
                excerpt=excerpt,
                authority=_authority(url) if origin == "web" else "project",
            ))
        return output

    @staticmethod
    def _claims(sources: list[EvidenceSource], request: VisualizationRequest) -> list[EvidenceClaim]:
        claims: list[EvidenceClaim] = []
        non_builtin = [source for source in sources if source.origin != "builtin"]
        for claim_id, text, keywords in _CLAIMS:
            matching = [
                source.source_id
                for source in non_builtin
                if any(_contains_keyword(source.excerpt.lower(), keyword) for keyword in keywords)
            ]
            claims.append(EvidenceClaim(
                claim_id=claim_id,
                text=text,
                claim_type="source_fact" if matching else "standard_definition",
                support_level="direct" if matching else "canonical",
                source_ids=matching or [CANONICAL_SOURCE.source_id],
            ))
        claims.append(EvidenceClaim(
            claim_id="illustrative-values",
            text="The displayed embeddings and projection matrices are illustrative teaching values, not trained model weights.",
            claim_type="illustrative_choice",
            support_level="illustrative",
            source_ids=[],
        ))
        requested_text = f"{request.prompt} {request.selection_text}".lower()
        unsupported = next((variant for variant in (
            "cross-attention", "cross attention", "sparse attention", "grouped-query attention",
            "grouped query attention", "multi-head attention", "multi head attention",
        ) if variant in requested_text), "")
        if unsupported:
            claims.append(EvidenceClaim(
                claim_id="paper-specific-variant",
                text=f"The available evidence does not establish paper-specific parameters or behavior for {unsupported}.",
                claim_type="missing_fact",
                support_level="missing",
                source_ids=[],
            ))
        return claims

    async def resolve(self, project_id: str, request: VisualizationRequest) -> EvidenceBundle:
        warnings: list[str] = []
        queries = [_clean(request.prompt), *_QUERIES]
        queries = [query for query in dict.fromkeys(queries) if query]

        selection_sources = self._selection_sources(request)
        image_task = asyncio.create_task(self._image_source(request))
        project_task = (
            asyncio.create_task(self._project_search(project_id, queries, request.active_document_ids))
            if request.project_context_enabled else None
        )

        live_research_used = False
        web_rows: list[dict[str, Any]] = []
        if self._web_available:
            search = self._web_search or self._default_web_search
            try:
                research_queries = await self._research_queries(request, queries)
                web_batches = await asyncio.gather(
                    *(search(query) for query in research_queries[:5]),
                    return_exceptions=True,
                )
                for batch in web_batches:
                    if isinstance(batch, list):
                        web_rows.extend(batch)
                live_research_used = bool(web_rows)
                if not web_rows:
                    warnings.append("Live web research returned no usable evidence; canonical attention definitions were used.")
            except Exception:
                warnings.append("Live web research failed; canonical attention definitions were used.")
        else:
            warnings.append("Live web research was unavailable; canonical attention definitions were used.")

        project_rows: list[dict[str, Any]] = []
        if project_task is not None:
            try:
                project_rows = await project_task
            except Exception:
                warnings.append("Project evidence retrieval failed; the lesson continued with other evidence.")

        image_source = await image_task
        if request.selection_image_base64 and image_source is None:
            warnings.append("The selected image could not be interpreted; text and other evidence were still used.")

        sources = selection_sources
        if image_source:
            sources.append(image_source)
        sources.extend(self._candidate_sources(project_rows, "project"))
        sources.extend(self._candidate_sources(web_rows, "web"))
        sources.append(CANONICAL_SOURCE.model_copy(deep=True))
        return EvidenceBundle(
            sources=sources,
            claims=self._claims(sources, request),
            warnings=warnings,
            live_research_used=live_research_used,
        )
