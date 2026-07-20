from __future__ import annotations
from typing import List, Optional
from pydantic import BaseModel
from app.agents.cerebras_client import CerebrasClient
from app.agents.d3.registry import D3Template


class D3DataExtractor:
    def __init__(self, client: Optional[CerebrasClient] = None) -> None:
        self._client = client or CerebrasClient()

    def fill(self, template: D3Template, concept: str, chunks: List[dict], familiarity: str) -> BaseModel:
        chunk_text = "\n\n".join(f"[{c.get('source','?')}]: {c['text']}" for c in chunks)[:3000]
        messages = [
            {"role": "system", "content": (
                "You provide data for a specific chart. Prefer real numbers, labels, and relationships "
                "found verbatim in the SOURCE MATERIAL below. If the source does not contain the data "
                "this chart needs, invent a plausible, representative illustrative example instead — do "
                f"not leave the data empty.\n\nCHART: {template.title} — {template.data_requirements}\n\n"
                f"SOURCE MATERIAL:\n{chunk_text}"
            )},
            {"role": "user", "content": f"Provide data for '{concept}' ({familiarity}) into the schema."},
        ]
        # Never declines -- the system prompt above asks the model to synthesize a
        # plausible illustrative example when the source lacks real data, rather
        # than leave the schema empty. D3Engine reports whether the result actually
        # came from the source via a separate grounding heuristic (see d3/engine.py).
        return self._client.structured_complete(messages, template.schema, reasoning_effort="medium")
