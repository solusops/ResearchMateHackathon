from __future__ import annotations

import logging

from app.schemas.visual_lesson import EvidenceClaim, EvidenceSource, VisualizationRequest
from app.services.visual_evidence import VisualEvidenceResolver, _clean


logger = logging.getLogger(__name__)

CANONICAL_THERMO_SOURCES = [
    EvidenceSource(
        source_id="builtin:openstax-ideal-gas",
        origin="builtin",
        title="OpenStax University Physics, Volume 2 — The Ideal Gas Law",
        url="https://openstax.org/books/university-physics-volume-2/pages/2-1-molecular-model-of-an-ideal-gas",
        excerpt="Canonical reference metadata for the ideal-gas equation and macroscopic gas state variables.",
        authority="canonical",
    ),
    EvidenceSource(
        source_id="builtin:openstax-first-law",
        origin="builtin",
        title="OpenStax University Physics, Volume 2 — The First Law of Thermodynamics",
        url="https://openstax.org/books/university-physics-volume-2/pages/3-3-first-law-of-thermodynamics",
        excerpt="Canonical reference metadata for heat, work, internal energy, and standard quasistatic processes.",
        authority="canonical",
    ),
]


class ThermodynamicsEvidenceResolver:
    def __init__(self, base: VisualEvidenceResolver | None = None) -> None:
        self.base = base or VisualEvidenceResolver()

    async def resolve(self, project_id: str, request: VisualizationRequest) -> tuple[list[EvidenceSource], list[EvidenceClaim], list[str]]:
        prompt = request.prompt.lower()
        explicit_context = any(term in prompt for term in ("paper", "selected", "according to", "figure", "reported"))
        sources = self.base._selection_sources(request) if explicit_context else []
        warnings: list[str] = []
        if explicit_context and request.project_context_enabled:
            try:
                rows = await self.base._project_search(
                    project_id,
                    [_clean(request.prompt), "piston ideal gas pressure volume work heat"],
                    request.active_document_ids,
                )
                sources.extend(self.base._candidate_sources(rows, "project")[:4])
                logger.info("Thermodynamics evidence contextual search request=%s rows=%d", request.request_id, len(rows))
            except Exception:
                warnings.append("Project thermodynamics context was unavailable; canonical equations were used.")
        else:
            logger.info("Thermodynamics evidence canonical-only request=%s", request.request_id)
        sources.extend(CANONICAL_THERMO_SOURCES)
        claims = [
            EvidenceClaim(
                claim_id="thermo-ideal-gas",
                text="The simulated equilibrium states satisfy the ideal-gas law PV = nRT.",
                claim_type="standard_definition",
                support_level="canonical",
                source_ids=["builtin:openstax-ideal-gas"],
            ),
            EvidenceClaim(
                claim_id="thermo-first-law",
                text="The sign convention is ΔU = Q − W_by, where positive W_by is work done by the gas.",
                claim_type="standard_definition",
                support_level="canonical",
                source_ids=["builtin:openstax-first-law"],
            ),
            EvidenceClaim(claim_id="thermo-isothermal", text="For an ideal gas in an isothermal process, temperature and internal energy remain constant.", claim_type="standard_definition", support_level="canonical", source_ids=["builtin:openstax-first-law"]),
            EvidenceClaim(claim_id="thermo-adiabatic", text="For a reversible adiabatic ideal-gas process, Q = 0 and PV^γ remains constant.", claim_type="standard_definition", support_level="canonical", source_ids=["builtin:openstax-first-law"]),
            EvidenceClaim(claim_id="thermo-isobaric", text="An isobaric process keeps pressure constant while boundary work equals P(V − V₁).", claim_type="standard_definition", support_level="canonical", source_ids=["builtin:openstax-first-law"]),
            EvidenceClaim(claim_id="thermo-isochoric", text="An isochoric process keeps volume constant, so boundary work is zero.", claim_type="standard_definition", support_level="canonical", source_ids=["builtin:openstax-first-law"]),
            EvidenceClaim(
                claim_id="thermo-particle-cue",
                text="Particle motion, color, and density are qualitative visual cues rather than a molecular-dynamics calculation.",
                claim_type="illustrative_choice",
                support_level="illustrative",
                source_ids=[],
            ),
        ]
        return sources, claims, warnings
