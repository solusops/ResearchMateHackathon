from __future__ import annotations
from typing import Any, Iterator, List
from pydantic import BaseModel
from app.schemas.graph import HTML5VisualPayload
from app.agents.d3.registry import TEMPLATES
from app.agents.d3.router import D3TemplateRouter
from app.agents.d3.extractor import D3DataExtractor


def _iter_string_leaves(obj: Any) -> Iterator[str]:
    if isinstance(obj, BaseModel):
        for v in obj.__dict__.values():
            yield from _iter_string_leaves(v)
    elif isinstance(obj, (list, tuple)):
        for v in obj:
            yield from _iter_string_leaves(v)
    elif isinstance(obj, str):
        yield obj


def _looks_grounded(data: BaseModel, chunk_text: str) -> bool:
    """D3 chart data has no anchor concept (unlike formula/text_ref/shell, which
    self-check a verbatim source substring) -- this is the closest honest signal:
    true only if at least one distinctive label the model produced actually
    appears verbatim in the source chunks.

    Two deliberate filters against false positives (a fabricated chart getting
    mislabeled as source-grounded by coincidence):
    - Short strings (< 6 chars) are excluded -- too likely to appear by chance.
    - Purely numeric strings (years, counts: "2010", "1990") are excluded even if
      long enough -- these are exactly the kind of value a synthesized chart is
      most likely to share with unrelated real content by pure coincidence (a
      fabricated "2010" data point "matching" an unrelated year mentioned
      elsewhere in the source proves nothing about whether the chart itself is
      grounded).
    """
    if not chunk_text:
        return False
    for value in _iter_string_leaves(data):
        candidate = value.strip()
        if len(candidate) < 6:
            continue
        if candidate.replace(".", "", 1).replace("-", "", 1).isdigit():
            continue
        if candidate in chunk_text:
            return True
    return False


class D3Engine:
    def __init__(self, router=None, extractor=None) -> None:
        self._router = router or D3TemplateRouter()
        self._extractor = extractor or D3DataExtractor()

    def generate(self, concept: str, chunks: List[dict], familiarity: str) -> HTML5VisualPayload:
        sel = self._router.select(concept, chunks, familiarity)
        template = TEMPLATES[sel.template_id]
        data = self._extractor.fill(template, concept, chunks, familiarity)
        html = template.render(data)
        chunk_text = "\n\n".join(c.get("text", "") for c in chunks)
        source = "paper" if _looks_grounded(data, chunk_text) else "model_knowledge"
        return HTML5VisualPayload(
            html_code=html, animation_type="graph", explanation=f"{template.title}: {concept}.", source=source
        )
