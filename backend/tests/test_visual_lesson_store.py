import json

import pytest

from app.schemas.visual_lesson import AttentionLessonDraft, EvidenceClaim, EvidenceSource
from app.services.attention_compiler import AttentionCompiler
from app.services.visual_lesson_store import LessonNotFoundError, LessonVersionError, VisualLessonStore


def _spec(project_id="project-1"):
    payload = AttentionCompiler().build_payload(
        project_id=project_id,
        prompt="visualize attention",
        draft=AttentionLessonDraft(
            title="Attention",
            interpretation="A deterministic lesson.",
            tokens=["The", "model", "reads", "papers"],
            assumptions=["Illustrative values."],
            teaching_steps=[str(i) for i in range(7)],
            claim_ids=["canonical"],
        ),
        evidence_sources=[EvidenceSource(
            source_id="builtin:vaswani-2017", origin="builtin", title="Attention Is All You Need", authority="canonical"
        )],
        evidence_claims=[EvidenceClaim(
            claim_id="canonical", text="Attention definition", claim_type="standard_definition",
            support_level="canonical", source_ids=["builtin:vaswani-2017"],
        )],
        warnings=[],
    )
    return payload.spec


def test_store_uses_content_hash_and_project_scoping(tmp_path):
    store = VisualLessonStore(root=tmp_path)
    spec = _spec()
    lesson_id = store.save(spec)

    assert len(lesson_id) == 64
    assert store.load("project-1", lesson_id) == spec
    with pytest.raises(LessonNotFoundError):
        store.load("project-2", lesson_id)


def test_store_rejects_unknown_schema_versions(tmp_path):
    store = VisualLessonStore(root=tmp_path)
    lesson_id = store.save(_spec())
    path = tmp_path / "project-1" / f"{lesson_id}.json"
    payload = json.loads(path.read_text(encoding="utf-8"))
    payload["version"] = "2.0"
    path.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(LessonVersionError):
        store.load("project-1", lesson_id)


def test_delete_project_removes_only_that_projects_lessons(tmp_path):
    store = VisualLessonStore(root=tmp_path)
    first = store.save(_spec("project-1"))
    second = store.save(_spec("project-2"))

    store.delete_project("project-1")

    with pytest.raises(LessonNotFoundError):
        store.load("project-1", first)
    assert store.load("project-2", second).project_id == "project-2"
