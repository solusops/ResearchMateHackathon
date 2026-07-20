import pytest

from app.schemas.visual_lesson import VisualizationReadyPayload
from app.websockets import handlers


class FakeConnectionManager:
    def __init__(self):
        self.sent = []

    async def send(self, project_id, event_type, payload):
        self.sent.append((project_id, event_type, payload))


class FakeLessonService:
    def __init__(self):
        self.request = None

    async def route(self, request):
        self.request = request
        return "attention"

    async def generate_attention(self, project_id, request, progress=None):
        await progress("searching_project", "Searching project")
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="lesson",
            lesson_id="a" * 64,
            lesson=None,
        )


@pytest.mark.asyncio
async def test_visualization_request_forwards_all_selection_context(monkeypatch):
    cm = FakeConnectionManager()
    service = FakeLessonService()
    monkeypatch.setattr(handlers, "_cm", cm)
    monkeypatch.setattr(handlers, "_get_visual_lesson_service", lambda: service)
    monkeypatch.setattr(handlers, "_session_all_doc_ids", lambda project_id: _async_value(["doc-1"]))

    await handlers.handle_event("project-1", "VISUALIZATION_REQUEST", {
        "request_id": "request-1",
        "prompt": "visualize attention",
        "intention": "graduate",
        "selection_text": "selected equation",
        "surrounding_context": "surrounding section",
        "selection_snippets": [{"page_number": 4, "text": "selected equation", "boxes": []}],
        "selection_image_base64": "abc123",
    })

    assert service.request.selection_text == "selected equation"
    assert service.request.surrounding_context == "surrounding section"
    assert service.request.selection_image_base64 == "abc123"
    assert service.request.active_document_ids == ["doc-1"]
    assert [event for _, event, _ in cm.sent] == [
        "VISUALIZATION_PROGRESS",
        "VISUALIZATION_PROGRESS",
        "VISUALIZATION_READY",
    ]


async def _async_value(value):
    return value
