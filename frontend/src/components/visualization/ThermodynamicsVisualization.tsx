import { useEffect, useMemo, useState } from "react"
import katex from "katex"
import "katex/dist/katex.min.css"
import type { ThermodynamicProcessId, ThermodynamicsPayload } from "../../types"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { ThermodynamicPiston } from "./ThermodynamicPiston"
import { ThermodynamicPVPlot } from "./ThermodynamicPVPlot"
import "./thermodynamicsVisualization.css"

export function ThermodynamicsVisualization({ payload }: { payload: ThermodynamicsPayload }) {
  const { spec } = payload
  const [processId, setProcessId] = useState<ThermodynamicProcessId>(spec.primary_process)
  const [sampleIndex, setSampleIndex] = useState(spec.initial_sample_index)
  const [playing, setPlaying] = useState(false)
  const branch = useMemo(
    () => payload.compiled.branches.find((item) => item.process_id === processId) || payload.compiled.branches[0],
    [payload.compiled.branches, processId],
  )
  const sample = branch.samples[sampleIndex]

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setSampleIndex((current) => current >= 100 ? 0 : current + 1), 90)
    return () => window.clearInterval(timer)
  }, [playing])

  const setProcess = (next: ThermodynamicProcessId) => {
    setProcessId(next)
    setSampleIndex(spec.initial_sample_index)
    setPlaying(false)
  }
  const formula = katex.renderToString(branch.invariant_latex, { displayMode: true, throwOnError: false })
  const substituted = katex.renderToString(
    `P=${(sample.pressure_pa / 1000).toFixed(2)}\\,\\mathrm{kPa},\\quad V=${(sample.volume_m3 * 1000).toFixed(2)}\\,\\mathrm{L},\\quad T=${sample.temperature_k.toFixed(1)}\\,\\mathrm{K}`,
    { displayMode: true, throwOnError: false },
  )
  const energyScale = Math.max(Math.abs(sample.heat_j), Math.abs(sample.work_by_j), Math.abs(sample.delta_internal_energy_j), 1)
  const energies = [
    ["Q", sample.heat_j, "#d55f48"],
    ["W by gas", sample.work_by_j, "#3775a8"],
    ["ΔU", sample.delta_internal_energy_j, "#8b61a8"],
  ] as const

  return (
    <section className="thermo-visual" aria-label="Verified piston thermodynamics visualization">
      <div className="thermo-toolbar">
        <div className="thermo-processes" role="group" aria-label="Thermodynamic process">
          {payload.compiled.branches.map((item) => <button aria-pressed={processId === item.process_id} key={item.process_id} onClick={() => setProcess(item.process_id)} type="button">{item.label}</button>)}
        </div>
        <div className="thermo-actions">
          <button aria-pressed={playing} onClick={() => setPlaying((value) => !value)} type="button">{playing ? "Pause" : "Play"}</button>
          <button onClick={() => { setPlaying(false); setSampleIndex(spec.initial_sample_index) }} type="button">Reset</button>
        </div>
      </div>

      <div className="thermo-stage">
        <ThermodynamicPiston inputs={spec.inputs} sample={sample} seed={spec.seed} />
        <div className="thermo-analysis">
          <ThermodynamicPVPlot branch={branch} sample={sample} />
          <div className="thermo-state-grid">
            <div><span>Pressure</span><strong>{(sample.pressure_pa / 1000).toFixed(2)} kPa</strong></div>
            <div><span>Volume</span><strong>{(sample.volume_m3 * 1000).toFixed(2)} L</strong></div>
            <div><span>Temperature</span><strong>{sample.temperature_k.toFixed(1)} K</strong></div>
          </div>
          <div className="thermo-energy" aria-label="Energy balance">
            {energies.map(([label, value, color]) => <div className="thermo-energy__row" key={label}>
              <span>{label}</span>
              <div><i style={{ background: color, left: value < 0 ? `${50 - (Math.abs(value) / energyScale) * 48}%` : "50%", width: `${(Math.abs(value) / energyScale) * 48}%` }} /></div>
              <strong>{value >= 0 ? "+" : ""}{value.toFixed(1)} J</strong>
            </div>)}
            <p>Sign convention: ΔU = Q − W<sub>by</sub></p>
          </div>
        </div>
      </div>

      <div className="thermo-control-strip">
        <button aria-pressed={playing} onClick={() => setPlaying((value) => !value)} type="button">{playing ? "Pause" : "Animate"}</button>
        <label><span>{branch.control_label}</span><input aria-label={branch.control_label} max="100" min="0" onChange={(event) => { setPlaying(false); setSampleIndex(Number(event.target.value)) }} type="range" value={sampleIndex} /><output>{sample.control_value.toFixed(2)}</output></label>
      </div>

      <div className="thermo-equation-panel">
        <div dangerouslySetInnerHTML={{ __html: formula }} />
        <div dangerouslySetInnerHTML={{ __html: substituted }} />
      </div>
      <p className="thermo-caption">The piston, graph, energy balance, and equation use one verified state. Particle motion is qualitative.</p>
      {payload.warnings.map((warning) => <div className="thermo-warning" key={warning}>{warning}</div>)}
      <details className="thermo-details"><summary>Model assumptions</summary><ul>{spec.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul></details>
      <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources} />
    </section>
  )
}
