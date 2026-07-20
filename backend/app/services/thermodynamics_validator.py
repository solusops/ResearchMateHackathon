from __future__ import annotations

import math

from app.schemas.visual_lesson import ThermodynamicsSpec
from app.services.thermodynamics_compiler import PROCESS_IDS, ThermodynamicsCompiler


class ThermodynamicsValidationError(ValueError):
    pass


class ThermodynamicsValidator:
    def __init__(self, compiler: ThermodynamicsCompiler) -> None:
        self.compiler = compiler

    def validate(self, spec: ThermodynamicsSpec) -> None:
        inputs = spec.inputs
        values = (
            inputs.moles,
            inputs.initial_pressure_pa,
            inputs.initial_temperature_k,
            inputs.initial_volume_m3,
            inputs.gamma,
            inputs.gas_constant,
        )
        if not all(math.isfinite(value) and value > 0 for value in values):
            raise ThermodynamicsValidationError("Thermodynamic inputs must be finite and positive")
        if spec.primary_process not in spec.process_ids or any(process_id not in PROCESS_IDS for process_id in spec.process_ids):
            raise ThermodynamicsValidationError("The requested thermodynamic process is unsupported")
        if not 0 <= spec.initial_sample_index <= 100:
            raise ThermodynamicsValidationError("The initial process sample is out of range")
        claim_ids = {claim.claim_id for claim in spec.evidence_claims}
        required = {"thermo-ideal-gas", "thermo-first-law", "thermo-particle-cue"}
        if not required <= claim_ids:
            raise ThermodynamicsValidationError("The thermodynamic visualization is missing required evidence disclosures")
        compiled = self.compiler.compile_spec(spec)
        if not compiled.assertions_passed or any(len(branch.samples) != 101 for branch in compiled.branches):
            raise ThermodynamicsValidationError("The thermodynamic compiler assertions failed")
