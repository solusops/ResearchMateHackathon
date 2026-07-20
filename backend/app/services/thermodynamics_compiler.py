from __future__ import annotations

import math
import re

from app.schemas.visual_lesson import (
    CompiledThermodynamics,
    ThermodynamicInputs,
    ThermodynamicProcessBranch,
    ThermodynamicSample,
    ThermodynamicsSpec,
)


R_GAS = 8.314462618
PROCESS_IDS = ("isothermal", "adiabatic", "isobaric", "isochoric")


class ThermodynamicsCompilationError(ValueError):
    pass


class ThermodynamicsCompiler:
    @staticmethod
    def parse_prompt(prompt: str) -> tuple[ThermodynamicInputs, str, int, list[str]]:
        text = prompt.lower().replace("°", "")
        warnings: list[str] = []

        def number(pattern: str) -> float | None:
            match = re.search(pattern, text)
            return float(match.group(1)) if match else None

        moles = number(r"(\d+(?:\.\d+)?)\s*(?:mol|mole)s?\b") or 1.0
        temperature = number(r"(\d+(?:\.\d+)?)\s*k\b") or 300.0
        gamma = number(r"(?:gamma|γ)\s*[:=]?\s*(\d+(?:\.\d+)?)") or 1.4
        pressure = None
        pressure_match = re.search(r"(\d+(?:\.\d+)?)\s*(mpa|kpa|pa|bar|atm)\b", text)
        if pressure_match:
            value = float(pressure_match.group(1))
            unit = pressure_match.group(2)
            pressure = value * {"pa": 1.0, "kpa": 1_000.0, "mpa": 1_000_000.0, "bar": 100_000.0, "atm": 101_325.0}[unit]
        volume = None
        volume_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:l|liter|litre|liters|litres|m3|m\^3)\b", text)
        if volume_match:
            value = float(volume_match.group(1))
            unit_text = volume_match.group(0)
            volume = value if "m3" in unit_text or "m^3" in unit_text else value / 1_000.0

        if not 0.01 <= moles <= 100:
            raise ThermodynamicsCompilationError("Amount of gas must be between 0.01 and 100 mol")
        if not 50 <= temperature <= 5_000:
            raise ThermodynamicsCompilationError("Initial temperature must be between 50 K and 5000 K")
        if not 1.01 <= gamma <= 2.0:
            raise ThermodynamicsCompilationError("Heat-capacity ratio gamma must be between 1.01 and 2.0")
        if pressure is None and volume is None:
            pressure = 101_325.0
            volume = moles * R_GAS * temperature / pressure
            warnings.append("No initial gas state was supplied; the visualization uses 1 atm, 300 K, and 1 mol unless otherwise specified.")
        elif pressure is None:
            if volume is None or not 1e-5 <= volume <= 10:
                raise ThermodynamicsCompilationError("Initial volume must be between 0.01 L and 10 m³")
            pressure = moles * R_GAS * temperature / volume
        else:
            if not 1_000 <= pressure <= 100_000_000:
                raise ThermodynamicsCompilationError("Initial pressure must be between 1 kPa and 100 MPa")
            derived_volume = moles * R_GAS * temperature / pressure
            if volume is not None and abs(volume - derived_volume) / derived_volume > 0.02:
                warnings.append("The supplied P, V, T, and n were inconsistent; volume was derived from PV = nRT.")
            volume = derived_volume

        if "adiabatic" in text or "no heat" in text or "insulated" in text:
            primary = "adiabatic"
        elif "isobaric" in text or "constant pressure" in text:
            primary = "isobaric"
        elif "isochoric" in text or "constant volume" in text or "rigid container" in text:
            primary = "isochoric"
        else:
            primary = "isothermal"

        if primary == "isochoric":
            initial_sample = 20 if any(term in text for term in ("cool", "decrease temperature")) else 80
        elif any(term in text for term in ("expand", "expansion", "increase volume")):
            initial_sample = 90
        else:
            initial_sample = 25

        return (
            ThermodynamicInputs(
                moles=moles,
                initial_pressure_pa=pressure,
                initial_temperature_k=temperature,
                initial_volume_m3=volume,
                gamma=gamma,
                gas_constant=R_GAS,
            ),
            primary,
            initial_sample,
            warnings,
        )

    @staticmethod
    def _sample(inputs: ThermodynamicInputs, process_id: str, index: int) -> ThermodynamicSample:
        control = 0.5 + index * 0.01
        n, r_gas, gamma = inputs.moles, inputs.gas_constant, inputs.gamma
        p1, v1, t1 = inputs.initial_pressure_pa, inputs.initial_volume_m3, inputs.initial_temperature_k
        cv = r_gas / (gamma - 1.0)
        if process_id == "isothermal":
            volume = v1 * control
            temperature = t1
            pressure = p1 / control
            work = n * r_gas * t1 * math.log(control)
            delta_u = 0.0
            heat = work
        elif process_id == "adiabatic":
            volume = v1 * control
            temperature = t1 * control ** (1.0 - gamma)
            pressure = p1 * control ** (-gamma)
            work = (p1 * v1 - pressure * volume) / (gamma - 1.0)
            delta_u = -work
            heat = 0.0
        elif process_id == "isobaric":
            volume = v1 * control
            pressure = p1
            temperature = t1 * control
            work = pressure * (volume - v1)
            delta_u = n * cv * (temperature - t1)
            heat = delta_u + work
        elif process_id == "isochoric":
            volume = v1
            temperature = t1 * control
            pressure = p1 * control
            work = 0.0
            delta_u = n * cv * (temperature - t1)
            heat = delta_u
        else:
            raise ThermodynamicsCompilationError(f"Unsupported process: {process_id}")
        values = (pressure, volume, temperature, heat, work, delta_u)
        if not all(math.isfinite(value) for value in values):
            raise ThermodynamicsCompilationError("A thermodynamic branch produced a non-finite value")
        return ThermodynamicSample(
            sample_index=index,
            control_value=control,
            pressure_pa=pressure,
            volume_m3=volume,
            temperature_k=temperature,
            heat_j=heat,
            work_by_j=work,
            delta_internal_energy_j=delta_u,
        )

    @staticmethod
    def _branch(process_id: str, samples: list[ThermodynamicSample]) -> ThermodynamicProcessBranch:
        definitions = {
            "isothermal": ("Isothermal", "Volume ratio V/V₁", r"T=T_1,\;PV=P_1V_1", r"W_{by}=nRT\ln(V/V_1)", ["thermo-isothermal"]),
            "adiabatic": ("Reversible adiabatic", "Volume ratio V/V₁", r"Q=0,\;PV^\gamma=P_1V_1^\gamma", r"W_{by}=\frac{P_1V_1-PV}{\gamma-1}", ["thermo-adiabatic"]),
            "isobaric": ("Isobaric", "Volume ratio V/V₁", r"P=P_1", r"W_{by}=P(V-V_1)", ["thermo-isobaric"]),
            "isochoric": ("Isochoric", "Temperature ratio T/T₁", r"V=V_1", r"W_{by}=0", ["thermo-isochoric"]),
        }
        label, control_label, invariant, equation, claims = definitions[process_id]
        return ThermodynamicProcessBranch(
            process_id=process_id,
            label=label,
            control_label=control_label,
            invariant_latex=invariant,
            equation_latex=equation,
            claim_ids=["thermo-ideal-gas", "thermo-first-law", *claims],
            samples=samples,
        )

    def compile_spec(self, spec: ThermodynamicsSpec) -> CompiledThermodynamics:
        branches = [
            self._branch(process_id, [self._sample(spec.inputs, process_id, index) for index in range(101)])
            for process_id in spec.process_ids
        ]
        for branch in branches:
            for sample in branch.samples:
                ideal_scale = max(abs(spec.inputs.moles * spec.inputs.gas_constant * sample.temperature_k), 1.0)
                if abs(sample.pressure_pa * sample.volume_m3 - spec.inputs.moles * spec.inputs.gas_constant * sample.temperature_k) / ideal_scale > 1e-9:
                    raise ThermodynamicsCompilationError("The ideal-gas assertion failed")
                energy_scale = max(abs(sample.heat_j), abs(sample.work_by_j), abs(sample.delta_internal_energy_j), 1.0)
                if abs(sample.delta_internal_energy_j - (sample.heat_j - sample.work_by_j)) / energy_scale > 1e-9:
                    raise ThermodynamicsCompilationError("The first-law energy assertion failed")
                if branch.process_id == "isothermal":
                    if abs(sample.temperature_k - spec.inputs.initial_temperature_k) > 1e-9 or abs(sample.delta_internal_energy_j) > 1e-9:
                        raise ThermodynamicsCompilationError("The isothermal invariant failed")
                elif branch.process_id == "adiabatic":
                    reference = spec.inputs.initial_pressure_pa * spec.inputs.initial_volume_m3 ** spec.inputs.gamma
                    actual = sample.pressure_pa * sample.volume_m3 ** spec.inputs.gamma
                    if abs(actual - reference) / max(abs(reference), 1.0) > 1e-9 or abs(sample.heat_j) > 1e-9:
                        raise ThermodynamicsCompilationError("The reversible-adiabatic invariant failed")
                elif branch.process_id == "isobaric":
                    if abs(sample.pressure_pa - spec.inputs.initial_pressure_pa) / spec.inputs.initial_pressure_pa > 1e-9:
                        raise ThermodynamicsCompilationError("The isobaric invariant failed")
                elif branch.process_id == "isochoric":
                    if abs(sample.volume_m3 - spec.inputs.initial_volume_m3) / spec.inputs.initial_volume_m3 > 1e-9 or abs(sample.work_by_j) > 1e-9:
                        raise ThermodynamicsCompilationError("The isochoric invariant failed")
        return CompiledThermodynamics(branches=branches, assertions_passed=True)
