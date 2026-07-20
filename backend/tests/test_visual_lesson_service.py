import pytest

from app.schemas.visual_lesson import AttentionLessonDraft, EvidenceBundle, EvidenceClaim, EvidenceSource, VisualizationRequest
from app.services.visual_lesson_service import VisualLessonService
from app.services.visual_lesson_store import VisualLessonStore


class FakeEvidence:
    async def resolve(self, project_id, request):
        return EvidenceBundle(
            sources=[EvidenceSource(
                source_id="builtin:vaswani-2017", origin="builtin", title="Attention Is All You Need", authority="canonical"
            )],
            claims=[EvidenceClaim(
                claim_id="canonical", text="Attention definition", claim_type="standard_definition",
                support_level="canonical", source_ids=["builtin:vaswani-2017"],
            )],
            warnings=["web unavailable"],
        )


class FakeAgent:
    def route(self, prompt, selection_text):
        return "attention" if "attention" in prompt else "legacy"

    def plan_with_review(self, request, bundle, profile_context=""):
        return AttentionLessonDraft(
            title="Attention Laboratory",
            interpretation="A deterministic lesson.",
            tokens=["The", "model", "reads", "papers"],
            assumptions=["Illustrative values."],
            teaching_steps=[str(i) for i in range(7)],
            claim_ids=["canonical"],
        ), ["critic unavailable"]


@pytest.mark.asyncio
async def test_attention_service_emits_progress_and_persists_verified_lesson(tmp_path):
    stages = []

    async def progress(stage, message):
        stages.append(stage)

    service = VisualLessonService(
        agent=FakeAgent(),
        evidence=FakeEvidence(),
        store=VisualLessonStore(root=tmp_path),
        profile_loader=lambda project_id, prompt: "",
    )
    request = VisualizationRequest(request_id="r-1", prompt="visualize attention")

    ready = await service.generate_attention("project-1", request, progress=progress)

    assert ready.result_kind == "lesson"
    assert ready.lesson_id
    assert ready.lesson.compiled.assertions_passed is True
    assert stages == ["searching_project", "searching_web", "resolving_evidence", "planning", "reviewing_plan", "compiling", "saving"]
    assert service.load_payload("project-1", ready.lesson_id).spec.prompt == "visualize attention"


@pytest.mark.asyncio
async def test_route_is_executed_without_blocking_the_event_loop(tmp_path):
    service = VisualLessonService(agent=FakeAgent(), store=VisualLessonStore(root=tmp_path))

    assert await service.route(VisualizationRequest(request_id="r", prompt="attention")) == "attention"
    assert await service.route(VisualizationRequest(request_id="r", prompt="pendulum")) == "legacy"
