import pytest

from app.schemas.visual_lesson import EvidenceBox, SelectionSnippet, VisualizationRequest
from app.services.visual_evidence import VisualEvidenceResolver


@pytest.mark.asyncio
async def test_selection_is_preserved_ahead_of_project_and_web_sources():
    async def project_search(project_id, queries, document_ids):
        return [{"text": "Queries are compared with keys before softmax.", "source": "paper.pdf", "document_id": "doc-1"}]

    async def web_search(query):
        return [{"title": "Official attention notes", "url": "https://example.edu/attention", "content": "Scaled attention divides logits by the square root of the key dimension."}]

    request = VisualizationRequest(
        request_id="req-1",
        prompt="visualize attention",
        selection_text="Attention maps a query and a set of key-value pairs to an output.",
        selection_snippets=[SelectionSnippet(page_number=3, text="Attention maps a query", boxes=[EvidenceBox(page=3, x=0.1, y=0.2, w=0.3, h=0.1)])],
    )
    bundle = await VisualEvidenceResolver(
        project_search=project_search,
        web_search=web_search,
        web_available=True,
    ).resolve("project-1", request)

    assert bundle.sources[0].origin == "selection"
    assert bundle.sources[0].page_number == 3
    assert bundle.sources[0].anchor in request.selection_text
    assert any(source.origin == "project" for source in bundle.sources)
    assert any(source.origin == "web" for source in bundle.sources)
    assert bundle.live_research_used is True


@pytest.mark.asyncio
async def test_no_web_key_uses_canonical_builtin_without_declining():
    async def project_search(project_id, queries, document_ids):
        return []

    bundle = await VisualEvidenceResolver(
        project_search=project_search,
        web_available=False,
    ).resolve(
        "project-1",
        VisualizationRequest(request_id="req-1", prompt="visualize attention"),
    )

    assert any(source.source_id == "builtin:vaswani-2017" for source in bundle.sources)
    assert any("Live web research was unavailable" in warning for warning in bundle.warnings)
    assert all(claim.support_level in {"canonical", "illustrative", "missing", "direct"} for claim in bundle.claims)


@pytest.mark.asyncio
async def test_duplicate_candidates_and_nonliteral_anchors_are_not_emitted():
    async def project_search(project_id, queries, document_ids):
        row = {"text": "Softmax normalizes each attention score row.", "source": "paper.pdf", "document_id": "doc-1"}
        return [row, row]

    bundle = await VisualEvidenceResolver(
        project_search=project_search,
        web_available=False,
    ).resolve(
        "project-1",
        VisualizationRequest(request_id="req-1", prompt="visualize attention"),
    )

    project_sources = [source for source in bundle.sources if source.origin == "project"]
    assert len(project_sources) == 1
    assert project_sources[0].anchor in project_sources[0].excerpt
