from fastapi.testclient import TestClient

from app.main import app
from app.services.citation_graph import CitationGraph, CitationGraphNode
import app.routers.citation_graph as citation_graph_router


def test_get_citation_graph_refreshes_when_project_has_files_but_cache_is_empty(monkeypatch):
    class Project:
        files = [object()]

    class ProjectService:
        def load(self, project_id: str):
            return Project()

    class FakeCitationGraphService:
        project_service = ProjectService()

        def load(self, project_id: str):
            return CitationGraph(project_id=project_id)

        async def refresh(self, project_id: str):
            return CitationGraph(
                project_id=project_id,
                nodes=[
                    CitationGraphNode(
                        id="paper:1",
                        type="paper",
                        label="Attention Is All You Need",
                        title="Attention Is All You Need",
                        status="owned",
                        source_file_ids=["1"],
                        confidence=1,
                    )
                ],
            )

    monkeypatch.setattr(citation_graph_router, "CitationGraphService", FakeCitationGraphService)

    response = TestClient(app).get("/api/citation-graph?project_id=p1")

    assert response.status_code == 200
    assert response.json()["nodes"][0]["label"] == "Attention Is All You Need"

