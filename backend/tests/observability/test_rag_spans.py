"""Span-tree shape tests for the instrumented RAG pipeline (Task 3, Step 7).

These assert on the *structure* of the emitted OTel span tree -- names and
parent/child relationships -- for the nested operation trees the plan
describes:

    rag.ingestion
    |-- pdf.page_extraction   (PDF ingestion only)
    |-- rag.chunking
    |-- embedding.batch
    `-- chroma.upsert

    rag.retrieval
    |-- embedding.query        (only when opened by _get_chunks())
    |-- chroma.collection_lookup
    |-- chroma.collection_count
    |-- chroma.vector_search
    `-- rag.result_prepare

They exercise the real product code (ingestion / retrieval), not a mock of
the observability layer, against an isolated in-memory Chroma collection and
a deterministic fake embedder -- the same isolation pattern the
characterization tests use. Local-mode telemetry captures real finished spans
via `bootstrap.get_captured_spans()`.
"""

from __future__ import annotations

import io
import os

os.environ.setdefault("CEREBRAS_API_KEY", "test-key")

import chromadb
import pytest

from app.observability import bootstrap
from app.observability.config import ObservabilityConfig


@pytest.fixture(autouse=True)
def _shutdown_after():
    yield
    bootstrap.shutdown_observability(timeout_seconds=2.0)


def _local_config(tmp_path) -> ObservabilityConfig:
    return ObservabilityConfig(
        enabled=True,
        mode="local",
        otlp_endpoint="http://127.0.0.1:4318",
        signoz_ui_url="http://127.0.0.1:8080",
        artifact_root=tmp_path,
    )


class _FakeEmbedder:
    def embed(self, texts: list[str]) -> list[list[float]]:
        return [[0.1, 0.0] for _ in texts]


@pytest.fixture
def isolated_db(monkeypatch):
    # chromadb.EphemeralClient() shares one process-wide backing store (its
    # SharedSystemClient identifier is hardcoded to "ephemeral"), so without
    # clearing the cache, collections created by other test files using the
    # same collection name (e.g. "library") would leak into this test.
    from chromadb.api.client import SharedSystemClient

    SharedSystemClient.clear_system_cache()
    monkeypatch.setattr(
        chromadb, "PersistentClient", lambda *a, **k: chromadb.EphemeralClient()
    )
    from app.rag.chromadb_client import ChromaDBClient

    return ChromaDBClient(embedder=_FakeEmbedder())


def _children_names(spans, parent_name: str) -> list[str]:
    """Direct child span names (by OTel parent/context span_id) of the first
    span in `spans` named `parent_name`."""
    parent = next(s for s in spans if s.name == parent_name)
    parent_span_id = parent.context.span_id
    return sorted(
        s.name for s in spans if s.parent is not None and s.parent.span_id == parent_span_id
    )


# --- rag.ingestion tree -------------------------------------------------


def test_ingest_text_span_tree(tmp_path, isolated_db):
    bootstrap.initialize_observability(config=_local_config(tmp_path))
    from app.rag.ingestion import ingest_text

    ingest_text(
        "Sentence one about alpha. " * 60, "sample.txt",
        collection="ingest-span-test", db=isolated_db,
    )

    spans = bootstrap.get_captured_spans()
    names = {s.name for s in spans}
    assert {"rag.ingestion", "rag.chunking", "embedding.batch", "chroma.upsert"} <= names

    assert _children_names(spans, "rag.ingestion") == sorted(
        ["rag.chunking", "embedding.batch", "chroma.upsert"]
    )


def test_ingest_empty_text_span_tree_has_no_chunking_children(tmp_path, isolated_db):
    """An empty document short-circuits before chunking has anything to do --
    rag.ingestion is still emitted (with a success_empty terminal status), but
    it has no embedding.batch/chroma.upsert children since nothing was upserted."""
    bootstrap.initialize_observability(config=_local_config(tmp_path))
    from app.rag.ingestion import ingest_text

    ingest_text("", "empty.txt", collection="ingest-span-empty", db=isolated_db)

    spans = bootstrap.get_captured_spans()
    names = {s.name for s in spans}
    assert "rag.ingestion" in names
    assert "rag.chunking" in names
    assert "embedding.batch" not in names
    assert "chroma.upsert" not in names


def test_ingest_file_pdf_span_tree_includes_page_extraction(tmp_path, isolated_db):
    bootstrap.initialize_observability(config=_local_config(tmp_path))
    from pypdf import PdfWriter

    from app.rag.ingestion import ingest_file

    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    file_bytes = buf.getvalue()

    ingest_file(
        file_bytes, "doc.pdf", collection="ingest-span-pdf",
        db=isolated_db, skip_if_indexed=False,
    )

    spans = bootstrap.get_captured_spans()
    child_names = _children_names(spans, "rag.ingestion")
    assert "pdf.page_extraction" in child_names
    # rag.chunking still fires even though the blank page extracts no text --
    # it is the chunker's job (not ingestion's) to decide there is nothing to
    # chunk, so embedding.batch/chroma.upsert are legitimately absent here.
    assert "rag.chunking" in child_names


# --- rag.retrieval tree --------------------------------------------------


def test_query_observed_span_tree_nests_under_an_open_rag_retrieval(tmp_path, isolated_db):
    bootstrap.initialize_observability(config=_local_config(tmp_path))
    isolated_db.upsert(
        "library-span-test",
        ["alpha doc"],
        [{"source": "paper-a", "project_id": "proj-1"}],
        ["a"],
    )
    q = isolated_db.embedder.embed(["x"])[0]

    from app.observability.operation import observe_operation

    with observe_operation("rag.retrieval", subsystem="retrieval"):
        isolated_db.query_observed(
            "library-span-test", q, n_results=1, where={"project_id": "proj-1"}
        )

    spans = bootstrap.get_captured_spans()
    assert _children_names(spans, "rag.retrieval") == sorted(
        [
            "chroma.collection_lookup",
            "chroma.collection_count",
            "chroma.vector_search",
            "rag.result_prepare",
        ]
    )


async def test_get_chunks_span_tree_includes_embedding_query(tmp_path, isolated_db, monkeypatch):
    bootstrap.initialize_observability(config=_local_config(tmp_path))
    import app.websockets.handlers as handlers

    isolated_db.upsert(
        "library",
        ["alpha doc"],
        [{"source": "paper-a", "project_id": "proj-1"}],
        ["a"],
    )
    monkeypatch.setattr(handlers, "_get_db", lambda: isolated_db)

    await handlers._get_chunks("proj-1", "find alpha", n=1)

    spans = bootstrap.get_captured_spans()
    names = {s.name for s in spans}
    assert "rag.retrieval" in names
    assert _children_names(spans, "rag.retrieval") == sorted(
        [
            "embedding.query",
            "chroma.collection_lookup",
            "chroma.collection_count",
            "chroma.vector_search",
            "rag.result_prepare",
        ]
    )
    # rag.retrieval itself is the root here -- _get_chunks() opens it directly,
    # with no ambient rag.request in this narrow unit test.
    retrieval_span = next(s for s in spans if s.name == "rag.retrieval")
    assert retrieval_span.parent is None


def test_missing_collection_retrieval_span_tree_has_no_downstream_children(tmp_path, isolated_db):
    """A collection-lookup failure must short-circuit before vector_search /
    result_prepare ever open -- the whole point of preserving retrieval_error
    as a distinct cause (Step 4) is that the failure is visible at the stage
    that actually failed, not smeared across every stage."""
    bootstrap.initialize_observability(config=_local_config(tmp_path))
    q = isolated_db.embedder.embed(["x"])[0]

    from app.observability.operation import observe_operation

    with observe_operation("rag.retrieval", subsystem="retrieval"):
        isolated_db.query_observed("never-created", q, n_results=1)

    spans = bootstrap.get_captured_spans()
    child_names = _children_names(spans, "rag.retrieval")
    assert child_names == ["chroma.collection_lookup"]

    lookup_span = next(s for s in spans if s.name == "chroma.collection_lookup")
    assert lookup_span.attributes["status"] == "error"
