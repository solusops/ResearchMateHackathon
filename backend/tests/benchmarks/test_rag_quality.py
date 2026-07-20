"""Step 2 (TDD): failing-first tests for the labelled quality-scoring functions.

Adapted from the task-4 brief's example tests to this module's actual shapes:
real retrieval candidates carry `document_id` + `chunk_index` (not the brief's
placeholder `document_ref`/`page` -- this corpus uses text "sections", not PDF
pages, per the plan preamble's "sections are more meaningful than pages for
synthetic text docs" allowance), and `QueryLabel`/`RetrievalOutcome` are the
project's real dataclasses/pydantic models, not brief placeholders.
"""

from __future__ import annotations

from app.benchmarks.rag_observability.corpus import QueryLabel
from app.benchmarks.rag_observability.quality import score_outcome, score_retrieval
from app.observability.contracts import RetrievalOutcome


def _label(**overrides) -> QueryLabel:
    defaults = dict(
        query_id="q-test",
        category="direct_lookup",
        question="does not matter for scoring",
        expected_documents=["paper-a"],
        expected_sections=["2. Method"],
        answerability="answerable",
        citation_required=False,
    )
    defaults.update(overrides)
    return QueryLabel(**defaults)


# --- score_retrieval: ranked candidate metadata -----------------------------


def test_quality_uses_ranked_candidate_metadata():
    label = _label(expected_documents=["paper-a"], expected_sections=[])
    result = score_retrieval(
        label,
        [
            {"document_id": "paper-b", "chunk_index": 0},
            {"document_id": "paper-a", "chunk_index": 4},
        ],
    )
    assert result.document_hit is True
    # No expected_sections on the label -> section_hit is not applicable, not a
    # false negative; it must not silently read as False-because-no-match.
    assert result.section_hit is None
    assert result.reciprocal_rank == 0.5


def test_document_miss_gives_zero_reciprocal_rank_and_no_hit():
    label = _label(expected_documents=["paper-a"], expected_sections=[])
    result = score_retrieval(
        label,
        [
            {"document_id": "paper-b", "chunk_index": 0},
            {"document_id": "paper-c", "chunk_index": 1},
        ],
    )
    assert result.document_hit is False
    assert result.reciprocal_rank == 0.0


def test_reciprocal_rank_uses_first_relevant_document_rank_only():
    label = _label(expected_documents=["paper-a"], expected_sections=[])
    result = score_retrieval(
        label,
        [
            {"document_id": "paper-a", "chunk_index": 0},
            {"document_id": "paper-a", "chunk_index": 1},
        ],
    )
    assert result.reciprocal_rank == 1.0


def test_section_hit_only_counts_among_expected_document_candidates():
    """A candidate from an unrelated document that happens to carry the right
    section-shaped chunk index must never count as a section hit -- section
    relevance is only meaningful once the document itself is relevant."""
    label = _label(expected_documents=["attn-transformers"], expected_sections=["2. Method"])
    result = score_retrieval(
        label,
        [
            # chunk_index 7 is a "2. Method" chunk in attn-transformers per the
            # real corpus (verified in test_corpus_section_map below), but this
            # candidate is from a different document.
            {"document_id": "cnn-imageclass", "chunk_index": 7},
            {"document_id": "attn-transformers", "chunk_index": 9},  # "3. Results"
        ],
    )
    assert result.document_hit is True
    assert result.section_hit is False


def test_section_hit_true_when_expected_document_and_section_both_match():
    label = _label(expected_documents=["attn-transformers"], expected_sections=["2. Method"])
    result = score_retrieval(
        label,
        [{"document_id": "attn-transformers", "chunk_index": 7}],  # "2. Method"
    )
    assert result.document_hit is True
    assert result.section_hit is True


# --- score_outcome: error vs. empty are never conflated ---------------------


def test_error_is_not_scored_as_empty_relevance_failure():
    label = _label()
    result = score_outcome(label, RetrievalOutcome.failure("vector_search_failed"))
    assert result.retrieval_error is True
    assert result.empty_result is False
    assert result.document_hit is False
    assert result.reciprocal_rank == 0.0


def test_legitimate_empty_result_is_not_scored_as_an_error():
    label = _label()
    result = score_outcome(label, RetrievalOutcome.success([]))
    assert result.empty_result is True
    assert result.retrieval_error is False
    assert result.document_hit is False


def test_successful_outcome_delegates_to_score_retrieval():
    label = _label(expected_documents=["paper-a"], expected_sections=[])
    outcome = RetrievalOutcome.success(
        [{"document_id": "paper-a", "chunk_index": 0, "text": "irrelevant"}]
    )
    result = score_outcome(label, outcome)
    assert result.document_hit is True
    assert result.empty_result is False
    assert result.retrieval_error is False


# --- citation_validity: only meaningful for citation-required labels --------


def test_citation_validity_not_applicable_when_not_required():
    label = _label(citation_required=False)
    outcome = RetrievalOutcome.success([{"document_id": "paper-a", "chunk_index": 0}])
    result = score_outcome(label, outcome)
    assert result.citation_validity is None


def test_citation_validity_true_when_answerable_and_grounded():
    label = _label(citation_required=True, answerability="answerable", expected_documents=["paper-a"])
    outcome = RetrievalOutcome.success([{"document_id": "paper-a", "chunk_index": 0}])
    result = score_outcome(label, outcome)
    assert result.citation_validity is True


def test_citation_validity_false_when_answerable_but_nothing_grounded_it():
    label = _label(citation_required=True, answerability="answerable", expected_documents=["paper-a"])
    outcome = RetrievalOutcome.success([{"document_id": "paper-z", "chunk_index": 0}])
    result = score_outcome(label, outcome)
    assert result.citation_validity is False


def test_citation_validity_true_when_unanswerable_and_correctly_empty():
    """An unanswerable, citation-required query is answered *correctly* by
    finding nothing to cite -- a fabricated citation would be the failure."""
    label = _label(citation_required=True, answerability="unanswerable", expected_documents=[])
    outcome = RetrievalOutcome.success([])
    result = score_outcome(label, outcome)
    assert result.citation_validity is True


def test_citation_validity_false_when_unanswerable_but_something_matched():
    """A false-positive grounding on a deliberately unanswerable query -- the
    real-world equivalent of the system fabricating a citation that shouldn't
    exist."""
    label = _label(citation_required=True, answerability="unanswerable", expected_documents=[])
    outcome = RetrievalOutcome.success([{"document_id": "paper-a", "chunk_index": 0}])
    result = score_outcome(label, outcome)
    assert result.citation_validity is False
