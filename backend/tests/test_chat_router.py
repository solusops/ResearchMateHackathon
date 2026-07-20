from fastapi.testclient import TestClient

from app.main import app
import app.routers.chat as chat_router
from app.services.recommendation_service import RecommendationService


def test_recommend_papers_uses_query_seed(monkeypatch):
    seen: dict[str, str] = {}

    class EmptyGraph:
        def list_nodes(self, project_id: str):
            return []

    async def fake_fetch_top_papers(query: str, n: int = 5):
        seen["query"] = query
        return [{
            "title": "A useful paper",
            "authors": "Ada Lovelace",
            "year": 2026,
            "cited_by": 12,
            "url": "https://example.com/paper",
        }]

    class FakeClient:
        def structured_complete(self, messages, output_model, **kwargs):
            return output_model(search_query="recommend research papers on attention")

    monkeypatch.setattr(chat_router, "get_graph_manager", lambda: EmptyGraph())
    monkeypatch.setattr(chat_router, "fetch_top_papers", fake_fetch_top_papers)
    monkeypatch.setattr(chat_router, "RecommendationService", lambda fetcher: RecommendationService(
        fetcher=fetcher,
        client=FakeClient(),
    ))

    response = TestClient(app).post(
        "/chat/recommend",
        json={"project_id": "project-1", "query": "recommend research papers on attention"},
    )

    assert response.status_code == 200
    assert seen["query"] == "recommend research papers on attention"
    assert response.json()[0]["title"] == "A useful paper"


def test_recommend_papers_uses_citation_graph_context_and_reasons(monkeypatch):
    seen: dict[str, str] = {}

    class EmptyGraph:
        def list_nodes(self, project_id: str):
            return []

    class FakeCitationGraphService:
        def load(self, project_id: str):
            from app.services.citation_graph import CitationGraph, CitationGraphNode

            return CitationGraph(
                project_id=project_id,
                nodes=[
                    CitationGraphNode(
                        id="paper:adam",
                        type="paper",
                        label="Adam: A Method for Stochastic Optimization",
                        title="Adam: A Method for Stochastic Optimization",
                        status="owned",
                        source_file_ids=["paper1"],
                        confidence=0.9,
                    ),
                    CitationGraphNode(
                        id="method:attention",
                        type="method",
                        label="Attention",
                        title="Attention",
                        status="connector",
                        source_file_ids=["paper1", "paper2"],
                        confidence=0.8,
                    )
                ],
                edges=[],
            )

    async def fake_fetch_top_papers(query: str, n: int = 5):
        seen["query"] = query
        return [{
            "title": "AdamW and beyond",
            "authors": "Ada Lovelace",
            "year": 2026,
            "cited_by": 42,
            "url": "https://example.com/adamw",
        }]

    class FakeClient:
        def structured_complete(self, messages, output_model, **kwargs):
            return output_model(search_query="Adam: A Method for Stochastic Optimization attention optimization")

    monkeypatch.setattr(chat_router, "get_graph_manager", lambda: EmptyGraph())
    monkeypatch.setattr(chat_router, "CitationGraphService", FakeCitationGraphService)
    monkeypatch.setattr(chat_router, "fetch_top_papers", fake_fetch_top_papers)
    monkeypatch.setattr(chat_router, "RecommendationService", lambda fetcher: RecommendationService(
        fetcher=fetcher,
        client=FakeClient(),
    ))

    response = TestClient(app).post(
        "/chat/recommend",
        json={"project_id": "project-1", "query": "recommend papers I might like"},
    )

    assert response.status_code == 200
    assert "Adam: A Method for Stochastic Optimization" in seen["query"]
    body = response.json()
    assert body[0]["why_recommended"]
    assert "Citation Graph" in body[0]["based_on"]


def test_recommend_papers_uses_llm_shaped_memory_query(monkeypatch):
    seen: dict[str, str] = {}

    class EmptyGraph:
        def list_nodes(self, project_id: str):
            class Node:
                label = "Transformer Alignment"
                depth = 0
            return [Node()]

    class FakeCitationGraphService:
        def load(self, project_id: str):
            from app.services.citation_graph import CitationGraph, CitationGraphNode

            return CitationGraph(
                project_id=project_id,
                nodes=[
                    CitationGraphNode(
                        id="paper:attention",
                        type="paper",
                        label="Attention Is All You Need",
                        title="Attention Is All You Need",
                        status="owned",
                        confidence=0.9,
                    )
                ],
                edges=[],
            )

    class FakeMemory:
        async def query_prior_knowledge(self, query: str, project_id: str, mode: str = "project"):
            return "Student prefers mechanistic interpretability papers with strong empirical sections."

    class FakeAgentControl:
        def compose_for_agent(self, project_id: str, agent_id: str):
            return "Prioritize papers that bridge alignment and transformer internals."

    class FakeClient:
        def structured_complete(self, messages, output_model, **kwargs):
            prompt = "\n".join(message["content"] for message in messages)
            assert "mechanistic interpretability" in prompt
            assert "Prioritize papers" in prompt
            assert "Attention Is All You Need" in prompt
            return output_model(search_query="mechanistic interpretability transformer alignment empirical")

    async def fake_fetch_top_papers(query: str, n: int = 5):
        seen["query"] = query
        return [{
            "title": "Transformer Circuits for Alignment",
            "authors": "Ada Lovelace",
            "year": 2026,
            "cited_by": 42,
            "url": "https://example.com/transformer-circuits",
        }]

    monkeypatch.setattr(chat_router, "get_graph_manager", lambda: EmptyGraph())
    monkeypatch.setattr(chat_router, "CitationGraphService", FakeCitationGraphService)
    monkeypatch.setattr(chat_router, "fetch_top_papers", fake_fetch_top_papers)
    monkeypatch.setattr(chat_router, "RecommendationService", lambda fetcher: RecommendationService(
        fetcher=fetcher,
        memory=FakeMemory(),
        agent_control=FakeAgentControl(),
        client=FakeClient(),
    ))

    response = TestClient(app).post(
        "/chat/recommend",
        json={"project_id": "project-1", "query": ""},
    )

    assert response.status_code == 200
    assert seen["query"] == "mechanistic interpretability transformer alignment empirical"
    assert "Cognee memory" in response.json()[0]["based_on"]
    assert "Project profile" in response.json()[0]["based_on"]
