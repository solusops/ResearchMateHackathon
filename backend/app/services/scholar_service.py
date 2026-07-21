"""Scholarly paper lookup via the OpenAlex REST API.

Used by the Infinite Wiki to append "Further Reading" -> the top most-cited papers
for a concept. Best-effort: any error or missing key yields an empty list so the
wiki card still renders.
"""
from __future__ import annotations

import asyncio
import os
import re
from typing import Any, Awaitable, Callable, Dict, List, Literal, Mapping

from pydantic import BaseModel, ConfigDict, Field

from app.services.paper_metadata import PaperMetadataService
from app.services.paper_acquisition import sanitize_acquisition_candidate

_OPENALEX_URL = "https://api.openalex.org/works"
_OPENALEX_BASE = "https://api.openalex.org"
OpenAlexRequest = Callable[[str, Mapping[str, Any]], Awaitable[Mapping[str, Any]]]


class AuthorCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    openalex_id: str
    name: str
    works_count: int = 0
    cited_by_count: int = 0


class AuthorResolution(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["resolved", "ambiguous", "not_found"]
    candidates: list[AuthorCandidate] = Field(default_factory=list)


async def _request_openalex_json(path: str, params: Mapping[str, Any]) -> Mapping[str, Any]:
    import httpx

    request_params = dict(params)
    if os.getenv("OPENALEX_API_KEY"):
        request_params["api_key"] = os.environ["OPENALEX_API_KEY"]
    if os.getenv("OPENALEX_MAILTO"):
        request_params["mailto"] = os.environ["OPENALEX_MAILTO"]
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.get(f"{_OPENALEX_BASE}/{path.lstrip('/')}", params=request_params)
    if response.status_code >= 400:
        raise RuntimeError(f"OpenAlex HTTP {response.status_code}")
    payload = response.json()
    return payload if isinstance(payload, Mapping) else {}


def _openalex_entity_id(value: Any) -> str:
    return str(value or "").rstrip("/").rsplit("/", 1)[-1]


def _normalized_name(value: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", value.casefold())).strip()


async def resolve_author(
    name: str,
    *,
    request_json: OpenAlexRequest = _request_openalex_json,
) -> AuthorResolution:
    """Resolve a person name without silently choosing between exact namesakes."""
    if not name.strip():
        return AuthorResolution(status="not_found")
    try:
        payload = await request_json("authors", {"search": name, "per-page": 10})
    except Exception:
        return AuthorResolution(status="not_found")
    expected = _normalized_name(name)
    exact: list[AuthorCandidate] = []
    for row in payload.get("results") or []:
        if not isinstance(row, Mapping):
            continue
        display_name = str(row.get("display_name") or "")
        author_id = _openalex_entity_id(row.get("id"))
        if author_id and _normalized_name(display_name) == expected:
            exact.append(AuthorCandidate(
                openalex_id=author_id,
                name=display_name,
                works_count=max(0, int(row.get("works_count") or 0)),
                cited_by_count=max(0, int(row.get("cited_by_count") or 0)),
            ))
    exact.sort(key=lambda item: (-item.cited_by_count, -item.works_count, item.openalex_id))
    if not exact:
        return AuthorResolution(status="not_found")
    return AuthorResolution(status="resolved" if len(exact) == 1 else "ambiguous", candidates=exact)


async def fetch_author_works(
    author_id: str,
    n: int = 5,
    year_start: int | None = None,
    year_end: int | None = None,
    ranking: Literal["citation_count", "publication_date", "relevance", "combined"] = "citation_count",
    *,
    request_json: OpenAlexRequest = _request_openalex_json,
) -> List[Dict[str, Any]]:
    """Fetch works structurally filtered to one resolved OpenAlex author."""
    clean_id = _openalex_entity_id(author_id)
    if not clean_id:
        return []
    filters = [f"authorships.author.id:{clean_id}"]
    if year_start is not None:
        filters.append(f"from_publication_date:{year_start}-01-01")
    if year_end is not None:
        filters.append(f"to_publication_date:{year_end}-12-31")
    sort = "publication_date:desc" if ranking == "publication_date" else "cited_by_count:desc"
    try:
        payload = await request_json("works", {
            "filter": ",".join(filters),
            "sort": sort,
            "per-page": max(1, min(50, n)),
        })
    except Exception:
        return []
    return _works_to_papers(payload.get("results") or [], n)


async def fetch_ranked_papers(
    n: int = 5,
    year_start: int | None = None,
    year_end: int | None = None,
    ranking: Literal["citation_count", "publication_date"] = "citation_count",
    *,
    request_json: OpenAlexRequest = _request_openalex_json,
) -> List[Dict[str, Any]]:
    """Rank the provider work corpus without inventing a lexical topic query."""
    filters: list[str] = []
    if year_start is not None:
        filters.append(f"from_publication_date:{year_start}-01-01")
    if year_end is not None:
        filters.append(f"to_publication_date:{year_end}-12-31")
    params: dict[str, Any] = {
        "sort": "publication_date:desc" if ranking == "publication_date" else "cited_by_count:desc",
        "per-page": max(1, min(50, n)),
    }
    if filters:
        params["filter"] = ",".join(filters)
    try:
        payload = await request_json("works", params)
    except Exception:
        return []
    return _works_to_papers(payload.get("results") or [], n)


def _works_to_papers(rows: Any, n: int) -> List[Dict[str, Any]]:
    papers: List[Dict[str, Any]] = []
    for work in rows:
        if not isinstance(work, Mapping):
            continue
        metadata = PaperMetadataService.from_openalex_work(work)
        candidate = sanitize_acquisition_candidate(metadata.candidate_dict())
        papers.append({
            **candidate,
            "title": metadata.title or "Untitled",
            "authors": metadata.authors or _authors(dict(work)),
            "year": metadata.year,
            "venue": metadata.venue,
            "abstract": metadata.abstract,
            "cited_by": metadata.cited_by,
            "url": metadata.canonical_url or _best_url(dict(work)),
            "doi": metadata.identifiers.doi,
            "arxiv_id": metadata.identifiers.arxiv_id,
            "openalex_id": metadata.identifiers.openalex_id,
            "provider": metadata.provider,
            "source": "OpenAlex",
        })
    return papers[:n]


def _title_match_confidence(query: str, title: str) -> float:
    query_tokens = set(re.findall(r"[a-z0-9]+", query.casefold()))
    title_tokens = set(re.findall(r"[a-z0-9]+", title.casefold()))
    if not query_tokens or not title_tokens:
        return 0.0
    return len(query_tokens & title_tokens) / max(1, len(query_tokens))


def _best_url(work: Dict[str, Any]) -> str:
    doi = work.get("doi")
    if doi:
        return doi  # already a full https://doi.org/... URL
    loc = work.get("primary_location") or {}
    if loc.get("landing_page_url"):
        return loc["landing_page_url"]
    return work.get("id", "")  # OpenAlex entity URL as last resort


def _authors(work: Dict[str, Any], limit: int = 3) -> str:
    names = [
        (a.get("author") or {}).get("display_name")
        for a in (work.get("authorships") or [])
    ]
    names = [n for n in names if n][:limit]
    if not names:
        return ""
    suffix = " et al." if len((work.get("authorships") or [])) > limit else ""
    return ", ".join(names) + suffix


async def fetch_top_papers(
    query: str,
    n: int = 3,
    year_start: int | None = None,
    year_end: int | None = None,
) -> List[Dict[str, Any]]:
    """Return up to `n` most-cited papers for `query`, newest-first on ties."""
    if not query.strip():
        return []
    import httpx

    params: Dict[str, Any] = {
        "search": query,
        # Default relevance ranking -> sorting purely by citations returns famous but
        # off-topic papers. Fetch a few extra and keep the most-cited among the relevant.
        "per_page": max(n * 3, 10),
    }
    filters: list[str] = []
    if year_start is not None:
        filters.append(f"from_publication_date:{year_start}-01-01")
    if year_end is not None:
        filters.append(f"to_publication_date:{year_end}-12-31")
    if filters:
        params["filter"] = ",".join(filters)
    # OpenAlex "polite pool" / premium key conventions.
    api_key = os.getenv("OPENALEX_API_KEY", "")
    if api_key:
        params["api_key"] = api_key
    mailto = os.getenv("OPENALEX_MAILTO", "")
    if mailto:
        params["mailto"] = mailto

    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(_OPENALEX_URL, params=params, timeout=6.0)
            if resp.status_code != 200:
                return []
            results = resp.json().get("results", [])
    except Exception as e:  # network/parse errors are non-fatal
        print("OpenAlex lookup error:", e)
        return []

    # Keep the most-cited among the top relevance matches (relevant AND notable).
    top_relevant = results[: max(n * 3, 10)]
    top_relevant.sort(key=lambda w: w.get("cited_by_count", 0), reverse=True)

    papers: List[Dict[str, Any]] = []
    for w in top_relevant[:n]:
        metadata = PaperMetadataService.from_openalex_work(w)
        candidate = sanitize_acquisition_candidate(metadata.candidate_dict())
        title = metadata.title or "Untitled"
        if len(title) > 150:
            title = title[:147] + "..."
        papers.append({
            **candidate,
            "title": title,
            "authors": metadata.authors or _authors(w),
            "year": metadata.year,
            "venue": metadata.venue,
            "abstract": metadata.abstract,
            "cited_by": metadata.cited_by,
            "url": metadata.canonical_url or _best_url(w),
            "doi": metadata.identifiers.doi,
            "arxiv_id": metadata.identifiers.arxiv_id,
            "openalex_id": metadata.identifiers.openalex_id,
            "provider": metadata.provider,
            "source": "OpenAlex",
        })
    return papers


async def fetch_anchor_neighborhood(
    anchor_query: str,
    n: int = 12,
    *,
    explicit_seed: bool = False,
) -> List[Dict[str, Any]]:
    """Resolve a paper/domain anchor and retrieve its measurable citation neighborhood.

    Explicit paper names use OpenAlex's best relevance match. Domain anchors choose the
    most-cited work among the first relevant results, giving topic-only requests a real
    influential seed rather than treating a domain string as a paper.
    """
    if not anchor_query.strip():
        return []
    import httpx

    common: Dict[str, Any] = {}
    if os.getenv("OPENALEX_API_KEY"):
        common["api_key"] = os.environ["OPENALEX_API_KEY"]
    if os.getenv("OPENALEX_MAILTO"):
        common["mailto"] = os.environ["OPENALEX_MAILTO"]
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            seed_response = await client.get(
                _OPENALEX_URL,
                params={**common, "search": anchor_query, "per_page": 8},
            )
            if seed_response.status_code != 200:
                return []
            seeds = seed_response.json().get("results") or []
            if not seeds:
                return []
            if explicit_seed:
                seed = max(seeds, key=lambda work: _title_match_confidence(anchor_query, str(work.get("display_name") or "")))
                if _title_match_confidence(anchor_query, str(seed.get("display_name") or "")) < 0.70:
                    return []
            else:
                seed = max(seeds, key=lambda work: int(work.get("cited_by_count") or 0))
            seed_id = str(seed.get("id") or "").rstrip("/").rsplit("/", 1)[-1]
            related_ids = [
                str(value).rstrip("/").rsplit("/", 1)[-1]
                for value in (seed.get("related_works") or [])[: max(n * 2, 20)]
                if value
            ]
            referenced_ids = [
                str(value).rstrip("/").rsplit("/", 1)[-1]
                for value in (seed.get("referenced_works") or [])[: max(n * 2, 20)]
                if value
            ]
            id_scores = {value: 0.70 for value in related_ids}
            id_scores.update({value: 0.85 for value in referenced_ids})
            requests = []
            request_kinds: list[str] = []
            if seed_id:
                requests.append(client.get(
                    _OPENALEX_URL,
                    params={**common, "filter": f"cites:{seed_id}", "per_page": max(n, 10)},
                ))
                request_kinds.append("citing")
            neighborhood_ids = list(id_scores)
            if neighborhood_ids:
                requests.append(client.get(
                    _OPENALEX_URL,
                    params={**common, "filter": f"openalex_id:{'|'.join(neighborhood_ids)}", "per_page": min(200, len(neighborhood_ids))},
                ))
                request_kinds.append("neighbor")
            responses = await asyncio.gather(*requests, return_exceptions=True) if requests else []
    except Exception as exc:
        print("OpenAlex related-paper lookup error:", exc)
        return []

    works: dict[str, tuple[Dict[str, Any], float, str]] = {}
    for kind, response in zip(request_kinds, responses):
        if isinstance(response, Exception) or response.status_code != 200:
            continue
        for work in response.json().get("results") or []:
            full_id = str(work.get("id") or "")
            short_id = full_id.rstrip("/").rsplit("/", 1)[-1]
            if not full_id or full_id == seed.get("id"):
                continue
            relation_score = 1.0 if kind == "citing" else id_scores.get(short_id, 0.70)
            relation = "cites anchor" if kind == "citing" else ("referenced by anchor" if relation_score >= 0.85 else "OpenAlex related work")
            existing = works.get(full_id)
            if existing is None or relation_score > existing[1]:
                works[full_id] = (work, relation_score, relation)
    ranked = sorted(
        works.values(),
        key=lambda row: (row[1], int(row[0].get("cited_by_count") or 0)),
        reverse=True,
    )
    papers: List[Dict[str, Any]] = []
    anchor_title = str(seed.get("display_name") or anchor_query)
    if not explicit_seed:
        anchor_metadata = PaperMetadataService.from_openalex_work(seed)
        anchor_candidate = sanitize_acquisition_candidate(anchor_metadata.candidate_dict())
        papers.append({
            **anchor_candidate,
            "title": anchor_metadata.title or anchor_title,
            "authors": anchor_metadata.authors or _authors(seed),
            "year": anchor_metadata.year,
            "venue": anchor_metadata.venue,
            "abstract": anchor_metadata.abstract,
            "cited_by": anchor_metadata.cited_by,
            "url": anchor_metadata.canonical_url or _best_url(seed),
            "doi": anchor_metadata.identifiers.doi,
            "arxiv_id": anchor_metadata.identifiers.arxiv_id,
            "openalex_id": anchor_metadata.identifiers.openalex_id,
            "provider": anchor_metadata.provider,
            "source": "OpenAlex",
            "seed_relation": f"Influential domain anchor for {anchor_query}",
            "seed_relative_score": 1.0,
            "anchor_hits": [anchor_title],
        })
    for work, relation_score, relation in ranked[:n]:
        metadata = PaperMetadataService.from_openalex_work(work)
        candidate = sanitize_acquisition_candidate(metadata.candidate_dict())
        papers.append({
            **candidate,
            "title": metadata.title or "Untitled",
            "authors": metadata.authors or _authors(work),
            "year": metadata.year,
            "venue": metadata.venue,
            "abstract": metadata.abstract,
            "cited_by": metadata.cited_by,
            "url": metadata.canonical_url or _best_url(work),
            "doi": metadata.identifiers.doi,
            "arxiv_id": metadata.identifiers.arxiv_id,
            "openalex_id": metadata.identifiers.openalex_id,
            "provider": metadata.provider,
            "source": "OpenAlex",
            "seed_relation": f"{relation} — {anchor_title}",
            "seed_relative_score": relation_score,
            "anchor_hits": [anchor_title],
        })
    return papers[:n]


async def fetch_related_papers(seed_title: str, n: int = 12) -> List[Dict[str, Any]]:
    """Compatibility alias for callers that already have an explicit paper title."""
    return await fetch_anchor_neighborhood(seed_title, n=n, explicit_seed=True)


async def resolve_paper_by_title(title: str, *, min_confidence: float = 0.70) -> Dict[str, Any] | None:
    """Resolve a single, explicitly named paper title to its best OpenAlex match.

    Used when the student names exactly one paper ("I want the paper X") rather than asking
    for a set of recommendations -> returns at most one confidently-matched paper, never a
    padded list of unrelated candidates. Returns None if no result clears `min_confidence`,
    so the caller can fall back to a normal search instead of surfacing a wrong paper.
    """
    if not title.strip():
        return None
    import httpx

    common: Dict[str, Any] = {}
    if os.getenv("OPENALEX_API_KEY"):
        common["api_key"] = os.environ["OPENALEX_API_KEY"]
    if os.getenv("OPENALEX_MAILTO"):
        common["mailto"] = os.environ["OPENALEX_MAILTO"]
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(_OPENALEX_URL, params={**common, "search": title, "per_page": 8})
            if resp.status_code != 200:
                return None
            results = resp.json().get("results") or []
    except Exception as exc:  # network/parse errors are non-fatal
        print("OpenAlex title resolution error:", exc)
        return None
    if not results:
        return None
    best = max(results, key=lambda work: _title_match_confidence(title, str(work.get("display_name") or "")))
    if _title_match_confidence(title, str(best.get("display_name") or "")) < min_confidence:
        return None

    metadata = PaperMetadataService.from_openalex_work(best)
    candidate = sanitize_acquisition_candidate(metadata.candidate_dict())
    matched_title = metadata.title or "Untitled"
    if len(matched_title) > 150:
        matched_title = matched_title[:147] + "..."
    return {
        **candidate,
        "title": matched_title,
        "authors": metadata.authors or _authors(best),
        "year": metadata.year,
        "venue": metadata.venue,
        "abstract": metadata.abstract,
        "cited_by": metadata.cited_by,
        "url": metadata.canonical_url or _best_url(best),
        "doi": metadata.identifiers.doi,
        "arxiv_id": metadata.identifiers.arxiv_id,
        "openalex_id": metadata.identifiers.openalex_id,
        "provider": metadata.provider,
        "source": "OpenAlex",
        "seed_relation": f"Directly requested paper: {matched_title}",
        "seed_relative_score": 1.0,
        "anchor_hits": [matched_title],
    }
