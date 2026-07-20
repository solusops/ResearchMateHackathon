"""Lazy context-tool planning for ResearchMate chat agents.

The agents should not receive paper chunks, Cognee memory, or web findings by
default. This module decides which context tools are worth running for a turn,
using cheap deterministic signals before any heavy retrieval/LLM work happens.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

AgentId = Literal["chat", "pair_buddy"]


@dataclass(frozen=True)
class ResearchContextToolPlan:
    use_project_context: bool
    use_memory_context: bool
    use_web_search: bool
    context_query: str
    reason: str
    memory_mode: str = "project"
    memory_query: str = ""
    needs_memory_clarification: bool = False
    clarification_prompt: str = ""


def plan_research_context_tools(
    *,
    agent_id: AgentId,
    query: str,
    selection_text: str = "",
    project_context_enabled: bool = True,
    allow_web: bool = True,
) -> ResearchContextToolPlan:
    """Choose optional context tools for a single Chat/Pair Buddy turn."""
    text = _normalise(f"{query} {selection_text}")
    query_text = _normalise(query)
    has_selection = bool(selection_text.strip())
    web_allowed = allow_web

    if _is_greeting(text):
        return ResearchContextToolPlan(
            use_project_context=False,
            use_memory_context=True,
            use_web_search=False,
            context_query="preferred name",
            reason="tiny_profile_name",
            memory_mode="profile",
            memory_query="preferred name",
        )

    if not text or _is_casual(text):
        return ResearchContextToolPlan(False, False, False, query_text or selection_text, "casual_or_empty_turn")

    if _needs_temporal_anchor(text):
        return ResearchContextToolPlan(
            use_project_context=False,
            use_memory_context=False,
            use_web_search=False,
            context_query=query_text,
            reason="needs_memory_time_anchor",
            memory_mode="temporal",
            memory_query=query_text,
            needs_memory_clarification=True,
            clarification_prompt=(
                "Which time window do you mean? For example: today, yesterday, this week, "
                "or a date like July 8, 2026."
            ),
        )

    wants_memory = _has_any(text, _MEMORY_TERMS)
    asks_project_inventory = _has_any(text, _PROJECT_INVENTORY_TERMS)
    wants_paper_context = asks_project_inventory or _has_any(text, _PAPER_CONTEXT_TERMS)
    wants_current_external = _has_any(text, _WEB_TERMS) or _looks_like_external_overview(query_text, has_selection)

    use_memory = wants_memory
    use_web = web_allowed and not wants_memory and (
        wants_current_external or (not project_context_enabled and not has_selection)
    )
    use_project = project_context_enabled and wants_paper_context

    if has_selection and not wants_paper_context and not wants_memory and not wants_current_external:
        use_project = False

    if agent_id == "pair_buddy" and _has_any(text, _FEYNMAN_TERMS):
        use_project = True

    if use_project:
        use_web = False

    reasons = []
    if use_project:
        reasons.append("project_context")
    if use_memory:
        reasons.append("memory_context")
    if use_web:
        reasons.append("web_search")
    return ResearchContextToolPlan(
        use_project_context=use_project,
        use_memory_context=use_memory,
        use_web_search=use_web,
        context_query=query_text or selection_text.strip(),
        reason="+".join(reasons) or "no_context_tool_needed",
        memory_mode="profile" if wants_memory else "project",
        memory_query=_memory_query_for(text, query_text),
    )


def _normalise(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip().lower()


def _has_any(text: str, needles: tuple[str, ...]) -> bool:
    return any(needle in text for needle in needles)


def _is_casual(text: str) -> bool:
    words = re.findall(r"[a-zA-Z]+", text)
    if len(words) > 9:
        return False
    return _has_any(text, _CASUAL_TERMS) and not _has_any(text, _PAPER_CONTEXT_TERMS + _WEB_TERMS + _MEMORY_TERMS)


def _is_greeting(text: str) -> bool:
    return bool(re.fullmatch(r"(hi|hello|hey|yo|hiya|good morning|good afternoon|good evening)[!. ]*", text))


def _needs_temporal_anchor(text: str) -> bool:
    return _has_any(text, ("last time", "previous time", "last session", "previous session")) and not _has_any(
        text,
        ("today", "yesterday", "this week", "last week", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"),
    )


def _memory_query_for(text: str, query: str) -> str:
    if _has_any(text, ("my name", "call me", "who am i")):
        return "preferred name"
    if _has_any(text, ("learning style", "preference", "preferences", "prefer")):
        return "learning style preferences"
    return query or text


def _looks_like_external_overview(query: str, has_selection: bool) -> bool:
    if has_selection or not query:
        return False
    if query.startswith(("what is ", "who is ", "what are ", "tell me about ", "what can you tell me about ")):
        return not _has_any(query, _PAPER_CONTEXT_TERMS)
    return False


_CASUAL_TERMS = (
    "hey",
    "hello",
    "hi",
    "thanks",
    "thank you",
    "think aloud",
    "brainstorm",
)

_MEMORY_TERMS = (
    "my learning style",
    "my preference",
    "my preferences",
    "what do you remember",
    "who am i",
    "my name",
    "about me",
    "student profile",
)

_PROJECT_INVENTORY_TERMS = (
    "what papers",
    "which papers",
    "paper names",
    "uploaded papers",
    "papers uploaded",
    "in this project",
    "current workspace",
)

_PAPER_CONTEXT_TERMS = (
    "paper",
    "papers",
    "uploaded",
    "source",
    "context",
    "chunk",
    "figure",
    "table",
    "equation",
    "proof",
    "theorem",
    "lemma",
    "method",
    "architecture",
    "abstract",
    "attention head",
    "attention heads",
    "explain",
    "derive",
    "compare",
    "summarize",
    "summarise",
    "section",
)

_WEB_TERMS = (
    "latest",
    "recent",
    "currently",
    "current",
    "today",
    "this year",
    "news",
    "internet",
    "web",
    "search",
    "online",
    "arxiv",
    "released",
    "new model",
    "deepseek",
)

_FEYNMAN_TERMS = (
    "quiz me",
    "test me",
    "feynman",
    "explain back",
    "my explanation",
)
