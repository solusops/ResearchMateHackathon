import pytest
import os

os.environ.setdefault("CEREBRAS_API_KEY", "test-key")
import app.websockets.handlers as handlers


class _FakeToolResult:
    def __init__(self, payload):
        self._payload = payload

    def model_dump(self):
        return self._payload


class _FakeTutor:
    def __init__(self):
        self.flashcard_calls = []
        self.quiz_calls = []

    def generate_flashcards(self, label, chunks, intention):
        self.flashcard_calls.append((label, chunks, intention))
        return _FakeToolResult({"cards": []})

    def generate_quiz(self, label, chunks, intention):
        self.quiz_calls.append((label, chunks, intention))
        return _FakeToolResult({"questions": []})


class _FakeConnectionManager:
    def __init__(self):
        self.sent = []

    async def send(self, project_id, event_type, payload):
        self.sent.append((project_id, event_type, payload))


class _FakeCache:
    def __init__(self):
        self._store = {}

    def make_key(self, *parts):
        return "|".join(str(p) for p in parts)

    def get(self, key):
        return self._store.get(key)

    def put(self, key, value):
        self._store[key] = value


@pytest.mark.asyncio
async def test_flashcards_request_uses_topic_and_whole_project(monkeypatch):
    calls = []
    tutor = _FakeTutor()

    async def fake_get_chunks(project_id, query, n=5, chunk_type=None, document_ids=None):
        calls.append({
            "project_id": project_id,
            "query": query,
            "chunk_type": chunk_type,
            "document_ids": document_ids,
        })
        return [{"text": "attention chunk", "document_id": "paper-a"}]

    monkeypatch.setattr(handlers, "_get_chunks", fake_get_chunks)
    monkeypatch.setattr(handlers, "_get_tutor", lambda: tutor)
    monkeypatch.setattr(handlers, "_cm", _FakeConnectionManager())
    monkeypatch.setattr(handlers, "_cache", _FakeCache())

    await handlers.handle_event("project-1", "FLASHCARDS_REQUEST", {
        "node_id": "old-node",
        "node_label": "old node label",
        "topic": "attention mechanisms",
        "intention": "graduate",
    })

    assert calls[0]["query"] == "attention mechanisms"
    assert calls[0]["chunk_type"] == "question"
    assert calls[0]["document_ids"] is None
    assert tutor.flashcard_calls[0][0] == "attention mechanisms"


@pytest.mark.asyncio
async def test_quiz_request_uses_topic_and_whole_project(monkeypatch):
    calls = []
    tutor = _FakeTutor()

    async def fake_get_chunks(project_id, query, n=5, chunk_type=None, document_ids=None):
        calls.append({
            "project_id": project_id,
            "query": query,
            "chunk_type": chunk_type,
            "document_ids": document_ids,
        })
        return [{"text": "transformer chunk", "document_id": "paper-b"}]

    monkeypatch.setattr(handlers, "_get_chunks", fake_get_chunks)
    monkeypatch.setattr(handlers, "_get_tutor", lambda: tutor)
    monkeypatch.setattr(handlers, "_cm", _FakeConnectionManager())
    monkeypatch.setattr(handlers, "_cache", _FakeCache())

    await handlers.handle_event("project-1", "QUIZ_REQUEST", {
        "node_id": "old-node",
        "node_label": "old node label",
        "topic": "transformers",
        "intention": "graduate",
    })

    assert calls[0]["query"] == "transformers"
    assert calls[0]["chunk_type"] == "question"
    assert calls[0]["document_ids"] is None
    assert tutor.quiz_calls[0][0] == "transformers"


@pytest.mark.asyncio
async def test_tool_requests_require_explicit_topic(monkeypatch):
    tutor = _FakeTutor()
    cm = _FakeConnectionManager()

    async def fake_get_chunks(*args, **kwargs):
        raise AssertionError("retrieval should not run without an explicit topic")

    monkeypatch.setattr(handlers, "_get_chunks", fake_get_chunks)
    monkeypatch.setattr(handlers, "_get_tutor", lambda: tutor)
    monkeypatch.setattr(handlers, "_cm", cm)
    monkeypatch.setattr(handlers, "_cache", _FakeCache())

    await handlers.handle_event("project-1", "FLASHCARDS_REQUEST", {
        "node_id": "old-node",
        "node_label": "old node label",
        "intention": "graduate",
    })
    await handlers.handle_event("project-1", "QUIZ_REQUEST", {
        "node_id": "old-node",
        "node_label": "old node label",
        "intention": "graduate",
    })

    assert [event for _, event, _ in cm.sent] == ["ERROR", "ERROR"]
    assert tutor.flashcard_calls == []
    assert tutor.quiz_calls == []


