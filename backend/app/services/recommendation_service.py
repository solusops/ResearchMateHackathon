from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import tempfile
import threading
import time
import uuid
from typing import Any, Literal, Mapping

from pydantic import BaseModel, Field

from app.agents.cerebras_client import CerebrasClient
from app.services.agent_control import AgentControlService
from app.services.citation_graph import CitationGraph, CitationGraphNode
from app.services.literature_contract import LiteratureRequest, build_deterministic_contract
from app.services.recommendation_clarification import (
    ClarificationChoice,
    RecommendationClarification,
    RecommendationClarificationStore,
    RecommendationCoverage,
    RecommendationOutcome,
    RecommendationResult,
)
from app.services.scholar_service import (
    fetch_anchor_neighborhood,
    fetch_author_works,
    fetch_ranked_papers,
    fetch_top_papers,
    resolve_author,
    resolve_paper_by_title,
)
from app.services.student_memory import StudentMemoryService
from app.services.verified_paper_discovery import VerifiedPaperDiscoveryService

_DEFAULT_ROOT = os.path.expanduser("~/.studybuddy/recommendations")
_QUERY_CACHE_VERSION = 2
_STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "between", "by", "for", "from",
    "in", "is", "it", "of", "on", "or", "paper", "papers", "research", "that", "the",
    "this", "to", "using", "with", "work",
}

DiscoveryIntent = Literal["foundational", "recent", "bridge", "similar", "general"]
CitationConstraint = Literal["none", "cites_seed", "cited_by_seed"]
YearMode = Literal["none", "fixed_range", "within_publication_year"]
SelectionMode = Literal["top_overall", "one_per_year"]
DiscoveryMode = Literal[
    "general", "foundational", "recent", "adjacent", "intersection",
    "literature_survey", "relevant_by_year", "hot_by_year", "hot_domain",
]


class _DiscoveryPlan(BaseModel):
    intent: DiscoveryIntent = Field(description="The student's paper-discovery goal.")
    modes: list[DiscoveryMode] = Field(default_factory=lambda: ["general"])
    topics: list[str] = Field(default_factory=list, description="One to three technical domains or methods.")
    seed_titles: list[str] = Field(default_factory=list, description="Explicitly named seed paper titles only.")
    search_queries: list[str] = Field(default_factory=list, description="Two to four compact scholarly searches.")
    year_start: int | None = None
    year_end: int | None = None
    per_year: int = Field(default=2, ge=1, le=5)
    result_limit: int = Field(default=5, ge=1, le=50)
    citation_constraint: CitationConstraint = "none"
    year_mode: YearMode = "none"
    selection_mode: SelectionMode = "top_overall"
    clarification_attempted: bool = False
    assumptions: list[str] = Field(default_factory=list)
    single_paper_lookup: bool = Field(
        default=False,
        description="Student named exactly one paper and wants that paper, not a discovery list.",
    )


class RecommendationService:
    """Shared natural-language discovery pipeline for Chat and Pair Buddy.

    Candidate generation is deliberately provider-agnostic at this boundary. Multiple
    scholarly searches are pooled and de-duplicated, then ranked using relevance to
    the requested seed/domain and popularity as the primary tier, recency second.
    """

    _query_cache_lock = threading.Lock()
    _SINGLE_PAPER_RE = re.compile(
        r"\b(?:i\s+want|i\s+need|i'?d\s+like|get\s+me|find\s+me|find|give\s+me|show\s+me|"
        r"look\s+up|download|fetch|pull\s+up|grab)\s+(?:the\s+)?paper\s+"
        r"(?:called\s+|titled\s+|named\s+|on\s+)?[\"“]?(.+?)[\"”]?"
        r"(?:\s*[.?!]|\s*,\s*(?:also|and)\b|$)",
        re.I,
    )
    _THIS_PAPER_RE = re.compile(
        r"\b(?:i\s+want|i\s+need|i'?d\s+like|need|want|get\s+me|find\s+me|give\s+me|show\s+me|"
        r"look\s+up|download|fetch|pull\s+up|grab|add|save|keep)\s+(?:the\s+)?(?:this|that)\s+"
        r"(?:paper|one|article|work)\b",
        re.I,
    )

    def __init__(
        self,
        fetcher=fetch_top_papers,
        anchor_fetcher=fetch_anchor_neighborhood,
        title_resolver=resolve_paper_by_title,
        memory: StudentMemoryService | None = None,
        agent_control: AgentControlService | None = None,
        client: CerebrasClient | None = None,
        root: str | None = None,
        clarification_store: RecommendationClarificationStore | None = None,
        verified_discovery: VerifiedPaperDiscoveryService | None = None,
        author_resolver=resolve_author,
        author_fetcher=fetch_author_works,
        ranked_fetcher=fetch_ranked_papers,
    ) -> None:
        self.fetcher = fetcher
        self.anchor_fetcher = anchor_fetcher
        self.title_resolver = title_resolver
        self.memory = memory or StudentMemoryService()
        self.agent_control = agent_control or AgentControlService()
        self.client = client
        self.root = root or _DEFAULT_ROOT
        self.clarification_store = clarification_store or RecommendationClarificationStore()
        self.verified_discovery = verified_discovery or VerifiedPaperDiscoveryService()
        self.author_resolver = author_resolver
        self.author_fetcher = author_fetcher
        self.ranked_fetcher = ranked_fetcher
        os.makedirs(self.root, exist_ok=True)

    def _path(self, project_id: str) -> str:
        safe = project_id.replace("/", "_").replace("\\", "_").replace("..", "_")
        return os.path.join(self.root, f"{safe}.json")

    def _query_path(self, project_id: str) -> str:
        safe = project_id.replace("/", "_").replace("\\", "_").replace("..", "_")
        return os.path.join(self.root, f"{safe}.queries.json")

    @staticmethod
    def _query_cache_key(
        query: str,
        citation_graph: CitationGraph,
        graph_labels: list[str],
        use_project_context: bool,
        n: int,
        contract: Mapping[str, Any] | None = None,
        selection_text: str | None = None,
    ) -> str:
        graph_identity = [
            (node.id, node.title or node.label, node.cited_by)
            for node in citation_graph.nodes
        ] if use_project_context else []
        payload = {
            "query": " ".join(query.casefold().split()),
            "project_context": use_project_context,
            "n": n,
            "file_fingerprint": citation_graph.file_fingerprint if use_project_context else "",
            "graph_updated_at": citation_graph.updated_at if use_project_context else 0,
            "graph_identity": graph_identity,
            "graph_labels": graph_labels if use_project_context else [],
            "contract": dict(contract or {}),
            "selection_text": " ".join((selection_text or "").casefold().split()),
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()

    def _cached_query(self, project_id: str, cache_key: str) -> list[dict[str, Any]] | None:
        try:
            with open(self._query_path(project_id), encoding="utf-8") as file:
                payload = json.load(file)
            if int(payload.get("cache_version") or 0) != _QUERY_CACHE_VERSION:
                return None
            record = (payload.get("records") or {}).get(cache_key)
            if not isinstance(record, dict) or float(record.get("expires_at") or 0) <= time.time():
                return None
            papers = record.get("papers")
            return [dict(paper) for paper in papers if isinstance(paper, dict)] if isinstance(papers, list) else None
        except (FileNotFoundError, OSError, ValueError, TypeError, json.JSONDecodeError):
            return None

    def _cache_query(self, project_id: str, cache_key: str, papers: list[dict[str, Any]]) -> None:
        if not papers:
            return
        try:
            ttl = max(60, int(os.getenv("RECOMMENDATION_QUERY_CACHE_TTL", "1800")))
        except ValueError:
            ttl = 1800
        path = self._query_path(project_id)
        with self._query_cache_lock:
            try:
                with open(path, encoding="utf-8") as file:
                    payload = json.load(file)
            except (FileNotFoundError, OSError, ValueError, TypeError, json.JSONDecodeError):
                payload = {}
            records = payload.get("records") if isinstance(payload.get("records"), dict) else {}
            now = time.time()
            fresh_records: dict[str, dict[str, Any]] = {}
            for key, value in records.items():
                if not isinstance(value, dict):
                    continue
                try:
                    if float(value.get("expires_at") or 0) > now:
                        fresh_records[str(key)] = value
                except (TypeError, ValueError):
                    continue
            records = fresh_records
            records[cache_key] = {
                "created_at": now,
                "expires_at": now + ttl,
                "papers": papers,
            }
            if len(records) > 64:
                records = dict(sorted(
                    records.items(),
                    key=lambda item: float(item[1].get("created_at") or 0),
                    reverse=True,
                )[:64])
            output = {"cache_version": _QUERY_CACHE_VERSION, "records": records}
            descriptor, temporary = tempfile.mkstemp(
                prefix=f".{os.path.basename(path)}.", suffix=".tmp", dir=self.root, text=True
            )
            try:
                with os.fdopen(descriptor, "w", encoding="utf-8") as file:
                    json.dump(output, file, indent=2)
                    file.flush()
                    os.fsync(file.fileno())
                os.replace(temporary, path)
            finally:
                if os.path.exists(temporary):
                    os.remove(temporary)

    def _save_recommendations(self, project_id: str, papers: list[dict[str, Any]]) -> None:
        existing = self.list_cached(project_id)
        by_id = {p.get("recommendation_id"): p for p in existing if p.get("recommendation_id")}
        for paper in papers:
            by_id[paper["recommendation_id"]] = paper
        with open(self._path(project_id), "w", encoding="utf-8") as file:
            json.dump(list(by_id.values()), file, indent=2)

    def list_cached(self, project_id: str) -> list[dict[str, Any]]:
        path = self._path(project_id)
        if not os.path.exists(path):
            return []
        try:
            with open(path, encoding="utf-8") as file:
                return list(json.load(file))
        except Exception:
            return []

    def get_cached(self, project_id: str, recommendation_id: str) -> dict[str, Any] | None:
        return next((p for p in self.list_cached(project_id) if p.get("recommendation_id") == recommendation_id), None)

    async def recommend_or_clarify(
        self,
        *,
        project_id: str,
        query: str,
        citation_graph: CitationGraph,
        graph_labels: list[str],
        use_project_context: bool = True,
        selection_text: str | None = None,
    ) -> RecommendationOutcome:
        """Plan and execute one bounded literature operation."""
        graph_terms = self._citation_terms(citation_graph) if use_project_context else []
        literature = self._literature_plan(query, selection_text=selection_text)
        literature_cache_key = self._query_cache_key(
            query, citation_graph, graph_labels, use_project_context, literature.result_limit,
            contract=literature.model_dump(mode="json"), selection_text=selection_text,
        )
        if literature.operation in {"author_works", "ranked_papers"}:
            cached = self._cached_query(project_id, literature_cache_key)
            if cached is not None:
                return self._completed_literature_outcome(cached, literature)
        if literature.operation == "author_works" and literature.author_names:
            resolution = await self.author_resolver(literature.author_names[0])
            if resolution.status == "ambiguous" and not literature.clarification_attempted:
                choices = [
                    ClarificationChoice(
                        id=f"author_{index + 1}",
                        label=(f"{candidate.name} — {candidate.works_count} works, "
                               f"{candidate.cited_by_count:,} citations"),
                        resolved_values={"author_id": candidate.openalex_id},
                    )
                    for index, candidate in enumerate(resolution.candidates[:3])
                ]
                pending = self.clarification_store.create(
                    project_id=project_id,
                    query=query,
                    project_context_enabled=use_project_context,
                    plan=literature.model_dump(mode="json"),
                    question_key="author_identity",
                    choices=choices,
                )
                return RecommendationClarification(
                    clarification_token=pending.token,
                    question=f"Which {literature.author_names[0]} did you mean?",
                    choices=choices,
                    expires_at=self.clarification_store.expires_at_datetime(pending),
                )
            if resolution.status == "resolved" and resolution.candidates:
                return await self._execute_author_request(
                    project_id, literature, resolution.candidates[0].openalex_id, cache_key=literature_cache_key
                )
            return self._completed_literature_outcome(
                [], literature,
                message=f'I could not resolve an OpenAlex author identity for "{literature.author_names[0]}".',
            )
        if literature.operation == "ranked_papers" and not literature.topics and not literature.paper_anchors:
            return await self._execute_ranked_request(project_id, literature, cache_key=literature_cache_key)
        preflight = self._heuristic_plan(query, graph_terms, graph_labels)
        preflight = self._apply_deterministic_contract(preflight, query, selection_text=selection_text)
        preflight = self._apply_literature_contract(preflight, literature)
        clarification = self._material_clarification(query, preflight)
        if clarification is not None:
            question_key, question, choices = clarification
            pending = self.clarification_store.create(
                project_id=project_id,
                query=query,
                project_context_enabled=use_project_context,
                plan=preflight.model_dump(mode="json"),
                question_key=question_key,
                choices=choices,
            )
            return RecommendationClarification(
                clarification_token=pending.token,
                question=question,
                choices=choices,
                expires_at=self.clarification_store.expires_at_datetime(pending),
            )
        papers, plan = await self.recommend(
            project_id,
            query,
            citation_graph,
            graph_labels,
            n=preflight.result_limit,
            use_project_context=use_project_context,
            plan_overrides=self._contract_overrides(preflight),
            selection_text=selection_text,
        )
        return self._completed_outcome(papers, plan)

    async def continue_after_clarification(
        self,
        *,
        project_id: str,
        token: str,
        answer: str,
        citation_graph: CitationGraph,
        graph_labels: list[str],
        selection_text: str | None = None,
    ) -> RecommendationResult:
        pending = self.clarification_store.consume(project_id=project_id, token=token)
        if pending.question_key == "author_identity":
            request = LiteratureRequest.model_validate(pending.plan)
            selected = next((choice for choice in pending.choices if choice.id == answer), None)
            if selected is None:
                folded = answer.casefold().strip()
                selected = next((choice for choice in pending.choices if choice.label.casefold() == folded), None)
            if selected is None:
                selected = pending.choices[0]
                request.assumptions.append(
                    "The author clarification did not match a listed identity; used the strongest provider match."
                )
            request.clarification_attempted = True
            cache_key = self._query_cache_key(
                pending.query, citation_graph, graph_labels, pending.project_context_enabled,
                request.result_limit, contract=request.model_dump(mode="json"), selection_text=selection_text,
            )
            return await self._execute_author_request(
                project_id, request, str(selected.resolved_values.get("author_id") or ""), cache_key=cache_key
            )
        stored = _DiscoveryPlan.model_validate(pending.plan)
        resolved = self._resolve_clarification_answer(stored, pending.choices, answer)
        resolved.clarification_attempted = True
        papers, final_plan = await self.recommend(
            project_id,
            pending.query,
            citation_graph,
            graph_labels,
            n=resolved.result_limit,
            selection_text=selection_text,
            use_project_context=pending.project_context_enabled,
            plan_overrides=self._contract_overrides(resolved),
        )
        return self._completed_outcome(papers, final_plan)

    def _literature_plan(self, query: str, *, selection_text: str | None = None) -> LiteratureRequest:
        messages = [
            {
                "role": "system",
                "content": (
                    "Map the request to one typed scholarly-literature operation. Author names belong only in "
                    "author_names, never topics. Paper anchors are explicitly named papers or identifiers only. "
                    "cites_seed means returned papers cite the seed; cited_by_seed means the seed cites returned "
                    "papers. Extract explicit counts, years, ranking, topics, and compact provider queries."
                ),
            },
            {"role": "user", "content": f"Paper request: {query}\nSelected PDF context: {selection_text or '(none)'}"},
        ]
        try:
            planned = (self.client or CerebrasClient()).structured_complete(messages, LiteratureRequest)
            if not isinstance(planned, LiteratureRequest):
                planned = LiteratureRequest.model_validate(planned)
        except Exception:
            planned = LiteratureRequest()
        return build_deterministic_contract(query, planned, selection_text=selection_text)

    async def _execute_author_request(
        self,
        project_id: str,
        request: LiteratureRequest,
        author_id: str,
        *,
        cache_key: str | None = None,
    ) -> RecommendationResult:
        papers = await self.author_fetcher(
            author_id,
            n=request.result_limit,
            year_start=request.year_start,
            year_end=request.year_end,
            ranking=request.ranking,
        )
        decorated = self._decorate_literature_papers(
            papers, request,
            reason=(
                f"Verified work by {request.author_names[0]}, ordered by "
                f"{'publication date' if request.ranking == 'publication_date' else 'citation count'}."
            ),
            basis="Student request, OpenAlex author identity",
        )
        self._save_recommendations(project_id, decorated)
        if cache_key:
            self._cache_query(project_id, cache_key, decorated)
        return self._completed_literature_outcome(decorated, request)

    async def _execute_ranked_request(
        self,
        project_id: str,
        request: LiteratureRequest,
        *,
        cache_key: str | None = None,
    ) -> RecommendationResult:
        papers = await self.ranked_fetcher(
            n=request.result_limit,
            year_start=request.year_start,
            year_end=request.year_end,
            ranking=request.ranking,
        )
        decorated = self._decorate_literature_papers(
            papers, request,
            reason="Provider-ranked paper ordered by verified citation count.",
            basis="Student request, OpenAlex work ranking",
        )
        self._save_recommendations(project_id, decorated)
        if cache_key:
            self._cache_query(project_id, cache_key, decorated)
        return self._completed_literature_outcome(decorated, request)

    @staticmethod
    def _decorate_literature_papers(
        papers: list[dict[str, Any]],
        request: LiteratureRequest,
        *,
        reason: str,
        basis: str,
    ) -> list[dict[str, Any]]:
        decorated: list[dict[str, Any]] = []
        for paper in papers[:request.result_limit]:
            item = dict(paper)
            item.update({
                "recommendation_id": uuid.uuid4().hex,
                "why_recommended": reason,
                "based_on": basis,
            })
            decorated.append(item)
        return decorated

    @staticmethod
    def _completed_literature_outcome(
        papers: list[dict[str, Any]],
        request: LiteratureRequest,
        *,
        message: str | None = None,
    ) -> RecommendationResult:
        returned = min(len(papers), request.result_limit)
        complete = returned >= request.result_limit
        return RecommendationResult(
            papers=papers[:request.result_limit],
            assumptions=request.assumptions,
            coverage=RecommendationCoverage(
                requested=request.result_limit,
                returned=returned,
                complete=complete,
                message=message if message is not None else (
                    None if complete else f"Found {returned} of {request.result_limit} verified papers."
                ),
            ),
        )

    @staticmethod
    def _apply_literature_contract(plan: _DiscoveryPlan, request: LiteratureRequest) -> _DiscoveryPlan:
        if request.paper_anchors:
            plan.seed_titles = request.paper_anchors[:3]
        if request.author_names:
            plan.topics = request.author_names[:3]
        elif request.topics:
            plan.topics = request.topics[:3]
        if request.search_queries:
            plan.search_queries = request.search_queries[:4]
        plan.result_limit = request.result_limit
        plan.citation_constraint = request.citation_direction
        plan.year_start = request.year_start
        plan.year_end = request.year_end
        plan.year_mode = "fixed_range" if request.year_start is not None or request.year_end is not None else plan.year_mode
        plan.selection_mode = request.selection_mode
        plan.assumptions = list(dict.fromkeys([*plan.assumptions, *request.assumptions]))
        return plan

    @staticmethod
    def _completed_outcome(papers: list[dict[str, Any]], plan: _DiscoveryPlan) -> RecommendationResult:
        returned = len(papers)
        requested = plan.result_limit
        complete = returned >= requested
        return RecommendationResult(
            papers=papers[:requested],
            assumptions=plan.assumptions,
            coverage=RecommendationCoverage(
                requested=requested,
                returned=min(returned, requested),
                complete=complete,
                message=None if complete else (
                    f"Found {returned} of {requested} papers that satisfy the verified citation and domain constraints."
                ),
            ),
        )

    @staticmethod
    def _contract_overrides(plan: _DiscoveryPlan) -> dict[str, Any]:
        return {
            "seed_titles": plan.seed_titles,
            "topics": plan.topics,
            "search_queries": plan.search_queries,
            "result_limit": plan.result_limit,
            "citation_constraint": plan.citation_constraint,
            "year_mode": plan.year_mode,
            "selection_mode": plan.selection_mode,
            "clarification_attempted": plan.clarification_attempted,
            "assumptions": plan.assumptions,
        }

    @classmethod
    def _apply_deterministic_contract(
        cls, plan: _DiscoveryPlan, query: str, *, selection_text: str | None = None,
    ) -> _DiscoveryPlan:
        single_paper_seed = cls._single_paper_seed(query) or cls._context_paper_seed(query, selection_text)
        explicit_limit = cls._explicit_result_limit(query)
        plan.single_paper_lookup = bool(single_paper_seed) and explicit_limit is None
        if single_paper_seed:
            others = [seed for seed in plan.seed_titles if seed.casefold() != single_paper_seed.casefold()]
            plan.seed_titles = cls._clean_list([single_paper_seed, *others], 3)
            if plan.single_paper_lookup:
                plan.intent = "similar"
        plan.result_limit = explicit_limit if explicit_limit is not None else (1 if plan.single_paper_lookup else 5)
        plan.citation_constraint = cls._citation_constraint(query, plan.seed_titles)
        if "hot_by_year" in plan.modes or re.search(r"\b(?:their|publication) year\b", query, re.I):
            plan.year_mode = "within_publication_year"
        elif plan.year_start is not None or plan.year_end is not None:
            plan.year_mode = "fixed_range"
        else:
            plan.year_mode = "none"
        if re.search(r"\b(?:one|1)\s+(?:paper\s+)?(?:per|from each|each|every)\s+year\b", query, re.I):
            plan.selection_mode = "one_per_year"
        elif re.search(r"\btop\s+\d+\s+(?:papers?\s+)?overall\b", query, re.I):
            plan.selection_mode = "top_overall"
        return plan

    @staticmethod
    def _explicit_result_limit(query: str) -> int | None:
        words = {
            "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
            "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
            "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20,
            "thirty": 30, "forty": 40, "fifty": 50,
        }
        patterns = (
            r"\b(?:top|best|give me|show me|find|recommend)\s+(\d{1,2}|[a-z]+)\s+(?:hot(?:test)?\s+)?papers?\b",
            r"\b(\d{1,2}|[a-z]+)\s+(?:hot(?:test)?\s+|recommended\s+)?papers?\b",
            r"\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty)\b(?=(?:\s+[a-z-]+){0,7}\s+papers?\b)",
        )
        for pattern in patterns:
            match = re.search(pattern, query, re.I)
            if not match:
                continue
            raw = match.group(1).lower()
            value = int(raw) if raw.isdigit() else words.get(raw)
            if value is not None:
                return max(1, min(50, value))
        return None

    @classmethod
    def _requested_result_limit(cls, query: str, default: int = 5) -> int:
        explicit = cls._explicit_result_limit(query)
        return explicit if explicit is not None else default

    @classmethod
    def _single_paper_seed(cls, query: str) -> str | None:
        """Detect "I want the paper X" / "get me the paper X" phrasing naming exactly one paper.

        Distinct from the broader adjacent-seed regex in `_heuristic_plan` (building on/similar
        to/cites), which implies a *discovery list around* a seed rather than a request for that
        one paper itself.
        """
        text = " ".join(query.split()).strip()
        if not text:
            return None
        match = cls._SINGLE_PAPER_RE.search(text)
        if not match:
            return None
        title = match.group(1).strip(" .,!?\"'“”")
        if len(cls._tokens(title)) < 3:
            return None
        return title

    @classmethod
    def _context_paper_seed(cls, query: str, selection_text: str | None) -> str | None:
        """Resolve "this paper"/"that paper" back to the student's highlighted selection.

        Selection context (a highlighted paper title/passage in the reader) is otherwise
        invisible to the recommendation pipeline -> without this, "need this paper" silently
        falls back to generic project-graph topics instead of the paper the student is
        pointing at.
        """
        text = " ".join(query.split()).strip()
        selection = " ".join((selection_text or "").split()).strip()
        if not text or not selection or not cls._THIS_PAPER_RE.search(text):
            return None
        title = selection[:300]
        if len(cls._tokens(title)) < 3:
            return None
        return title

    @staticmethod
    def _citation_constraint(query: str, seed_titles: list[str]) -> CitationConstraint:
        if not seed_titles:
            return "none"
        text = " ".join(query.casefold().split())
        if re.search(r"\b(?:cited|referenced)\s+(?:by|in)\b|\b(?:references|citations)\s+(?:of|from|inside)\b", text):
            return "cited_by_seed"
        if re.search(r"\b(?:cite|cites|citing|cited)\b", text):
            return "cites_seed"
        return "none"

    @staticmethod
    def _material_clarification(
        query: str,
        plan: _DiscoveryPlan,
    ) -> tuple[str, str, list[ClarificationChoice]] | None:
        if plan.clarification_attempted:
            return None
        within_year_phrase = bool(re.search(r"\b(?:hottest|hot|popular|most cited).{0,30}\b(?:their|publication) year\b", query, re.I))
        explicit_selection = bool(re.search(r"\b(?:overall|one\s+(?:paper\s+)?(?:per|from each)\s+year)\b", query, re.I))
        if within_year_phrase and not explicit_selection:
            count = plan.result_limit
            return (
                "within_year_selection",
                (
                    f"Do you want the top {count} papers overall after comparing each paper within its publication year, "
                    f"or one paper from each of {count} years?"
                ),
                [
                    ClarificationChoice(
                        id="top_overall",
                        label=f"Top {count} overall",
                        resolved_values={"selection_mode": "top_overall"},
                    ),
                    ClarificationChoice(
                        id="one_per_year",
                        label="One per year",
                        resolved_values={"selection_mode": "one_per_year"},
                    ),
                ],
            )
        return None

    @staticmethod
    def _resolve_clarification_answer(
        plan: _DiscoveryPlan,
        choices: list[ClarificationChoice],
        answer: str,
    ) -> _DiscoveryPlan:
        normalized = " ".join(answer.casefold().split())
        selected = next((choice for choice in choices if normalized in {choice.id.casefold(), choice.label.casefold()}), None)
        if selected is None:
            if re.search(r"\b(?:one|each|per)\b.*\byear\b", normalized):
                selected = next((choice for choice in choices if choice.id == "one_per_year"), None)
            elif re.search(r"\b(?:overall|strongest|top)\b", normalized):
                selected = next((choice for choice in choices if choice.id == "top_overall"), None)
        if selected is None:
            plan.selection_mode = "top_overall"
            plan.assumptions.append(
                "Interpreted 'hottest in their year' as the strongest results overall after normalizing popularity within each publication year."
            )
            return plan
        for key, value in selected.resolved_values.items():
            if hasattr(plan, key):
                setattr(plan, key, value)
        return plan

    async def recommend(
        self,
        project_id: str,
        query: str,
        citation_graph: CitationGraph,
        graph_labels: list[str],
        n: int = 5,
        use_project_context: bool = True,
        plan_overrides: Mapping[str, Any] | None = None,
        selection_text: str | None = None,
    ) -> tuple[list[dict[str, Any]], _DiscoveryPlan]:
        graph_terms = self._citation_terms(citation_graph) if use_project_context else []
        preflight = self._apply_deterministic_contract(
            self._heuristic_plan(query, graph_terms, graph_labels), query, selection_text=selection_text
        )
        for key, value in (plan_overrides or {}).items():
            if hasattr(preflight, key):
                setattr(preflight, key, value)
        cache_key = self._query_cache_key(
            query,
            citation_graph,
            graph_labels,
            use_project_context,
            preflight.result_limit,
            contract=self._contract_overrides(preflight),
            selection_text=selection_text,
        )
        cached = self._cached_query(project_id, cache_key)
        if cached is not None:
            return cached[:preflight.result_limit], preflight
        memory_context = await self._memory_context(project_id, query or "paper recommendations") if use_project_context else ""
        profile_context = self.agent_control.compose_for_agent(project_id, "recommender") if use_project_context else ""
        plan = self._discovery_plan(
            query=query,
            graph_terms=graph_terms,
            graph_labels=graph_labels,
            memory_context=memory_context,
            profile_context=profile_context,
        )
        plan = self._apply_deterministic_contract(plan, query, selection_text=selection_text)
        for key, value in (plan_overrides or {}).items():
            if hasattr(plan, key):
                setattr(plan, key, value)
        searches = self._bounded_searches(plan, query, graph_terms, graph_labels)
        resolved_single_paper = (
            await self._safe_resolve(plan.seed_titles[0])
            if plan.single_paper_lookup and plan.seed_titles
            else None
        )
        if resolved_single_paper is not None:
            batches = [[resolved_single_paper]]
            batch_labels = [f"Direct match: {plan.seed_titles[0]}"]
        elif plan.citation_constraint != "none" and not plan.seed_titles:
            batches = []
            batch_labels = ["Citation constraint could not be verified without a resolved seed paper"]
        elif plan.citation_constraint != "none" and plan.seed_titles:
            discovered = await self.verified_discovery.discover(
                seed_title=plan.seed_titles[0],
                topics=plan.topics,
                citation_constraint=plan.citation_constraint,
                year_mode=plan.year_mode,
                year_start=plan.year_start,
                year_end=plan.year_end,
                selection_mode=plan.selection_mode,
                target=plan.result_limit,
            )
            batches = [discovered.candidates]
            batch_labels = [
                f"Verified OpenAlex {plan.citation_constraint}: {discovered.seed.title}"
            ]
        else:
            if plan.single_paper_lookup:
                plan.single_paper_lookup = False
                plan.assumptions.append(
                    f'Could not confidently match "{plan.seed_titles[0]}" to one paper on OpenAlex '
                    "-> showing the closest matches for that title instead."
                )
            seed_neighborhood_only = bool(plan.seed_titles) and plan.intent == "similar" and not any(
                mode in plan.modes
                for mode in ("intersection", "foundational", "recent", "relevant_by_year", "hot_by_year", "hot_domain")
            )
            if seed_neighborhood_only:
                search_specs: list[tuple[str, int | None, int | None]] = []
            elif "hot_by_year" in plan.modes:
                now_year = time.gmtime().tm_year
                if plan.year_start is None and plan.year_end is None:
                    start, end = now_year - 9, now_year
                elif plan.year_start is None:
                    end = plan.year_end or now_year
                    start = end - 9
                else:
                    start = plan.year_start
                    end = plan.year_end if plan.year_end is not None else now_year
                years = list(range(max(1900, start), min(now_year + 1, end) + 1))[-25:]
                year_search = searches[0]
                search_specs = [(year_search, year, year) for year in years]
            else:
                search_specs = [(search, plan.year_start, plan.year_end) for search in searches]
            try:
                provider_concurrency = max(1, min(6, int(os.getenv("RECOMMENDATION_PROVIDER_CONCURRENCY", "3"))))
            except ValueError:
                provider_concurrency = 3
            provider_semaphore = asyncio.Semaphore(provider_concurrency)

            async def bounded_fetch(search: str, year_start: int | None, year_end: int | None):
                async with provider_semaphore:
                    return await self._safe_fetch(
                        search, max(n * 3, plan.per_year * 6, 12), year_start, year_end
                    )

            batches = list(await asyncio.gather(*(
                bounded_fetch(search, year_start, year_end)
                for search, year_start, year_end in search_specs
            ))) if search_specs else []
            batch_labels = [
                f"{search} ({year_start})" if year_start is not None and year_start == year_end else search
                for search, year_start, year_end in search_specs
            ]
            anchors = plan.seed_titles[:2] or plan.topics[:2]
            if anchors:
                anchor_batches = []
                for anchor in anchors:
                    anchor_batches.append(await self._safe_anchor_fetch(
                        anchor,
                        max(n * 3, 12),
                        explicit_seed=bool(plan.seed_titles),
                    ))
                batches.extend(anchor_batches)
                batch_labels.extend(f"Anchor neighborhood: {anchor}" for anchor in anchors)
        candidates, query_hits = self._dedupe_batches(batches, batch_labels)
        ranked = self._rank(candidates, query_hits, plan, graph_terms, plan.result_limit)
        ranked = self._select_by_mode(ranked, plan, plan.result_limit)

        based_on = self._basis(graph_terms, graph_labels, query, memory_context, profile_context)
        anchors = plan.seed_titles or plan.topics or graph_terms[:2] or graph_labels[:2]
        enriched: list[dict[str, Any]] = []
        for rank, (paper, factors) in enumerate(ranked, start=1):
            enriched.append({
                **paper,
                "recommendation_id": uuid.uuid4().hex,
                "abstract": paper.get("abstract", ""),
                "why_recommended": self._reason_for(paper, plan, factors, anchors),
                "based_on": based_on,
                "source": str(paper.get("source") or "OpenAlex"),
                "created_at": time.time(),
                "discovery_intent": plan.intent,
                "discovery_modes": plan.modes,
                "discovery_rank": rank,
                "year_bucket": int(paper.get("year") or 0) or None,
                "year_bucket_rank": factors.get("year_bucket_rank"),
                "rank_factors": {
                    "anchor_relevance": round(factors["relevance"], 4),
                    "popularity": round(factors["popularity"], 4),
                    "seed_relative_popularity": round(factors["relative_popularity"], 4),
                    "popularity_priority": round(factors["popularity_priority"], 4),
                    "recency": round(factors["recency"], 4),
                    "seed_relative": round(factors["seed_relative"], 4),
                    "anchor_coverage": round(factors["anchor_coverage"], 4),
                    "open_access": round(factors["open_access"], 4),
                    "year_popularity": round(factors["year_popularity"], 4),
                },
                "matched_queries": query_hits.get(self._paper_key(paper), []),
                "seed_titles": plan.seed_titles,
                "domain_anchors": plan.topics,
                "search_queries": batch_labels,
            })
        self._save_recommendations(project_id, enriched)
        self._cache_query(project_id, cache_key, enriched)
        return enriched[:plan.result_limit], plan

    async def _safe_fetch(
        self, search: str, n: int, year_start: int | None = None, year_end: int | None = None,
    ) -> list[dict[str, Any]]:
        try:
            return list(await self.fetcher(search, n=n, year_start=year_start, year_end=year_end))
        except TypeError:
            try:
                return list(await self.fetcher(search, n=n))
            except Exception:
                return []
        except Exception:
            return []

    async def _safe_anchor_fetch(self, anchor: str, n: int, *, explicit_seed: bool) -> list[dict[str, Any]]:
        try:
            return list(await self.anchor_fetcher(anchor, n=n, explicit_seed=explicit_seed))
        except TypeError:
            try:
                return list(await self.anchor_fetcher(anchor, n=n))
            except Exception:
                return []
        except Exception:
            return []

    async def _safe_resolve(self, title: str) -> dict[str, Any] | None:
        try:
            return await self.title_resolver(title)
        except Exception:
            return None

    def _discovery_plan(
        self,
        *,
        query: str,
        graph_terms: list[str],
        graph_labels: list[str],
        memory_context: str,
        profile_context: str,
    ) -> _DiscoveryPlan:
        fallback = self._heuristic_plan(query, graph_terms, graph_labels)
        messages = [
            {
                "role": "system",
                "content": (
                    "Plan scholarly paper discovery using composable modes. Modes may be combined: foundational, "
                    "recent, adjacent, intersection, literature_survey, relevant_by_year, hot_by_year, and "
                    "hot_domain. A request for hot papers in a domain by/every year MUST include both hot_domain "
                    "and hot_by_year. Put a title in seed_titles only when the student explicitly names a paper. "
                    "Infer domain anchors when no paper is named. Extract explicit year bounds and produce 2-4 "
                    "compact scholarly search queries. Popularity is ranked only after domain/seed relevance."
                ),
            },
            {
                "role": "user",
                "content": (
                    f"Student request: {query.strip() or '(infer from project)'}\n"
                    f"Uploaded/citation paper titles: {', '.join(graph_terms[:10]) or '(none)'}\n"
                    f"Project graph labels: {', '.join(graph_labels[:8]) or '(none)'}\n"
                    f"Project memory: {memory_context[:1400] or '(none)'}\n"
                    f"Research preferences: {profile_context[:900] or '(none)'}"
                ),
            },
        ]
        try:
            client = self.client or CerebrasClient()
            result = client.structured_complete(messages, _DiscoveryPlan)
            heuristic_modes = fallback.modes if fallback.modes != ["general"] else []
            modes = list(dict.fromkeys([*heuristic_modes, *result.modes])) or ["general"]
            if len(modes) > 1 and "general" in modes:
                modes.remove("general")
            intent = self._primary_intent(modes, result.intent)
            topics = self._clean_list(result.topics, 3) or fallback.topics
            proposed_seeds = self._clean_list(result.seed_titles, 3)
            seeds = [seed for seed in proposed_seeds if self._seed_is_explicit(query, seed)]
            if not seeds:
                seeds = fallback.seed_titles
            searches = self._clean_list(result.search_queries, 4)
            return _DiscoveryPlan(
                intent=intent,
                modes=modes,
                topics=topics,
                seed_titles=seeds,
                search_queries=searches,
                year_start=fallback.year_start if fallback.year_start is not None else result.year_start,
                year_end=fallback.year_end if fallback.year_end is not None else result.year_end,
                per_year=result.per_year,
                result_limit=result.result_limit,
            )
        except Exception:
            return fallback

    @classmethod
    def _heuristic_plan(cls, query: str, graph_terms: list[str], graph_labels: list[str]) -> _DiscoveryPlan:
        text = " ".join(query.split()).strip()
        lowered = text.lower()
        modes: list[DiscoveryMode] = []
        if any(word in lowered for word in ("foundational", "foundation", "seminal", "classic", "landmark")):
            modes.append("foundational")
        if any(word in lowered for word in ("latest", "recent", "newest", "state of the art", "sota")):
            modes.append("recent")
        if re.search(r"\bbetween\b|\bbridge\b|\bintersection\b|\bconnect(?:ing)?\b", lowered):
            modes.append("intersection")
        if re.search(r"\badjacent\b|\bsimilar\b|\blike\b|\brelated to\b|\bfollow[- ]?up\b|\bpapers? around\b", lowered):
            modes.append("adjacent")
        if re.search(r"\bliterature (?:review|survey)\b|\bsurvey (?:the )?(?:field|literature|topic)\b|\boverview of\b", lowered):
            modes.append("literature_survey")
        if re.search(r"\bhot\b|\bpopular\b|\bhigh[- ]impact\b|\bmost cited\b|\btrending\b", lowered):
            modes.append("hot_domain")
        if re.search(r"\b(?:hot|popular|top|most cited).{0,24}\b(?:by|per|each|every) year\b|\byear[- ]by[- ]year\b", lowered):
            modes.append("hot_by_year")
        year_start, year_end = cls._year_bounds(lowered)
        if (year_start is not None or year_end is not None) and "hot_by_year" not in modes:
            modes.append("relevant_by_year")
        if not modes:
            modes = ["general"]
        intent = cls._primary_intent(modes, "general")

        topics: list[str] = []
        between = re.search(r"(?:between|intersection of)\s+(.+?)\s+(?:and|with)\s+(.+?)(?:[?.!,;]|$)", text, re.I)
        if between:
            topics = [between.group(1).strip(), between.group(2).strip()]
        elif text:
            cleaned = re.sub(
                r"\b(?:find|show|recommend|give|need|want|me|some|a|an|the|paper|papers|foundational|recent|latest|seminal|hot|popular|top|by|per|each|every|year|years|on|about|for|in)\b",
                " ", text, flags=re.I,
            )
            cleaned = " ".join(cleaned.split()).strip(" .,?!")
            if cleaned:
                topics = [cleaned]
        if not topics:
            topics = cls._clean_list(graph_labels[:2] or graph_terms[:2], 2)

        seeds: list[str] = []
        quoted = re.findall(r'["\u201c]([^"\u201d]{5,180})["\u201d]', text)
        seed_phrase = re.search(
            r"(?:building on|based on|similar to|follow[- ]?ups? to|cit(?:e|es|ed|ing)|seed paper(?: is|:)?|papers? after|papers? around)\s+(.+?)(?:[?.!]|$)",
            text,
            re.I,
        )
        if quoted:
            seeds = cls._clean_list(quoted, 3)
        elif seed_phrase:
            seeds = cls._clean_list([seed_phrase.group(1)], 1)
        if seeds and "adjacent" not in modes:
            modes.append("adjacent")
            intent = cls._primary_intent(modes, intent)

        base = " ".join(topics).strip() or "research methods"
        if "intersection" in modes and len(topics) >= 2:
            searches = [
                f"{topics[0]} {topics[1]}",
                f"{topics[0]} for {topics[1]}",
                f"{topics[1]} using {topics[0]}",
            ]
        elif "literature_survey" in modes:
            searches = [base, f"{base} survey", f"{base} methods datasets", f"{base} recent advances"]
        elif "foundational" in modes:
            searches = [base, f"{base} foundational seminal", f"{base} survey foundations"]
        elif "recent" in modes:
            searches = [base, f"{base} state of the art", f"{base} recent advances"]
        elif "adjacent" in modes and seeds:
            searches = [seeds[0], f"{seeds[0]} related methods", base]
        else:
            searches = [base, f"{base} methods", f"{base} survey"]
        per_year_match = re.search(r"(?:top|best)\s+([1-5])\s+(?:papers?\s+)?(?:per|each|every)\s+year", lowered)
        return _DiscoveryPlan(
            intent=intent,
            modes=modes,
            topics=topics,
            seed_titles=seeds,
            search_queries=searches,
            year_start=year_start,
            year_end=year_end,
            per_year=int(per_year_match.group(1)) if per_year_match else 2,
            result_limit=5,
        )

    @staticmethod
    def _primary_intent(modes: list[DiscoveryMode], fallback: DiscoveryIntent) -> DiscoveryIntent:
        if "intersection" in modes:
            return "bridge"
        if "foundational" in modes:
            return "foundational"
        if "recent" in modes or "relevant_by_year" in modes or "hot_by_year" in modes:
            return "recent"
        if "adjacent" in modes:
            return "similar"
        return fallback

    @staticmethod
    def _year_bounds(text: str) -> tuple[int | None, int | None]:
        now_year = time.gmtime().tm_year
        range_match = re.search(r"\b(19\d{2}|20\d{2})\s*(?:-|–|to|through)\s*(19\d{2}|20\d{2})\b", text)
        if range_match:
            first, second = int(range_match.group(1)), int(range_match.group(2))
            return min(first, second), min(now_year, max(first, second))
        since = re.search(r"\b(?:since|after|from)\s+(19\d{2}|20\d{2})\b", text)
        if since:
            return int(since.group(1)), now_year
        before = re.search(r"\bbefore\s+(19\d{2}|20\d{2})\b", text)
        if before:
            return None, int(before.group(1)) - 1
        years = [int(value) for value in re.findall(r"\b(?:19\d{2}|20\d{2})\b", text)]
        return (years[0], years[0]) if years else (None, None)

    @classmethod
    def _bounded_searches(
        cls,
        plan: _DiscoveryPlan,
        query: str,
        graph_terms: list[str],
        graph_labels: list[str],
    ) -> list[str]:
        values = list(plan.search_queries)
        if plan.seed_titles:
            values.extend(plan.seed_titles)
        if not values:
            fallback = query or " ".join(plan.topics) or " ".join(graph_labels[:2])
            if not fallback and graph_terms:
                fallback = graph_terms[0]
            values.append(fallback or "research methods")
        clean = cls._clean_list(values, 4)
        return clean or ["research methods"]

    @classmethod
    def _dedupe_batches(
        cls,
        batches: list[list[dict[str, Any]]],
        searches: list[str],
    ) -> tuple[list[dict[str, Any]], dict[str, list[str]]]:
        papers: dict[str, dict[str, Any]] = {}
        hits: dict[str, list[str]] = {}
        for search, batch in zip(searches, batches):
            for paper in batch:
                key = cls._paper_key(paper)
                if not key:
                    continue
                incoming_hits = [str(value) for value in (paper.get("anchor_hits") or []) if value]
                if key not in papers or len(str(paper.get("abstract") or "")) > len(str(papers[key].get("abstract") or "")):
                    previous_hits = [str(value) for value in (papers.get(key, {}).get("anchor_hits") or []) if value]
                    papers[key] = paper
                    papers[key]["anchor_hits"] = cls._clean_list(previous_hits + incoming_hits, 4)
                elif incoming_hits:
                    papers[key]["anchor_hits"] = cls._clean_list(
                        list(papers[key].get("anchor_hits") or []) + incoming_hits,
                        4,
                    )
                    papers[key]["seed_relative_score"] = max(
                        float(papers[key].get("seed_relative_score") or 0.0),
                        float(paper.get("seed_relative_score") or 0.0),
                    )
                    relations = cls._clean_list([
                        str(papers[key].get("seed_relation") or ""),
                        str(paper.get("seed_relation") or ""),
                    ], 3)
                    papers[key]["seed_relation"] = "; ".join(relations)
                if search not in hits.setdefault(key, []):
                    hits[key].append(search)
        return list(papers.values()), hits

    @classmethod
    def _rank(
        cls,
        papers: list[dict[str, Any]],
        query_hits: dict[str, list[str]],
        plan: _DiscoveryPlan,
        graph_terms: list[str],
        n: int,
    ) -> list[tuple[dict[str, Any], dict[str, float]]]:
        if not papers:
            return []
        now_year = time.gmtime().tm_year
        max_citations = max((max(0, int(p.get("cited_by") or 0)) for p in papers), default=0)
        popularity_denominator = math.log1p(max_citations) or 1.0
        seed_groups = [cls._tokens(value) for value in plan.seed_titles if cls._tokens(value)]
        domain_values = plan.topics or graph_terms[:2]
        domain_groups = [cls._tokens(value) for value in domain_values if cls._tokens(value)]
        anchor_groups = seed_groups or domain_groups
        scored: list[tuple[dict[str, Any], dict[str, float]]] = []
        for paper in papers:
            haystack = cls._tokens(" ".join((str(paper.get("title") or ""), str(paper.get("abstract") or ""), str(paper.get("venue") or ""))))
            seed_coverages = [len(group & haystack) / max(1, len(group)) for group in seed_groups]
            domain_coverages = [len(group & haystack) / max(1, len(group)) for group in domain_groups]
            coverages = domain_coverages or seed_coverages
            intersection = "intersection" in plan.modes
            if intersection and len(coverages) >= 2:
                relevance = 0.75 * min(coverages[:2]) + 0.25 * sum(coverages[:2]) / 2
            else:
                relevance = max(coverages, default=0.0)
            hit_count = len(query_hits.get(cls._paper_key(paper), []))
            relevance = min(1.0, 0.8 * relevance + 0.2 * min(1.0, hit_count / 2))
            citations = max(0, int(paper.get("cited_by") or 0))
            popularity = math.log1p(citations) / popularity_denominator
            seed_relative = max(0.0, min(1.0, float(paper.get("seed_relative_score") or 0.0)))
            anchor_hits = len(set(str(value).casefold() for value in (paper.get("anchor_hits") or []) if value))
            anchor_coverage = min(1.0, anchor_hits / max(1, len(anchor_groups)))
            if seed_relative:
                relevance = min(1.0, max(relevance, 0.55 * seed_relative + 0.30 * anchor_coverage + 0.15 * relevance))
            relative_popularity = popularity * (0.55 + 0.45 * anchor_coverage) if seed_relative else 0.0
            popularity_priority = (
                0.68 * relative_popularity + 0.32 * popularity
                if seed_relative
                else 0.55 * popularity
            )
            year = int(paper.get("year") or 0)
            recency = max(0.0, min(1.0, 1.0 - max(0, now_year - year) / 15)) if year else 0.0
            open_access = 1.0 if paper.get("can_acquire") else 0.0
            factors = {
                "relevance": relevance, "popularity": popularity,
                "recency": recency, "open_access": open_access,
                "seed_relative": seed_relative,
                "relative_popularity": relative_popularity,
                "popularity_priority": popularity_priority,
                "anchor_coverage": anchor_coverage,
                "year_popularity": 0.0,
            }
            lexical_floor = min(coverages[:2], default=0.0) if intersection and len(anchor_groups) >= 2 else max(coverages, default=0.0)
            within_years = (
                (plan.year_start is None or (year and year >= plan.year_start))
                and (plan.year_end is None or (year and year <= plan.year_end))
            )
            if plan.citation_constraint != "none":
                eligible = bool(paper.get("citation_verified")) and lexical_floor >= 0.12 and within_years
            else:
                eligible = (
                    ((intersection and (anchor_coverage >= 1.0 or lexical_floor >= 0.15))
                    or (not intersection and (seed_relative > 0 or lexical_floor >= 0.15)))
                    and within_years
                )
            if eligible:
                scored.append((paper, factors))

        year_maxima: dict[int, int] = {}
        for paper, _ in scored:
            year = int(paper.get("year") or 0)
            year_maxima[year] = max(year_maxima.get(year, 0), max(0, int(paper.get("cited_by") or 0)))
        normalized: list[tuple[dict[str, Any], dict[str, float]]] = []
        for paper, factors in scored:
            year = int(paper.get("year") or 0)
            citations = max(0, int(paper.get("cited_by") or 0))
            denominator = math.log1p(max(1, year_maxima.get(year, 1)))
            normalized.append((paper, {
                **factors,
                "year_popularity": math.log1p(citations) / denominator,
            }))
        scored = normalized
        scored.sort(
            key=lambda row: (
                row[1]["year_popularity"] if plan.year_mode == "within_publication_year" else row[1]["popularity_priority"],
                row[1]["recency"],
                row[1]["relevance"],
                row[1]["open_access"],
                str(row[0].get("title") or "").casefold(),
            ),
            reverse=True,
        )
        return scored[: max(1, max(n * 4, n))] if plan.selection_mode == "one_per_year" else scored[:max(1, n)]

    @staticmethod
    def _select_by_mode(
        ranked: list[tuple[dict[str, Any], dict[str, float]]],
        plan: _DiscoveryPlan,
        limit: int,
    ) -> list[tuple[dict[str, Any], dict[str, float]]]:
        if plan.selection_mode != "one_per_year":
            return ranked[:limit]
        by_year: dict[int, list[tuple[dict[str, Any], dict[str, float]]]] = {}
        for item in ranked:
            year = int(item[0].get("year") or 0)
            if year:
                by_year.setdefault(year, []).append(item)
        selected: list[tuple[dict[str, Any], dict[str, float]]] = []
        for year in sorted(by_year, reverse=True):
            paper, factors = by_year[year][0]
            selected.append((paper, {**factors, "year_bucket_rank": 1.0}))
            if len(selected) >= limit:
                return selected
        return selected

    @staticmethod
    def _basis(
        graph_terms: list[str], graph_labels: list[str], query: str, memory_context: str, profile_context: str,
    ) -> str:
        values = []
        if query.strip(): values.append("Student request")
        if graph_terms: values.append("Citation Graph")
        if graph_labels: values.append("Project graph")
        if memory_context: values.append("Cognee memory")
        if profile_context: values.append("Project profile")
        return ", ".join(values) or "Project context"

    @staticmethod
    def _reason_for(
        paper: dict[str, Any], plan: _DiscoveryPlan, factors: dict[str, float], anchors: list[str],
    ) -> str:
        anchor_text = " and ".join(anchors[:2]) or "the project topic"
        citations = max(0, int(paper.get("cited_by") or 0))
        year = paper.get("year")
        if plan.single_paper_lookup:
            lead = "The exact paper you asked for"
        elif "hot_by_year" in plan.modes and "hot_domain" in plan.modes:
            lead = f"One of the most influential matches for {anchor_text} in {year}"
        elif "hot_domain" in plan.modes:
            lead = f"A highly cited, domain-relevant match for {anchor_text}"
        elif plan.intent == "bridge":
            lead = f"Connects both sides of {anchor_text}"
        elif plan.intent == "foundational":
            lead = f"A high-impact foundation for {anchor_text}"
        elif plan.intent == "recent":
            lead = f"A recent, relevant contribution to {anchor_text}"
        elif plan.intent == "similar":
            lead = f"Closely related to the seed context around {anchor_text}"
        else:
            lead = f"Strongly matches {anchor_text}"
        facts = []
        if citations: facts.append(f"{citations:,} citations")
        if year: facts.append(str(year))
        if paper.get("can_acquire"): facts.append("downloadable open-access PDF")
        return f"{lead}." + (f" Signals: {', '.join(facts)}." if facts else "")

    @staticmethod
    def _citation_terms(graph: CitationGraph) -> list[str]:
        candidates: list[CitationGraphNode] = [node for node in graph.nodes if node.type == "paper" or node.status == "connector"]
        candidates.sort(key=lambda node: (node.confidence, node.cited_by), reverse=True)
        return [node.title or node.label for node in candidates if (node.title or node.label)]

    async def _memory_context(self, project_id: str, query: str) -> str:
        try:
            return await self.memory.query_prior_knowledge(query, project_id=project_id, mode="project")
        except Exception:
            return ""

    @staticmethod
    def _clean_list(values: list[str], limit: int) -> list[str]:
        output: list[str] = []
        seen: set[str] = set()
        for value in values:
            clean = " ".join(str(value or "").split()).strip(" ,.;")
            key = clean.casefold()
            if clean and key not in seen:
                output.append(clean[:300])
                seen.add(key)
            if len(output) >= limit:
                break
        return output

    @classmethod
    def _seed_is_explicit(cls, query: str, seed: str) -> bool:
        query_text = " ".join(query.casefold().split())
        seed_text = " ".join(seed.casefold().split())
        if not query_text or not seed_text:
            return False
        if seed_text in query_text:
            return True
        seed_tokens = cls._tokens(seed_text)
        if len(seed_tokens) < 3:
            return False
        return len(seed_tokens & cls._tokens(query_text)) / len(seed_tokens) >= 0.85

    @classmethod
    def _paper_key(cls, paper: dict[str, Any]) -> str:
        for field in ("doi", "arxiv_id", "semantic_scholar_id", "openalex_id", "candidate_id"):
            value = str(paper.get(field) or "").strip().lower()
            if value:
                return f"{field}:{value}"
        title = " ".join(sorted(cls._tokens(str(paper.get("title") or ""))))
        return f"title:{title}:{paper.get('year') or ''}" if title else ""

    @staticmethod
    def _tokens(value: str) -> set[str]:
        return {token for token in re.findall(r"[a-z0-9]+", value.lower()) if len(token) > 1 and token not in _STOP_WORDS}
