from __future__ import annotations
import logging
from typing import List, Optional
from pydantic import BaseModel, Field
from app.agents.cerebras_client import CerebrasClient
from app.agents.d3.registry import catalog_for_prompt

logger = logging.getLogger(__name__)


class D3Selection(BaseModel):
    template_id: str = Field(description="Chosen template id from the catalog -- always pick one.")
    reasoning: str = Field("", description="One sentence on why this template fits the request.")


class D3TemplateRouter:
    def __init__(self, client: Optional[CerebrasClient] = None) -> None:
        self._client = client or CerebrasClient()

    def select(self, concept: str, chunks: List[dict], familiarity: str) -> D3Selection:
        chunk_text = "\n\n".join(f"[{c.get('source','?')}]: {c['text']}" for c in chunks)[:3000]
        messages = [
            {"role": "system", "content": (
                "You choose the single best D3 chart template for a student's chart request. The "
                "student has already asked for a chart -- always pick exactly one template id from "
                "the CATALOG, never decline. Prefer what the student's own wording asks for (e.g. "
                "'bar chart' -> a bar template, 'over time' -> a line template, a relationship/network "
                "-> a network template). Use the source material as supplementary context for the data "
                "itself, but it is never a reason to refuse a pick -- if the source doesn't contain the "
                "data this chart needs, that is handled by a later synthesis step, not by you.\n\n"
                f"CATALOG:\n{catalog_for_prompt()}\n\nSOURCE MATERIAL:\n{chunk_text}"
            )},
            {"role": "user", "content": f"Concept: '{concept}' (level: {familiarity}). Choose the best-fitting template."},
        ]
        sel = self._client.structured_complete(messages, D3Selection, reasoning_effort="medium")
        from app.agents.d3.registry import TEMPLATES
        if sel.template_id not in TEMPLATES:
            # Root logger defaults to WARNING (no logging.basicConfig() anywhere in the
            # app) -- logger.info() here would be silently swallowed, so this must be a
            # warning to actually surface a fallback that otherwise looks identical to a
            # deliberate bar_chart pick.
            logger.warning(
                "D3TemplateRouter: model chose unknown template_id=%r for concept=%r -- falling back to bar_chart",
                sel.template_id, concept,
            )
            sel = D3Selection(
                template_id="bar_chart",
                reasoning=f"Fallback: model chose unknown template id {sel.template_id!r}.",
            )
        return sel
