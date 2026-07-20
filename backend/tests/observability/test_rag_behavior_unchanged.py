"""Characterization safety-net for the RAG pipeline (Task 3, Steps 1-2).

These tests snapshot the *current* product behavior of the naive RAG pipeline
(`rag-naive-v1`) BEFORE any instrumentation is added, and must keep passing
byte-for-byte AFTER instrumentation. They assert on exact returned text,
metadata, and ordering -- never on spans or observations. If instrumentation
ever changes a returned value, ordering, or the empty/fallback shape, one of
these fails.

Isolation: `chromadb.PersistentClient` is redirected to an in-memory
`EphemeralClient` and a deterministic fake embedder is injected, so ordering is
a pure function of the fixture data (no dependency on the real ONNX MiniLM
model or the user's on-disk Chroma store).
"""

from __future__ import annotations

import os

os.environ.setdefault("CEREBRAS_API_KEY", "test-key")

import chromadb
import pytest

from app.rag.chunker import chunk_text
from app.rag.ingestion import ingest_text


# --- Deterministic fixtures -------------------------------------------------

# Exact query/document embeddings, chosen so L2 ordering is unambiguous:
#   query [0.1, 0.0]  ->  alpha (dist .01) < beta (dist .81) < gamma (dist 8.41)
_VECTORS: dict[str, list[float]] = {
    "doc alpha vectors": [0.0, 0.0],
    "doc beta matrices": [1.0, 0.0],
    "doc gamma tensors": [3.0, 0.0],
    "find alpha": [0.1, 0.0],
    "nothing matches this": [50.0, 50.0],
}


class _FakeEmbedder:
    """Deterministic embedder: exact string -> fixed vector."""

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [list(_VECTORS.get(t, [9.0, 9.0])) for t in texts]


@pytest.fixture
def isolated_db(monkeypatch):
    """A ChromaDBClient backed by an in-memory client + deterministic embedder.

    ``chromadb.EphemeralClient()`` shares one process-wide backing store
    (its ``SharedSystemClient`` identifier is hardcoded to the literal string
    ``"ephemeral"`` -- see chromadb's own source), so collections created by
    one test are otherwise visible to every other test in the same pytest
    session that also uses ``EphemeralClient()``, even across files. Clearing
    the shared-system cache before each test forces a genuinely fresh backing
    store so collection names (e.g. "library") can't leak data between tests.
    """
    from chromadb.api.client import SharedSystemClient

    SharedSystemClient.clear_system_cache()
    monkeypatch.setattr(
        chromadb, "PersistentClient", lambda *a, **k: chromadb.EphemeralClient()
    )
    from app.rag.chromadb_client import ChromaDBClient

    return ChromaDBClient(embedder=_FakeEmbedder())


def _seed(db, collection: str, project_id: str = "proj-1") -> None:
    documents = ["doc alpha vectors", "doc beta matrices", "doc gamma tensors"]
    metadatas = [
        {"source": "paper-a", "chunk_index": 0, "type": "content", "project_id": project_id},
        {"source": "paper-b", "chunk_index": 1, "type": "content", "project_id": project_id},
        {"source": "paper-c", "chunk_index": 2, "type": "content", "project_id": project_id},
    ]
    ids = ["a0", "b1", "c2"]
    db.upsert(collection, documents, metadatas, ids)


# --- 1. Successful retrieval preserves text, metadata, and order ------------


def test_successful_retrieval_returns_ordered_flattened_dicts(isolated_db):
    _seed(isolated_db, "library")
    q = isolated_db.embedder.embed(["find alpha"])[0]

    out = isolated_db.query("library", q, n_results=3, where={"project_id": "proj-1"})

    assert [c["text"] for c in out] == [
        "doc alpha vectors",
        "doc beta matrices",
        "doc gamma tensors",
    ]
    # metadata is flattened into the same dict alongside "text"
    assert out[0] == {
        "text": "doc alpha vectors",
        "source": "paper-a",
        "chunk_index": 0,
        "type": "content",
        "project_id": "proj-1",
    }
    assert [c["source"] for c in out] == ["paper-a", "paper-b", "paper-c"]


# --- 2. Legitimate empty retrieval (collection exists, filter matches none) --


def test_legitimate_empty_retrieval_returns_empty_list(isolated_db):
    _seed(isolated_db, "library")
    q = isolated_db.embedder.embed(["nothing matches this"])[0]

    out = isolated_db.query(
        "library", q, n_results=3, where={"project_id": "does-not-exist"}
    )

    assert out == []


# --- 3. Missing-collection fallback returns empty list (never raises) --------


def test_missing_collection_fallback_returns_empty_list(isolated_db):
    q = isolated_db.embedder.embed(["find alpha"])[0]

    # "never-created" was never upserted -> get_collection raises internally ->
    # the product contract is a plain [] fallback, not an exception.
    out = isolated_db.query("never-created", q, n_results=3)

    assert out == []


# --- 4. Ingestion chunk count matches the chunker exactly -------------------


def test_ingest_text_returns_exact_chunk_count(isolated_db):
    text = ("Sentence one about alpha. " * 40) + ("Sentence two about beta. " * 40)
    expected_chunks = chunk_text(text)

    count = ingest_text(text, "sample.txt", collection="ingest-test", db=isolated_db)

    assert count == len(expected_chunks)
    assert count > 0
    # And the collection now physically holds exactly that many chunks.
    assert isolated_db.collection_count("ingest-test") == len(expected_chunks)


def test_ingest_empty_text_returns_zero(isolated_db):
    assert ingest_text("", "empty.txt", collection="ingest-empty", db=isolated_db) == 0


# --- 5. Representative _get_chunks() output ---------------------------------


async def test_get_chunks_representative_output(isolated_db, monkeypatch):
    import app.websockets.handlers as handlers

    _seed(isolated_db, "library", project_id="proj-1")
    monkeypatch.setattr(handlers, "_get_db", lambda: isolated_db)

    out = await handlers._get_chunks("proj-1", "find alpha", n=3)

    assert [c["text"] for c in out] == [
        "doc alpha vectors",
        "doc beta matrices",
        "doc gamma tensors",
    ]
    assert out[0]["source"] == "paper-a"
    assert out[0]["project_id"] == "proj-1"


async def test_get_chunks_scopes_by_project_id(isolated_db, monkeypatch):
    import app.websockets.handlers as handlers

    _seed(isolated_db, "library", project_id="proj-1")
    monkeypatch.setattr(handlers, "_get_db", lambda: isolated_db)

    # A different project sees none of proj-1's chunks.
    out = await handlers._get_chunks("other-proj", "find alpha", n=3)

    assert out == []
