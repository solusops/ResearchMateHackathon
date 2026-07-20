from app.schemas.graph import HTML5VisualPayload
from app.services.visualization_service import VisualizationService


class _CalledOrRaise:
    """Fake engine base: records calls, or raises if it must never be called."""

    def __init__(self, marker: str, should_raise: bool = False):
        self.marker = marker
        self.should_raise = should_raise
        self.calls = []

    def _payload(self, animation_type="2d_text"):
        return HTML5VisualPayload(
            html_code="<html></html>",
            animation_type=animation_type,
            explanation=self.marker,
        )


class FakeRouter:
    def __init__(self, decision=None):
        self.decision = decision
        self.calls = []

    def classify(self, selection_text, card_markdown, chunks, familiarity):
        self.calls.append((selection_text, card_markdown, chunks, familiarity))
        return self.decision


class FakeFormula(_CalledOrRaise):
    def __init__(self):
        super().__init__("FAKE_FORMULA")

    def generate(self, concept, chunks, familiarity):
        self.calls.append((concept, chunks, familiarity))
        if self.should_raise:
            raise AssertionError("formula engine should not have been called")
        return self._payload("formula")


class FakeTextRef(_CalledOrRaise):
    def __init__(self):
        super().__init__("FAKE_TEXT_REF")

    def generate(self, concept, chunks, familiarity, web_results=None):
        self.calls.append((concept, chunks, familiarity, web_results))
        if self.should_raise:
            raise AssertionError("text_ref engine should not have been called")
        return self._payload("2d_text")


class FakeD3(_CalledOrRaise):
    def __init__(self):
        super().__init__("FAKE_D3")

    def generate(self, concept, chunks, familiarity):
        self.calls.append((concept, chunks, familiarity))
        if self.should_raise:
            raise AssertionError("d3 engine should not have been called")
        return self._payload("graph")


class FakeShell(_CalledOrRaise):
    def __init__(self):
        super().__init__("FAKE_SHELL")

    def generate(self, concept, kind, chunks, familiarity):
        self.calls.append((concept, kind, chunks, familiarity))
        if self.should_raise:
            raise AssertionError("shell engine should not have been called")
        return self._payload(kind)


def _make_service(router=None):
    return VisualizationService(
        router=router or FakeRouter(),
        formula=FakeFormula(),
        text_ref=FakeTextRef(),
        d3=FakeD3(),
        shell=FakeShell(),
    )


_CHUNKS = [{"source": "s", "text": "some grounded text"}]


def test_generate_formula_routes_to_formula_engine():
    service = _make_service()
    out = service.generate("E=mc^2", "formula", "graduate", chunks=_CHUNKS)
    assert out.explanation == "FAKE_FORMULA"
    assert service.formula.calls == [("E=mc^2", _CHUNKS, "graduate")]
    assert service.text_ref.calls == []
    assert service.d3.calls == []
    assert service.shell.calls == []


def test_generate_2d_text_routes_to_text_ref_engine_with_web_results():
    service = _make_service()
    web_results = [{"title": "t", "url": "u"}]
    out = service.generate(
        "some concept", "2d_text", "graduate", chunks=_CHUNKS, web_results=web_results
    )
    assert out.explanation == "FAKE_TEXT_REF"
    assert service.text_ref.calls == [("some concept", _CHUNKS, "graduate", web_results)]
    assert service.formula.calls == []
    assert service.d3.calls == []
    assert service.shell.calls == []


def test_generate_graph_routes_to_d3_engine():
    service = _make_service()
    out = service.generate("GDP over time", "graph", "graduate", chunks=_CHUNKS)
    assert out.explanation == "FAKE_D3"
    assert service.d3.calls == [("GDP over time", _CHUNKS, "graduate")]
    assert service.formula.calls == []
    assert service.text_ref.calls == []
    assert service.shell.calls == []


def test_generate_3d_routes_to_shell_engine_with_kind_3d():
    service = _make_service()
    out = service.generate("a molecule", "3d", "graduate", chunks=_CHUNKS)
    assert out.explanation == "FAKE_SHELL"
    assert service.shell.calls == [("a molecule", "3d", _CHUNKS, "graduate")]
    assert service.formula.calls == []
    assert service.text_ref.calls == []
    assert service.d3.calls == []


def test_generate_2d_anim_routes_to_shell_engine_with_kind_2d_anim():
    service = _make_service()
    out = service.generate("a mechanism", "2d_anim", "graduate", chunks=_CHUNKS)
    assert out.explanation == "FAKE_SHELL"
    assert service.shell.calls == [("a mechanism", "2d_anim", _CHUNKS, "graduate")]
    assert service.formula.calls == []
    assert service.text_ref.calls == []
    assert service.d3.calls == []


def test_generate_unrecognized_modality_returns_decline_card_without_calling_any_engine():
    """The router itself never produces an unrecognized modality (ModalityDecision.modality
    is a closed 5-value Literal) -- this only covers a defensive fallback for a bad string
    passed directly to generate()."""
    service = VisualizationService(
        router=FakeRouter(),
        formula=FakeFormula(),
        text_ref=FakeTextRef(),
        d3=FakeD3(),
        shell=FakeShell(),
    )
    for engine in (service.formula, service.text_ref, service.d3, service.shell):
        engine.should_raise = True

    out = service.generate("pure philosophy", "not_a_real_modality", "graduate", chunks=_CHUNKS)

    assert out.animation_type == "2d_text"
    assert "better discussed in chat" in out.html_code
    assert service.formula.calls == []
    assert service.text_ref.calls == []
    assert service.d3.calls == []
    assert service.shell.calls == []


def test_generate_never_declines_on_empty_chunks_still_dispatches_to_engine():
    """generate() must never hard-decline on empty chunks -- the student already asked for
    a visual, so it dispatches to the matching engine regardless, which handles empty/weak
    chunks itself by synthesizing (see FormulaEngine/TextRefEngine/D3Engine/ShellVisualEngine)."""
    for modality, engine_attr in (
        ("formula", "formula"),
        ("2d_text", "text_ref"),
        ("graph", "d3"),
        ("3d", "shell"),
        ("2d_anim", "shell"),
    ):
        service = _make_service()
        out = service.generate("no source concept", modality, "graduate", chunks=[])
        assert getattr(service, engine_attr).calls, f"{modality} should have dispatched to {engine_attr}"
        assert out.explanation in ("FAKE_FORMULA", "FAKE_TEXT_REF", "FAKE_D3", "FAKE_SHELL")

    # Also confirm chunks=None dispatches the same way as chunks=[].
    service = _make_service()
    out = service.generate("no source concept", "formula", "graduate", chunks=None)
    assert service.formula.calls
    assert out.explanation == "FAKE_FORMULA"


def test_classify_delegates_to_router():
    from app.agents.modality_router import ModalityDecision

    decision = ModalityDecision(modality="formula", reasoning="has an equation")
    router = FakeRouter(decision=decision)
    service = _make_service(router=router)

    out = service.classify("selected text", "# card markdown", _CHUNKS, "graduate")

    assert out is decision
    assert router.calls == [("selected text", "# card markdown", _CHUNKS, "graduate")]
