from __future__ import annotations

import os
import re
import time
from collections.abc import Mapping
from typing import Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.services.citation_exploration_store import CachedReferenceSet, CitationExplorationStore
from app.services.paper_metadata import PaperAuthor, PaperMetadata, PaperMetadataService


class VerifiedTopologyEdge(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    source_candidate_id: str
    target_candidate_id: str
    relation: Literal["cites"] = "cites"
    provider: str
    provider_source_id: str
    provider_target_id: str
    verified_at: float = Field(default_factory=time.time)


class TopologyNeighborhood(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    seed: dict[str, Any]
    papers: list[dict[str, Any]] = Field(default_factory=list)
    primary_edges: list[VerifiedTopologyEdge] = Field(default_factory=list)
    reference_sets: dict[str, CachedReferenceSet] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class ResolvedSeed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    openalex_id: str
    title: str
    publication_year: int | None = None
    authors: tuple[str, ...] = ()


class CitationTopologyService:
    """Provider-backed topology discovery; OpenAlex IDs are citation evidence."""

    def __init__(self, metadata_service: PaperMetadataService | None = None) -> None:
        self.metadata = metadata_service or PaperMetadataService()

    @staticmethod
    def _work_id(value: Any) -> str:
        return str(value or "").rstrip("/").rsplit("/", 1)[-1]

    @staticmethod
    def _norm(value: str) -> str:
        return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", value.lower())).strip()

    @staticmethod
    def _params(values: Mapping[str, Any] | None = None) -> dict[str, Any]:
        params = dict(values or {})
        if os.getenv("OPENALEX_API_KEY"):
            params["api_key"] = os.environ["OPENALEX_API_KEY"]
        if os.getenv("OPENALEX_MAILTO"):
            params["mailto"] = os.environ["OPENALEX_MAILTO"]
        return params

    async def _get(self, path: str, params: Mapping[str, Any] | None = None) -> Mapping[str, Any] | None:
        async with httpx.AsyncClient(timeout=12.0) as client:
            response = await client.get(f"https://api.openalex.org/{path.lstrip('/')}", params=self._params(params))
        if response.status_code == 404:
            return None
        if response.status_code >= 400:
            raise RuntimeError(f"OpenAlex HTTP {response.status_code}")
        payload = response.json()
        return payload if isinstance(payload, Mapping) else None

    async def _works(self, params: Mapping[str, Any]) -> list[Mapping[str, Any]]:
        payload = await self._get("works", params)
        return [row for row in (payload or {}).get("results") or [] if isinstance(row, Mapping)]

    async def _work(self, work_id: str) -> Mapping[str, Any] | None:
        return await self._get(f"works/{self._work_id(work_id)}")

    async def _resolve_seed(self, candidate: Mapping[str, Any]) -> Mapping[str, Any] | None:
        # Resolve arXiv/DOI/title aliases first so topology always anchors to an
        # exact OpenAlex work rather than a fuzzy title when a stable ID exists.
        metadata = await self.metadata.resolve(candidate)
        if metadata.identifiers.openalex_id:
            return await self._work(metadata.identifiers.openalex_id)
        if metadata.identifiers.doi:
            rows = await self._works({"filter": f"doi:https://doi.org/{metadata.identifiers.doi}", "per-page": 1})
            if rows:
                return rows[0]
        if metadata.title:
            rows = await self._works({"search": metadata.title, "per-page": 5})
            scored: list[tuple[float, Mapping[str, Any]]] = []
            for row in rows:
                converted = self.metadata.from_openalex_work(row)
                confidence = self.metadata._match_confidence(metadata, converted)
                if confidence is not None:
                    scored.append((confidence, row))
            if scored:
                return max(scored, key=lambda item: item[0])[1]
        return None

    async def resolve_seed(self, *, title: str, author: str | None = None) -> ResolvedSeed:
        rows = await self._works({"search": title, "per-page": 8})
        normalized_title = self._norm(title)
        normalized_author = self._norm(author or "")
        scored: list[tuple[float, Mapping[str, Any]]] = []
        for row in rows:
            row_title = self._norm(str(row.get("display_name") or row.get("title") or ""))
            if not row_title:
                continue
            query_tokens = set(normalized_title.split())
            row_tokens = set(row_title.split())
            title_score = len(query_tokens & row_tokens) / max(1, len(query_tokens | row_tokens))
            if row_title == normalized_title:
                title_score = 1.0
            author_score = 0.0
            if normalized_author:
                row_authors = " ".join(
                    self._norm(str((authorship.get("author") or {}).get("display_name") or ""))
                    for authorship in row.get("authorships") or []
                    if isinstance(authorship, Mapping)
                )
                author_score = 1.0 if normalized_author in row_authors else 0.0
            scored.append((0.9 * title_score + 0.1 * author_score, row))
        if not scored:
            raise LookupError(f"Could not resolve seed paper: {title}")
        confidence, work = max(scored, key=lambda item: item[0])
        if confidence < 0.72:
            raise LookupError(f"Could not resolve seed paper unambiguously: {title}")
        authors = tuple(
            str((authorship.get("author") or {}).get("display_name") or "")
            for authorship in work.get("authorships") or []
            if isinstance(authorship, Mapping) and (authorship.get("author") or {}).get("display_name")
        )
        year_candidates: list[int] = []
        if work.get("publication_year"):
            year_candidates.append(int(work["publication_year"]))
        created_date = str(work.get("created_date") or "")
        if re.match(r"^\d{4}-", created_date):
            year_candidates.append(int(created_date[:4]))
        for location in work.get("locations") or []:
            if not isinstance(location, Mapping):
                continue
            location_text = " ".join(str(location.get(field) or "") for field in ("landing_page_url", "pdf_url", "id"))
            arxiv_match = re.search(r"(?:arxiv[.:/]|/abs/|/pdf/)(\d{2})(?:\d{2})\.\d{4,5}", location_text, re.I)
            if arxiv_match:
                short_year = int(arxiv_match.group(1))
                year_candidates.append(2000 + short_year if short_year < 91 else 1900 + short_year)
        return ResolvedSeed(
            openalex_id=self._work_id(work.get("id")),
            title=str(work.get("display_name") or work.get("title") or title),
            publication_year=min(year_candidates) if year_candidates else None,
            authors=authors,
        )

    async def fetch_citing_works(
        self,
        *,
        seed_openalex_id: str,
        search: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        page: int = 1,
        per_page: int = 50,
    ) -> list[Mapping[str, Any]]:
        filters = [f"cites:{self._work_id(seed_openalex_id)}"]
        if year_from is not None:
            filters.append(f"from_publication_date:{year_from}-01-01")
        if year_to is not None:
            filters.append(f"to_publication_date:{year_to}-12-31")
        params: dict[str, Any] = {
            "filter": ",".join(filters),
            "sort": "cited_by_count:desc",
            "page": max(1, page),
            "per-page": max(1, min(200, per_page)),
        }
        if search:
            params["search"] = search
        return await self._works(params)

    async def fetch_referenced_works(
        self,
        *,
        seed_openalex_id: str,
        limit: int = 200,
    ) -> list[Mapping[str, Any]]:
        seed = await self._work(seed_openalex_id)
        if seed is None:
            return []
        return await self._works_by_ids(list(seed.get("referenced_works") or []), limit=min(200, max(1, limit)))

    def candidate_from_work(self, work: Mapping[str, Any]) -> dict[str, Any]:
        return self._candidate(work)

    async def _works_by_ids(self, ids: list[str], *, limit: int) -> list[Mapping[str, Any]]:
        clean = list(dict.fromkeys(self._work_id(value) for value in ids if value))
        if not clean:
            return []
        rows: list[Mapping[str, Any]] = []
        for start in range(0, len(clean), 50):
            batch = clean[start:start + 50]
            rows.extend(await self._works({"filter": f"openalex_id:{'|'.join(batch)}", "per-page": len(batch)}))
        rows.sort(key=lambda row: int(row.get("cited_by_count") or 0), reverse=True)
        return rows[:limit]

    def _candidate(self, work: Mapping[str, Any]) -> dict[str, Any]:
        metadata = self.metadata._with_destinations(self.metadata.from_openalex_work(work))
        candidate = metadata.candidate_dict()
        candidate["provider_work_id"] = self._work_id(work.get("id"))
        return candidate

    def _reference_set(self, work: Mapping[str, Any]) -> CachedReferenceSet:
        return CitationExplorationStore.new_reference_set(
            provider="OpenAlex",
            work_id=self._work_id(work.get("id")),
            referenced_work_ids=[self._work_id(value) for value in work.get("referenced_works") or [] if value],
        )

    async def paper_neighborhood(
        self,
        candidate: Mapping[str, Any],
        *,
        cited_limit: int = 10,
        citing_limit: int = 10,
        related_limit: int = 4,
    ) -> TopologyNeighborhood:
        seed_work = await self._resolve_seed(candidate)
        if seed_work is None:
            raise LookupError("This paper could not be resolved to a citation authority.")
        provider_seed = self._candidate(seed_work)
        merged_seed = self.metadata._merge(
            self.metadata.from_candidate(candidate),
            self.metadata.from_candidate(provider_seed),
        )
        seed = merged_seed.candidate_dict()
        seed["provider_work_id"] = self._work_id(seed_work.get("id"))
        seed_id = str(seed["candidate_id"])
        seed_work_id = self._work_id(seed_work.get("id"))
        warnings: list[str] = []

        try:
            cited_rows = await self._works_by_ids(list(seed_work.get("referenced_works") or []), limit=cited_limit)
        except Exception as exc:
            cited_rows = []
            warnings.append(f"Referenced-paper lane unavailable: {exc}")
        try:
            citing_rows = await self._works({
                "filter": f"cites:{seed_work_id}",
                "sort": "cited_by_count:desc",
                "per-page": citing_limit,
            })
        except Exception as exc:
            citing_rows = []
            warnings.append(f"Citing-paper lane unavailable: {exc}")
        try:
            related_rows = await self._works_by_ids(list(seed_work.get("related_works") or []), limit=related_limit)
        except Exception as exc:
            related_rows = []
            warnings.append(f"Related-paper lane unavailable: {exc}")

        papers: list[dict[str, Any]] = [seed]
        work_by_candidate: dict[str, Mapping[str, Any]] = {seed_id: seed_work}
        seen = {seed_id}
        edges: list[VerifiedTopologyEdge] = []

        def add_rows(rows: list[Mapping[str, Any]], direction: str) -> None:
            for work in rows:
                paper = self._candidate(work)
                candidate_id = str(paper["candidate_id"])
                if candidate_id not in seen:
                    seen.add(candidate_id)
                    papers.append(paper)
                    work_by_candidate[candidate_id] = work
                if direction == "outgoing":
                    source_id, target_id = seed_id, candidate_id
                    source_work, target_work = seed_work_id, self._work_id(work.get("id"))
                elif direction == "incoming":
                    source_id, target_id = candidate_id, seed_id
                    source_work, target_work = self._work_id(work.get("id")), seed_work_id
                else:
                    continue
                if source_id != target_id:
                    edges.append(VerifiedTopologyEdge(
                        source_candidate_id=source_id,
                        target_candidate_id=target_id,
                        provider="OpenAlex",
                        provider_source_id=source_work,
                        provider_target_id=target_work,
                    ))

        add_rows(cited_rows, "outgoing")
        add_rows(citing_rows[:citing_limit], "incoming")
        add_rows(related_rows, "related")
        reference_sets = {candidate_id: self._reference_set(work) for candidate_id, work in work_by_candidate.items()}
        return TopologyNeighborhood(
            seed=seed,
            papers=papers,
            primary_edges=self._dedupe_edges(edges),
            reference_sets=reference_sets,
            warnings=warnings,
        )

    @staticmethod
    def induced_edges(
        papers: list[Mapping[str, Any]], reference_sets: Mapping[str, CachedReferenceSet]
    ) -> list[VerifiedTopologyEdge]:
        provider_to_candidate = {
            str(paper.get("provider_work_id") or ""): str(paper.get("candidate_id") or "")
            for paper in papers
            if paper.get("provider_work_id") and paper.get("candidate_id")
        }
        visible_provider_ids = set(provider_to_candidate)
        edges: list[VerifiedTopologyEdge] = []
        for source_candidate_id, reference_set in reference_sets.items():
            source_work_id = reference_set.work_id
            for target_work_id in visible_provider_ids.intersection(reference_set.referenced_work_ids):
                target_candidate_id = provider_to_candidate[target_work_id]
                if source_candidate_id == target_candidate_id:
                    continue
                edges.append(VerifiedTopologyEdge(
                    source_candidate_id=source_candidate_id,
                    target_candidate_id=target_candidate_id,
                    provider=reference_set.provider,
                    provider_source_id=source_work_id,
                    provider_target_id=target_work_id,
                ))
        return CitationTopologyService._dedupe_edges(edges)

    @staticmethod
    def _dedupe_edges(edges: list[VerifiedTopologyEdge]) -> list[VerifiedTopologyEdge]:
        unique: dict[tuple[str, str, str], VerifiedTopologyEdge] = {}
        for edge in edges:
            unique[(edge.source_candidate_id, edge.target_candidate_id, edge.provider)] = edge
        return list(unique.values())

    async def author_neighborhood(self, paper: Mapping[str, Any], author_index: int) -> tuple[str, list[dict[str, Any]], dict[str, CachedReferenceSet]]:
        metadata = self.metadata.from_candidate(paper)
        if author_index < 0 or author_index >= len(metadata.author_details):
            raise LookupError("Author is not available on this paper.")
        author = metadata.author_details[author_index]
        author_id = self._work_id(author.openalex_id)
        if not author_id:
            author_id = await self._resolve_author_id(author, metadata)
        if not author_id:
            raise LookupError("This author could not be resolved unambiguously.")
        rows = await self._works({
            "filter": f"authorships.author.id:{author_id}",
            "sort": "cited_by_count:desc",
            "per-page": 25,
        })
        unique_rows: list[tuple[dict[str, Any], Mapping[str, Any]]] = []
        seen: set[str] = set()
        for row in rows:
            paper = self._candidate(row)
            candidate_id = str(paper.get("candidate_id") or "")
            if not candidate_id or candidate_id in seen:
                continue
            seen.add(candidate_id)
            unique_rows.append((paper, row))
            if len(unique_rows) == 10:
                break
        papers = [paper for paper, _ in unique_rows]
        reference_sets = {
            str(paper["candidate_id"]): self._reference_set(row)
            for paper, row in unique_rows
        }
        return f"author:openalex:{author_id}:top10", papers, reference_sets

    async def _resolve_author_id(self, author: PaperAuthor, source: PaperMetadata) -> str:
        payload = await self._get("authors", {"search": author.name, "per-page": 10})
        exact = [
            row for row in (payload or {}).get("results") or []
            if isinstance(row, Mapping) and self._norm(str(row.get("display_name") or "")) == self._norm(author.name)
        ]
        if len(exact) == 1:
            return self._work_id(exact[0].get("id"))
        # A source-paper membership check safely disambiguates same-name authors.
        source_work = await self._resolve_seed(source.candidate_dict())
        source_author_ids = {
            self._work_id((authorship.get("author") or {}).get("id"))
            for authorship in (source_work or {}).get("authorships") or []
            if isinstance(authorship, Mapping)
        }
        matches = [self._work_id(row.get("id")) for row in exact if self._work_id(row.get("id")) in source_author_ids]
        return matches[0] if len(matches) == 1 else ""
