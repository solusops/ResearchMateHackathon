from app.agents.visual_lesson_agent import VisualLessonAgent
from app.schemas.visual_lesson import (
    AttentionLessonDraft,
    EvidenceBundle,
    EvidenceClaim,
    EvidenceSource,
    PlanCritique,
    VisualizationRequest,
)


class FakeClient:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def structured_complete(self, messages, output_model, **kwargs):
        self.calls.append((messages, output_model))
        return self.responses.pop(0)


def _bundle():
    return EvidenceBundle(
        sources=[EvidenceSource(
            source_id="builtin:vaswani-2017",
            origin="builtin",
            title="Attention Is All You Need",
            url="https://arxiv.org/abs/1706.03762",
            authority="canonical",
        )],
        claims=[EvidenceClaim(
            claim_id="qkv-projections",
            text="Queries, keys, and values are projections.",
            claim_type="standard_definition",
            support_level="canonical",
            source_ids=["builtin:vaswani-2017"],
        )],
    )


def _draft(title="Attention"):
    return AttentionLessonDraft(
        title=title,
        interpretation="Walk through scaled dot-product attention.",
        requested_variant="standard_self_attention",
        lesson_variant="standard_self_attention",
        tokens=["The", "model", "reads", "papers"],
        assumptions=["Values are illustrative."],
        teaching_steps=[str(i) for i in range(7)],
        claim_ids=["qkv-projections"],
    )


def test_capability_router_falls_back_deterministically():
    class BrokenClient:
        def structured_complete(self, *args, **kwargs):
            raise RuntimeError("offline")

    agent = VisualLessonAgent(client=BrokenClient())

    assert agent.route("show how tokens attend to one another", "") == "attention"
    assert agent.route("animate a pendulum", "") == "differential_equation"
    assert agent.route("summarize this abstract", "") == "legacy"


def test_plan_review_allows_only_one_revision():
    client = FakeClient([
        _draft("First draft"),
        PlanCritique(approved=False, feedback=["Make the illustrative assumption clearer"]),
        _draft("Revised draft"),
        PlanCritique(approved=False, feedback=["Still dense"]),
    ])
    agent = VisualLessonAgent(client=client)

    draft, warnings = agent.plan_with_review(
        VisualizationRequest(request_id="r", prompt="visualize attention"),
        _bundle(),
        profile_context="graduate reader",
    )

    assert draft.title == "Revised draft"
    assert len(client.calls) == 4
    assert any("remained critical" in warning for warning in warnings)


def test_unsupported_variant_is_disclosed_as_generic_fallback():
    client = FakeClient([
        _draft(),
        PlanCritique(approved=True),
    ])
    agent = VisualLessonAgent(client=client)

    draft, _ = agent.plan_with_review(
        VisualizationRequest(request_id="r", prompt="visualize grouped-query attention"),
        _bundle(),
    )

    assert draft.lesson_variant == "generic_fallback"
    assert "grouped-query" in draft.variant_notice.lower()
