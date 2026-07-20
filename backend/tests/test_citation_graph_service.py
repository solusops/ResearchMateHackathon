import pytest

from app.schemas.project import Project, ProjectFile
from app.services.citation_graph import CitationGraphService


class FakeProjectService:
    def __init__(self):
        self.project = Project(
            project_id="p1",
            name="Optimizers",
            created_at=1,
            updated_at=1,
            files=[
                ProjectFile(filename="1706.03762v7.pdf", file_id="attention"),
                ProjectFile(filename="1412.6980v9.pdf", file_id="adam"),
            ],
        )

    def load(self, project_id: str):
        return self.project if project_id == "p1" else None


@pytest.mark.asyncio
async def test_refresh_creates_title_labeled_uploaded_paper_nodes(tmp_path):
    service = CitationGraphService(
        root=str(tmp_path),
        project_service=FakeProjectService(),
        citation_fetcher=lambda paper: {"references": [], "error": None},
        metadata_resolver=lambda paper: None,
        text_loader=lambda project_id: [
            {
                "file_id": "attention",
                "filename": "1706.03762v7.pdf",
                "text": (
                    "Attention Is All You Need\n"
                    "Ashish Vaswani, Noam Shazeer\n\n"
                    "Abstract\nThe dominant sequence transduction models are based on recurrent networks.\n"
                    "1 Introduction\nWe train on the WMT 2014 English-German dataset and use Adam.\n"
                    "References\n[1] Diederik P. Kingma and Jimmy Ba. Adam: A Method for Stochastic Optimization. arXiv:1412.6980, 2015."
                ),
            },
            {
                "file_id": "adam",
                "filename": "1412.6980v9.pdf",
                "text": (
                    "Adam: A Method for Stochastic Optimization\n"
                    "Diederik P. Kingma, Jimmy Ba\n\n"
                    "Abstract\nWe introduce Adam, an algorithm for first-order gradient-based optimization.\n"
                    "1 Introduction\nAdam combines advantages of AdaGrad and RMSProp for stochastic optimization."
                ),
            },
        ],
    )

    graph = await service.refresh("p1")

    paper_nodes = [n for n in graph.nodes if n.type == "paper"]
    assert {n.id for n in paper_nodes} == {"paper:attention", "paper:adam"}
    assert {n.label for n in paper_nodes} == {
        "Attention Is All You Need",
        "Adam: A Method for Stochastic Optimization",
    }
    assert all(not n.label.endswith(".pdf") for n in paper_nodes)
    assert graph.nodes_by_id["paper:attention"].filename == "1706.03762v7.pdf"
    assert graph.nodes_by_id["paper:attention"].abstract.startswith("The dominant sequence")


@pytest.mark.asyncio
async def test_shared_concepts_do_not_create_connector_nodes_or_edges(tmp_path):
    service = CitationGraphService(
        root=str(tmp_path),
        project_service=FakeProjectService(),
        citation_fetcher=lambda paper: {"references": [], "error": None},
        metadata_resolver=lambda paper: None,
        text_loader=lambda project_id: [
            {
                "file_id": "attention",
                "filename": "attention.pdf",
                "text": "Attention Is All You Need\nAbstract\nWe use Adam and evaluate on WMT with BLEU.",
            },
            {
                "file_id": "adam",
                "filename": "adam.pdf",
                "text": "Adam: A Method for Stochastic Optimization\nAbstract\nAdam is an optimizer. CIFAR-10 is mentioned once.",
            },
        ],
    )

    graph = await service.refresh("p1")

    assert {n.type for n in graph.nodes} == {"paper"}
    assert graph.edges == []


@pytest.mark.asyncio
async def test_direct_citation_between_uploaded_papers_and_unmatched_references_are_metadata(tmp_path):
    async def fake_citation_fetcher(paper):
        if paper.arxiv_id == "1706.03762":
            return {
                "references": [
                    {"title": "Adam: A Method for Stochastic Optimization", "arxiv_id": "1412.6980", "year": 2015},
                    {"title": "Obscure Future Optimizer", "year": 2099},
                ],
                "error": None,
            }
        return {"references": [], "error": None}

    service = CitationGraphService(
        root=str(tmp_path),
        project_service=FakeProjectService(),
        citation_fetcher=fake_citation_fetcher,
        metadata_resolver=lambda paper: None,
        text_loader=lambda project_id: [
            {
                "file_id": "attention",
                "filename": "attention.pdf",
                "text": (
                    "Attention Is All You Need\nAbstract\nWe use Adam.\n"
                    "References\n[1] Adam: A Method for Stochastic Optimization. arXiv:1412.6980.\n"
                    "[2] Obscure Future Optimizer. Unknown Venue, 2099."
                ),
            },
            {
                "file_id": "adam",
                "filename": "adam.pdf",
                "text": "Adam: A Method for Stochastic Optimization\nAbstract\nWe introduce Adam.",
            },
        ],
    )

    graph = await service.refresh("p1")

    assert any(e.source == "paper:attention" and e.target == "paper:adam" and e.relation == "cites" for e in graph.edges)
    assert not any(n.type == "citation" for n in graph.nodes)
    attention = graph.nodes_by_id["paper:attention"]
    assert any("Obscure Future Optimizer" in ref for ref in attention.unmatched_references)
    assert graph.nodes_by_id["paper:attention"].metadata["cites"] == ["paper:adam"]
    assert graph.nodes_by_id["paper:adam"].metadata["cited_by_project"] == ["paper:attention"]


@pytest.mark.asyncio
async def test_citation_edges_are_not_created_from_pdf_references_without_verified_fetch(tmp_path):
    service = CitationGraphService(
        root=str(tmp_path),
        project_service=FakeProjectService(),
        citation_fetcher=lambda paper: {"references": [], "error": "Semantic Scholar unavailable"},
        metadata_resolver=lambda paper: None,
        text_loader=lambda project_id: [
            {
                "file_id": "attention",
                "filename": "attention.pdf",
                "text": (
                    "Attention Is All You Need\nAbstract\nWe use Adam.\n"
                    "References\n[1] Adam: A Method for Stochastic Optimization. arXiv:1412.6980.\n"
                ),
            },
            {
                "file_id": "adam",
                "filename": "adam.pdf",
                "text": "Adam: A Method for Stochastic Optimization\nAbstract\nWe introduce Adam.",
            },
        ],
    )

    graph = await service.refresh("p1")

    assert not any(edge.relation == "cites" for edge in graph.edges)
    assert any("Semantic Scholar unavailable" in warning for warning in graph.warnings)


@pytest.mark.asyncio
async def test_metadata_resolver_overrides_bad_pdf_title_for_arxiv_papers(tmp_path):
    service = CitationGraphService(
        root=str(tmp_path),
        project_service=FakeProjectService(),
        citation_fetcher=lambda paper: {"references": [], "error": None},
        metadata_resolver=lambda paper: {
            "title": "Attention Is All You Need",
            "authors": "Ashish Vaswani, Noam Shazeer",
            "abstract": "The Transformer paper.",
            "year": 2017,
        } if paper.arxiv_id == "1706.03762" else None,
        text_loader=lambda project_id: [
            {
                "file_id": "attention",
                "filename": "1706.03762v7.pdf",
                "text": "Provided proper attribution is provided, Google hereby grants permission to\nAttention Is All You Need",
            },
            {
                "file_id": "adam",
                "filename": "1412.6980v9.pdf",
                "text": "Adam: A Method for Stochastic Optimization",
            },
        ],
    )

    graph = await service.refresh("p1")

    assert graph.nodes_by_id["paper:attention"].title == "Attention Is All You Need"
    assert graph.nodes_by_id["paper:attention"].authors == "Ashish Vaswani, Noam Shazeer"


@pytest.mark.asyncio
async def test_verified_s2_match_without_local_reference_does_not_create_edge(tmp_path):
    service = CitationGraphService(
        root=str(tmp_path),
        project_service=FakeProjectService(),
        citation_fetcher=lambda paper: {
            "references": [{"title": "Adam: A Method for Stochastic Optimization", "arxiv_id": "1412.6980"}],
            "error": None,
        } if paper.arxiv_id == "1706.03762" else {"references": [], "error": None},
        metadata_resolver=lambda paper: None,
        text_loader=lambda project_id: [
            {
                "file_id": "attention",
                "filename": "1706.03762v7.pdf",
                "text": "Attention Is All You Need\nAbstract\nThis local PDF text has no Adam reference.",
            },
            {
                "file_id": "adam",
                "filename": "1412.6980v9.pdf",
                "text": "Adam: A Method for Stochastic Optimization\nAbstract\nWe introduce Adam.",
            },
        ],
    )

    graph = await service.refresh("p1")

    assert graph.edges == []
    assert "not found in extracted local references" in graph.nodes_by_id["paper:attention"].metadata["verified_unmatched_references"][0]["note"]


def test_empty_graph_for_fresh_project(tmp_path):
    service = CitationGraphService(root=str(tmp_path), project_service=FakeProjectService(), text_loader=lambda project_id: [], metadata_resolver=lambda paper: None)

    graph = service.load("p1")

    assert graph.project_id == "p1"
    assert graph.nodes == []
    assert graph.edges == []
