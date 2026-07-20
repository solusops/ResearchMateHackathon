"""Bounded candidate discovery where citation relations are provider evidence."""
from __future__ import annotations

import asyncio
import time
from collections.abc import Mapping, Sequence
from typing import Literal

from pydantic import BaseModel, Field

from app.services.citation_topology import CitationTopologyService, ResolvedSeed


CitationConstraint = Literal["cites_seed", "cited_by_seed"]
SelectionMode = Literal["top_overall", "one_per_year"]
YearMode = Literal["none", "fixed_range", "within_publication_year"]


class VerifiedDiscoveryResult(BaseModel):
    candidates: list[dict] = Field(default_factory=list)
    seed: ResolvedSeed
    exhausted: bool = False
    provider_requests: int = 0


class VerifiedPaperDiscoveryService:
    def __init__(self, topology: CitationTopologyService | None = None) -> None:
        self.topology = topology or CitationTopologyService()

    async def discover(
        self,
        *,
        seed_title: str,
        topics: Sequence[str],
        citation_constraint: CitationConstraint,
        year_mode: YearMode,
        year_start: int | None,
        year_end: int | None,
        selection_mode: SelectionMode,
        target: int,
    ) -> VerifiedDiscoveryResult:
        seed = await self.topology.resolve_seed(title=seed_title)
        provider_requests = 1
        search = " ".join(value.strip() for value in topics[:2] if value.strip()) or None
        works: list[Mapping] = []

        if citation_constraint == "cited_by_seed":
            works = await self.topology.fetch_referenced_works(
                seed_openalex_id=seed.openalex_id,
                limit=max(50, target * 8),
            )
            provider_requests += 2  # seed record plus batched referenced-work lookup
            exhausted = True
        else:
            works, requests, exhausted = await self._citing_works(
                seed=seed,
                search=search,
                year_mode=year_mode,
                year_start=year_start,
                year_end=year_end,
                selection_mode=selection_mode,
                target=target,
            )
            provider_requests += requests

        candidates: list[dict] = []
        seen: set[str] = set()
        for work in works:
            year = int(work.get("publication_year") or 0)
            if year_start is not None and (not year or year < year_start):
                continue
            if year_end is not None and (not year or year > year_end):
                continue
            candidate = self.topology.candidate_from_work(work)
            key = str(candidate.get("openalex_id") or candidate.get("candidate_id") or "")
            if not key or key in seen:
                continue
            seen.add(key)
            candidate.update({
                "citation_verified": True,
                "verified_citation_direction": citation_constraint,
                "verified_seed_openalex_id": seed.openalex_id,
                "seed_relation": (
                    f"Cites {seed.title} (verified by OpenAlex)"
                    if citation_constraint == "cites_seed"
                    else f"Referenced by {seed.title} (verified by OpenAlex)"
                ),
                "seed_relative_score": 1.0,
                "anchor_hits": [seed.title],
            })
            candidates.append(candidate)
        return VerifiedDiscoveryResult(
            candidates=candidates,
            seed=seed,
            exhausted=exhausted,
            provider_requests=provider_requests,
        )

    async def _citing_works(
        self,
        *,
        seed: ResolvedSeed,
        search: str | None,
        year_mode: YearMode,
        year_start: int | None,
        year_end: int | None,
        selection_mode: SelectionMode,
        target: int,
    ) -> tuple[list[Mapping], int, bool]:
        if year_mode != "within_publication_year" and year_start is None and year_end is None:
            rows = await self.topology.fetch_citing_works(
                seed_openalex_id=seed.openalex_id,
                search=search,
                per_page=max(30, target * 8),
            )
            return rows, 1, len(rows) < max(30, target * 8)

        current_year = time.gmtime().tm_year
        start = max(1900, year_start or seed.publication_year or current_year - 10)
        end = min(current_year, year_end or current_year)
        years = list(range(start, end + 1))[-25:]
        years.reverse()
        semaphore = asyncio.Semaphore(3)
        requests = 0
        rows: list[Mapping] = []
        distinct_years: set[int] = set()

        async def fetch_year(year: int) -> tuple[int, list[Mapping]]:
            async with semaphore:
                result = await self.topology.fetch_citing_works(
                    seed_openalex_id=seed.openalex_id,
                    search=search,
                    year_from=year,
                    year_to=year,
                    per_page=max(15, target * 4),
                )
                return year, result

        for offset in range(0, len(years), 3):
            batch = years[offset:offset + 3]
            results = await asyncio.gather(*(fetch_year(year) for year in batch))
            requests += len(batch)
            for year, year_rows in results:
                if year_rows:
                    distinct_years.add(year)
                    rows.extend(year_rows)
            if selection_mode == "one_per_year" and len(distinct_years) >= target:
                return rows, requests, False
        return rows, requests, True
