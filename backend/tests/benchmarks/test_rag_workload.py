"""Tests for the repeatable RAG observability workload: corpus/manifest
integrity, deterministic seeded ordering, the summarizer's percentile/
stratification math, and an end-to-end run of `run_workload()` against an
isolated in-memory Chroma collection (same isolation pattern as
`tests/observability/test_rag_spans.py`).
"""

from __future__ import annotations

import json
import os

os.environ.setdefault("CEREBRAS_API_KEY", "test-key")

import asyncio

import chromadb
import pytest

from app.benchmarks.rag_observability import manifest as manifest_mod
from app.benchmarks.rag_observability import runner as runner_mod
from app.benchmarks.rag_observability import summarize as summarize_mod
from app.benchmarks.rag_observability.corpus import (
    CorpusIntegrityError,
    QueryLabel,
    QuerySet,
    load_corpus,
    load_query_set,
)
from app.observability import bootstrap
from app.observability.config import ObservabilityConfig


# --- corpus / query-set fixtures --------------------------------------------


def test_real_corpus_loads_and_hashes_verify():
    corpus = load_corpus()
    assert 8 <= len(corpus.documents) <= 10
    assert corpus.version == "v1"
    ids = [d.document_id for d in corpus.documents]
    assert len(ids) == len(set(ids)), "document_ids must be unique"


def test_real_query_set_loads_and_covers_six_categories():
    query_set = load_query_set()
    assert 10 <= len(query_set.queries) <= 12
    categories = {q.category for q in query_set.queries}
    assert categories == {
        "direct_lookup",
        "section_boundary",
        "multi_chunk_synthesis",
        "multi_document_comparison",
        "methodology",
        "citation_sensitive",
    }
    query_ids = [q.query_id for q in query_set.queries]
    assert len(query_ids) == len(set(query_ids))


def test_every_expected_document_id_exists_in_the_corpus():
    corpus = load_corpus()
    query_set = load_query_set()
    known_ids = {d.document_id for d in corpus.documents}
    for label in query_set.queries:
        for doc_id in label.expected_documents:
            assert doc_id in known_ids, f"{label.query_id} references unknown document {doc_id!r}"


def test_corpus_integrity_error_on_tampered_bytes(tmp_path):
    import hashlib

    doc_path = tmp_path / "doc.txt"
    doc_path.write_text("original text", encoding="utf-8")
    manifest_path = tmp_path / "corpus.v1.json"
    manifest_path.write_text(
        json.dumps(
            {
                "corpus_version": "v1",
                "section_headers": ["Abstract"],
                "documents": [
                    {
                        "document_id": "doc-a",
                        "title": "t",
                        "topic": "x",
                        "file": "doc.txt",
                        "sha256": hashlib.sha256(b"original text").hexdigest(),
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    # Load once successfully, then tamper and confirm the mismatch is caught.
    load_corpus(manifest_path)
    doc_path.write_text("tampered text", encoding="utf-8")
    with pytest.raises(CorpusIntegrityError):
        load_corpus(manifest_path)


# --- seeded order -------------------------------------------------


def test_seeded_order_is_deterministic_for_the_same_seed():
    query_set = load_query_set()
    order_a = runner_mod.seeded_order(list(query_set.queries), seed=7)
    order_b = runner_mod.seeded_order(list(query_set.queries), seed=7)
    assert [q.query_id for q in order_a] == [q.query_id for q in order_b]


def test_seeded_order_is_a_permutation_not_a_subset():
    query_set = load_query_set()
    order = runner_mod.seeded_order(list(query_set.queries), seed=3)
    assert {q.query_id for q in order} == {q.query_id for q in query_set.queries}


def test_different_seeds_can_produce_different_orders():
    query_set = load_query_set()
    order_a = [q.query_id for q in runner_mod.seeded_order(list(query_set.queries), seed=1)]
    order_b = [q.query_id for q in runner_mod.seeded_order(list(query_set.queries), seed=2)]
    assert order_a != order_b


# --- manifest -------------------------------------------------


def test_build_manifest_captures_reproducibility_fields():
    corpus = load_corpus()
    query_set = load_query_set()
    manifest = manifest_mod.build_manifest(
        run_id="run-1",
        experiment_id="exp-1",
        pipeline_version="rag-naive-v1",
        smoke=True,
        seed=42,
        warm_repetitions=2,
        cold_query_count=0,
        created_at="2026-01-01T00:00:00Z",
        corpus=corpus,
        query_set=query_set,
    )
    assert manifest.run_id == "run-1"
    assert manifest.pipeline_version == "rag-naive-v1"
    assert manifest.smoke is True
    assert manifest.corpus_document_count == len(corpus.documents)
    assert manifest.query_count == len(query_set.queries)
    assert manifest.chroma_version == chromadb.__version__
    # git_commit is best-effort -- may be None outside a git checkout, but
    # inside this repo's worktree it should resolve to a real hash.
    assert manifest.git_commit is None or len(manifest.git_commit) == 40
    # cache_state_semantics is a self-documenting caveat so a reader of just
    # the JSON artifact (not the source) can't misread cache_state="cold" as
    # a true process-cold-start measurement.
    assert "same-process proxy" in manifest.cache_state_semantics
    assert "cold" in manifest.cache_state_semantics


def test_write_manifest_round_trips_through_json(tmp_path):
    corpus = load_corpus()
    query_set = load_query_set()
    manifest = manifest_mod.build_manifest(
        run_id="run-2",
        experiment_id="exp-2",
        pipeline_version="rag-naive-v1",
        smoke=False,
        seed=1,
        warm_repetitions=10,
        cold_query_count=3,
        created_at="2026-01-01T00:00:00Z",
        corpus=corpus,
        query_set=query_set,
    )
    path = tmp_path / "manifest.json"
    manifest_mod.write_manifest(manifest, path)
    loaded = json.loads(path.read_text(encoding="utf-8"))
    assert loaded["run_id"] == "run-2"
    assert loaded["cold_query_count"] == 3


# --- summarize (unit, synthetic rows) --------------------------------------


def _op_row(*, trace_id, pipeline_version, category, cache_state, retrieval_ms, status="success"):
    return {
        "operation": "rag.benchmark_query",
        "status": "success",
        "trace_id": trace_id,
        "stage_durations_ms": {
            "retrieval_ms": retrieval_ms,
            "embedding.query": retrieval_ms * 0.4,
            "chroma.vector_search": retrieval_ms * 0.5,
        },
        "retrieval": {"status": status, "candidates": [], "empty_result": False, "retrieval_error": False, "error_type": None},
        "experiment": {
            "pipeline_version": pipeline_version,
            "query_category": category,
            "cache_state": cache_state,
        },
    }


def _quality_row(*, trace_id, document_hit, reciprocal_rank):
    return {
        "trace_id": trace_id,
        "document_hit": document_hit,
        "section_hit": None,
        "reciprocal_rank": reciprocal_rank,
        "citation_validity": None,
        "empty_result": False,
        "retrieval_error": False,
    }


def test_summarize_keeps_cold_and_warm_strata_separate():
    op_rows = [
        _op_row(trace_id="t1", pipeline_version="rag-naive-v1", category="direct_lookup", cache_state="cold", retrieval_ms=100.0),
        _op_row(trace_id="t2", pipeline_version="rag-naive-v1", category="direct_lookup", cache_state="warm", retrieval_ms=10.0),
    ]
    quality_rows = [
        _quality_row(trace_id="t1", document_hit=True, reciprocal_rank=1.0),
        _quality_row(trace_id="t2", document_hit=True, reciprocal_rank=1.0),
    ]
    summary = summarize_mod.summarize_run(op_rows, quality_rows)
    assert set(summary["cache_states"].keys()) == {"cold", "warm"}
    cold_ms = summary["cache_states"]["cold"]["rag-naive-v1"]["overall"]["operational"]["retrieval_ms"]["p50"]
    warm_ms = summary["cache_states"]["warm"]["rag-naive-v1"]["overall"]["operational"]["retrieval_ms"]["p50"]
    assert cold_ms == 100.0
    assert warm_ms == 10.0


def test_summarize_percentiles_and_retrieval_stage_shares():
    op_rows = [
        _op_row(trace_id=f"t{i}", pipeline_version="rag-naive-v1", category="direct_lookup", cache_state="warm", retrieval_ms=ms)
        for i, ms in enumerate([10.0, 20.0, 30.0, 40.0])
    ]
    quality_rows = [_quality_row(trace_id=f"t{i}", document_hit=True, reciprocal_rank=1.0) for i in range(4)]
    summary = summarize_mod.summarize_run(op_rows, quality_rows)
    stratum = summary["cache_states"]["warm"]["rag-naive-v1"]["overall"]
    assert stratum["operational"]["retrieval_ms"]["max"] == 40.0
    assert stratum["operational"]["retrieval_ms"]["count"] == 4
    # retrieval-stage shares are per-request stage/parent, then aggregated --
    # for a fixed 0.4 embedding-share and 0.5 vector_search-share on every
    # row, the aggregate mean must reproduce that same fixed fraction exactly.
    assert stratum["retrieval_stage_shares"]["embedding.query"]["mean"] == pytest.approx(0.4)
    assert stratum["retrieval_stage_shares"]["chroma.vector_search"]["mean"] == pytest.approx(0.5)


def test_summarize_retrieval_outcome_counts_and_quality_rates():
    op_rows = [
        _op_row(trace_id="t1", pipeline_version="v1", category="methodology", cache_state="warm", retrieval_ms=5.0, status="success"),
        _op_row(trace_id="t2", pipeline_version="v1", category="methodology", cache_state="warm", retrieval_ms=5.0, status="success_empty"),
        _op_row(trace_id="t3", pipeline_version="v1", category="methodology", cache_state="warm", retrieval_ms=5.0, status="error_fallback"),
    ]
    quality_rows = [
        _quality_row(trace_id="t1", document_hit=True, reciprocal_rank=1.0),
        {**_quality_row(trace_id="t2", document_hit=False, reciprocal_rank=0.0), "empty_result": True},
        {**_quality_row(trace_id="t3", document_hit=False, reciprocal_rank=0.0), "retrieval_error": True},
    ]
    summary = summarize_mod.summarize_run(op_rows, quality_rows)
    stratum = summary["cache_states"]["warm"]["v1"]["overall"]
    assert stratum["retrieval_outcomes"]["counts"] == {
        "success": 1,
        "success_empty": 1,
        "error_fallback": 1,
        "unknown": 0,
    }
    assert stratum["quality"]["document_hit_rate"] == pytest.approx(1 / 3)
    assert stratum["quality"]["empty_result_rate"] == pytest.approx(1 / 3)
    assert stratum["quality"]["retrieval_error_rate"] == pytest.approx(1 / 3)


def test_summarize_by_category_breakdown_is_disjoint():
    op_rows = [
        _op_row(trace_id="t1", pipeline_version="v1", category="direct_lookup", cache_state="warm", retrieval_ms=10.0),
        _op_row(trace_id="t2", pipeline_version="v1", category="methodology", cache_state="warm", retrieval_ms=20.0),
    ]
    quality_rows = [
        _quality_row(trace_id="t1", document_hit=True, reciprocal_rank=1.0),
        _quality_row(trace_id="t2", document_hit=True, reciprocal_rank=1.0),
    ]
    summary = summarize_mod.summarize_run(op_rows, quality_rows)
    by_category = summary["cache_states"]["warm"]["v1"]["by_category"]
    assert set(by_category.keys()) == {"direct_lookup", "methodology"}
    assert by_category["direct_lookup"]["request_count"] == 1
    assert by_category["methodology"]["request_count"] == 1


# --- end-to-end run_workload() against an isolated Chroma collection -------


class _FakeEmbedder:
    def embed(self, texts: list[str]) -> list[list[float]]:
        return [[0.1, 0.0] for _ in texts]


@pytest.fixture
def isolated_db(monkeypatch):
    from chromadb.api.client import SharedSystemClient

    SharedSystemClient.clear_system_cache()
    monkeypatch.setattr(chromadb, "PersistentClient", lambda *a, **k: chromadb.EphemeralClient())
    from app.rag.chromadb_client import ChromaDBClient

    return ChromaDBClient(embedder=_FakeEmbedder())


def _local_config(tmp_path) -> ObservabilityConfig:
    return ObservabilityConfig(
        enabled=True,
        mode="local",
        otlp_endpoint="http://127.0.0.1:4318",
        signoz_ui_url="http://127.0.0.1:8080",
        artifact_root=tmp_path,
    )


@pytest.fixture(autouse=True)
def _shutdown_observability_after():
    yield
    bootstrap.shutdown_observability(timeout_seconds=2.0)


def test_run_workload_end_to_end_joins_trace_ids_and_separates_strata(tmp_path, isolated_db, monkeypatch):
    import app.websockets.handlers as handlers

    monkeypatch.setattr(handlers, "_get_db", lambda: isolated_db)
    bootstrap.initialize_observability(config=_local_config(tmp_path / "obs"))

    corpus = load_corpus()
    real_queries = load_query_set().queries
    query_set = QuerySet(version="v1", queries=list(real_queries[:2]))

    output_dir = tmp_path / "run"
    result = asyncio.run(
        runner_mod.run_workload(
            corpus=corpus,
            query_set=query_set,
            # Must be a registered pipeline version (Task 8 onward: this now
            # actually gates real retrieval behavior in `query_observed`, not
            # just an experiment-identity label) -- an arbitrary placeholder
            # string would (correctly) raise UnknownPipelineVersionError.
            pipeline_version="rag-naive-v1",
            run_id="test-run",
            experiment_id="test-exp",
            seed=1,
            top_k=3,
            warm_repetitions=2,
            cold_count=1,
            smoke=False,
            output_dir=output_dir,
        )
    )

    # 1 cold measured call + (2 queries * 2 warm reps) = 5 measured calls;
    # the 2 warm-up calls (one per query) are real but unmeasured/discarded.
    assert result["completed_measured_calls"] == 5
    assert result["queries_run"] == 2

    operational_rows = summarize_mod.load_jsonl(output_dir / "operational.jsonl")
    quality_rows = summarize_mod.load_jsonl(output_dir / "quality.jsonl")
    assert len(operational_rows) == 5
    assert len(quality_rows) == 5

    op_trace_ids = {r["trace_id"] for r in operational_rows}
    quality_trace_ids = {r["trace_id"] for r in quality_rows}
    assert op_trace_ids == quality_trace_ids
    assert all(tid for tid in op_trace_ids), "every measured call must carry a real trace_id"

    cache_states = {r["experiment"]["cache_state"] for r in operational_rows}
    assert cache_states == {"cold", "warm"}
    assert sum(1 for r in operational_rows if r["experiment"]["cache_state"] == "cold") == 1
    assert sum(1 for r in operational_rows if r["experiment"]["cache_state"] == "warm") == 4

    # The warm-up call is real (instrumented) but never lands in the measured
    # output files -- verify it went to the separate discard file instead.
    warmup_rows = summarize_mod.load_jsonl(output_dir / "_warmup_discard.jsonl")
    assert len(warmup_rows) == 2
    assert all(r["experiment"]["cache_state"] == "warmup" for r in warmup_rows)


def test_reset_and_ingest_corpus_is_idempotent(isolated_db):
    corpus = load_corpus()
    runner_mod.reset_and_ingest_corpus(isolated_db, corpus)
    first_count = isolated_db.collection_count("library")
    assert first_count > 0

    runner_mod.reset_and_ingest_corpus(isolated_db, corpus)
    second_count = isolated_db.collection_count("library")
    assert second_count == first_count, "re-running ingestion must not duplicate chunks"


def test_smoke_run_via_main_produces_marked_output(tmp_path, isolated_db, monkeypatch):
    import app.websockets.handlers as handlers

    monkeypatch.setattr(handlers, "_get_db", lambda: isolated_db)

    output_dir = tmp_path / "smoke-run"
    result = runner_mod.main(
        [
            "--smoke",
            "--pipeline",
            "rag-naive-v1",
            "--otel-mode",
            "local",
            "--run-id",
            "smoke-test-run",
            "--output-dir",
            str(output_dir),
        ]
    )

    assert result["summary"]["smoke"] is True
    assert result["completed_measured_calls"] == 4  # 2 queries * 2 smoke warm reps
    assert result["queries_run"] == 2

    manifest = json.loads((output_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["smoke"] is True
    assert manifest["pipeline_version"] == "rag-naive-v1"

    quality_rows = summarize_mod.load_jsonl(output_dir / "quality.jsonl")
    operational_rows = summarize_mod.load_jsonl(output_dir / "operational.jsonl")
    assert len(quality_rows) == 4
    assert len(operational_rows) == 4
    assert {r["trace_id"] for r in quality_rows} == {r["trace_id"] for r in operational_rows}

    summary = json.loads((output_dir / "summary.json").read_text(encoding="utf-8"))
    assert summary["smoke"] is True
    assert "cold" not in summary["cache_states"]  # smoke forces cold_count=0
    # cache_state_semantics is carried from manifest.json into summary.json
    # too, so a reader of summary.json alone still sees the caveat.
    assert "same-process proxy" in summary["cache_state_semantics"]
