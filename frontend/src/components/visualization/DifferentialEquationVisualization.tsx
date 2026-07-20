import { useEffect, useMemo, useRef, useState } from "react"
import katex from "katex"
import Plotly from "plotly.js-dist-min"
import "katex/dist/katex.min.css"
import type { DifferentialEquationPayload, DifferentialEquationView } from "../../types"
import { EvidenceDrawer } from "./EvidenceDrawer"
import "./differentialEquationVisualization.css"

interface PlotlyPointEvent {
  points?: Array<{ customdata?: number; pointIndex?: number }>
}

interface PlotlyElement extends HTMLDivElement {
  on?: (name: string, handler: (event: PlotlyPointEvent) => void) => void
  removeAllListeners?: (name: string) => void
}

function format(value: number) {
  const magnitude = Math.abs(value)
  if (magnitude !== 0 && (magnitude >= 10000 || magnitude < 0.001)) return value.toExponential(3)
  return value.toLocaleString(undefined, { maximumFractionDigits: 4 })
}

function parameterChips(payload: DifferentialEquationPayload) {
  const { family, parameters: p } = payload.spec
  if (family === "logistic") return [["r", p.growth_rate], ["K", p.carrying_capacity], ["y(0)", p.initial_value]] as const
  if (family === "damped_oscillator") return [["ω₀", p.natural_frequency], ["ζ", p.damping_ratio], ["x(0)", p.initial_value], ["v(0)", p.initial_velocity]] as const
  return [["a", p.linear_coefficient], ["b", p.forcing], ["y(0)", p.initial_value]] as const
}

export function DifferentialEquationVisualization({ payload }: { payload: DifferentialEquationPayload }) {
  const { spec, compiled } = payload
  const plotRef = useRef<PlotlyElement>(null)
  const [view, setView] = useState<DifferentialEquationView>(spec.enabled_views[0] || "trajectory")
  const [sampleIndex, setSampleIndex] = useState(spec.initial_sample_index)
  const [playing, setPlaying] = useState(false)
  const sample = compiled.samples[sampleIndex]
  const equation = useMemo(() => katex.renderToString(spec.equation_latex, { throwOnError: false }), [spec.equation_latex])
  const chips = parameterChips(payload)

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setSampleIndex((current) => current >= compiled.samples.length - 1 ? 0 : current + 2), 50)
    return () => window.clearInterval(timer)
  }, [compiled.samples.length, playing])

  useEffect(() => {
    const element = plotRef.current
    if (!element) return
    const samples = compiled.samples
    const customdata = samples.map((item) => item.sample_index)
    const current = samples[sampleIndex]
    const data: unknown[] = []
    const shapes: Array<Record<string, unknown>> = []
    const annotations: Array<Record<string, unknown>> = []
    let xTitle = "time t"
    let yTitle = spec.family === "damped_oscillator" ? "state" : "y(t)"

    if (view === "phase_portrait") {
      xTitle = "displacement x"
      yTitle = "velocity v"
      data.push({ x: samples.map((item) => item.primary), y: samples.map((item) => item.secondary), customdata, type: "scatter", mode: "lines", name: "trajectory", line: { color: "#235a83", width: 3 }, hovertemplate: "x=%{x:.4g}<br>v=%{y:.4g}<extra></extra>" })
      data.push({ x: [current.primary], y: [current.secondary], customdata: [current.sample_index], type: "scatter", mode: "markers", name: "current state", marker: { color: "#d87432", size: 12, line: { color: "#fffdf8", width: 2 } }, hovertemplate: "current<br>x=%{x:.4g}<br>v=%{y:.4g}<extra></extra>" })
      shapes.push({ type: "line", x0: 0, x1: 0, y0: 0, y1: 1, yref: "paper", line: { color: "#aab8c2", width: 1, dash: "dot" } })
      shapes.push({ type: "line", x0: 0, x1: 1, xref: "paper", y0: 0, y1: 0, line: { color: "#aab8c2", width: 1, dash: "dot" } })
    } else {
      if (view === "direction_field") {
        const states = compiled.direction_field.map((point) => point.state)
        const stateSpan = Math.max(Math.max(...states) - Math.min(...states), 1)
        const timeSpan = spec.t_end - spec.t_start
        const dx = timeSpan / 48
        const xs: Array<number | null> = []
        const ys: Array<number | null> = []
        compiled.direction_field.forEach((point) => {
          const rawDy = point.slope * dx
          const dy = Math.sign(rawDy) * Math.min(Math.abs(rawDy), stateSpan / 18)
          xs.push(point.t - dx, point.t + dx, null)
          ys.push(point.state - dy, point.state + dy, null)
        })
        data.push({ x: xs, y: ys, type: "scatter", mode: "lines", name: "local slope", hoverinfo: "skip", line: { color: "rgba(64,102,129,.36)", width: 1.2 } })
      }
      data.push({ x: samples.map((item) => item.t), y: samples.map((item) => item.primary), customdata, type: "scatter", mode: "lines", name: spec.family === "damped_oscillator" ? "x(t)" : "solution", line: { color: "#235a83", width: 3.2 }, hovertemplate: "t=%{x:.4g}<br>value=%{y:.4g}<extra></extra>" })
      if (spec.family === "damped_oscillator") {
        data.push({ x: samples.map((item) => item.t), y: samples.map((item) => item.secondary), customdata, type: "scatter", mode: "lines", name: "v(t)", line: { color: "#8a5b83", width: 2, dash: "dot" }, hovertemplate: "t=%{x:.4g}<br>velocity=%{y:.4g}<extra></extra>" })
      }
      data.push({ x: [current.t], y: [current.primary], customdata: [current.sample_index], type: "scatter", mode: "markers", name: "current state", marker: { color: "#d87432", size: 12, line: { color: "#fffdf8", width: 2 } }, hovertemplate: "current<br>t=%{x:.4g}<br>value=%{y:.4g}<extra></extra>" })
      compiled.features.forEach((feature) => {
        if (feature.kind === "equilibrium") {
          shapes.push({ type: "line", x0: spec.t_start, x1: spec.t_end, y0: feature.value, y1: feature.value, line: { color: "#75909f", width: 1.3, dash: "dash" } })
          annotations.push({ x: spec.t_end, y: feature.value, text: feature.label, showarrow: false, xanchor: "right", yshift: 11, font: { size: 11, color: "#526d7d" } })
        } else if (feature.kind === "inflection") {
          data.push({ x: [feature.t], y: [feature.value], type: "scatter", mode: "markers+text", name: feature.label, text: ["maximum growth"], textposition: "top center", marker: { color: "#5c9b76", size: 9 }, textfont: { color: "#416c55", size: 11 }, hovertemplate: "maximum growth<br>t=%{x:.4g}<br>y=%{y:.4g}<extra></extra>" })
        }
      })
    }

    const layout = {
      autosize: true,
      uirevision: `${spec.family}-${view}`,
      paper_bgcolor: "#fffdf9",
      plot_bgcolor: "#f8f5ef",
      font: { color: "#183a58", family: "system-ui, sans-serif", size: 12 },
      margin: { t: 24, r: 28, b: 58, l: 68 },
      hovermode: "closest",
      dragmode: "pan",
      showlegend: spec.family === "damped_oscillator" && view === "trajectory",
      legend: { orientation: "h", x: 0, y: 1.08, bgcolor: "rgba(255,255,255,.72)" },
      xaxis: { title: { text: xTitle, standoff: 12 }, gridcolor: "#dce4e8", zerolinecolor: "#aebdc7", automargin: true },
      yaxis: { title: { text: yTitle, standoff: 10 }, gridcolor: "#dce4e8", zerolinecolor: "#aebdc7", automargin: true },
      shapes,
      annotations,
    }
    const config = {
      responsive: true,
      scrollZoom: true,
      displayModeBar: true,
      displaylogo: false,
      doubleClick: "reset",
      modeBarButtonsToRemove: ["lasso2d", "select2d", "toggleSpikelines"],
      toImageButtonOptions: { format: "svg", filename: `${spec.family}-visualization` },
    }
    void Plotly.react(element, data, layout, config).then(() => {
      element.removeAllListeners?.("plotly_click")
      element.on?.("plotly_click", (event) => {
        const index = event.points?.[0]?.customdata
        if (typeof index === "number" && index >= 0 && index < samples.length) {
          setPlaying(false)
          setSampleIndex(index)
        }
      })
    })
  }, [compiled, sampleIndex, spec, view])

  useEffect(() => () => { if (plotRef.current) Plotly.purge(plotRef.current) }, [])

  return (
    <section className="ode-visual" aria-label="Interactive differential-equation visualization">
      <div className="ode-toolbar">
        <div className="ode-views" role="group" aria-label="Mathematical view">
          {spec.enabled_views.map((item) => <button aria-pressed={view === item} key={item} onClick={() => { setView(item); setPlaying(false) }} type="button">{{ trajectory: "Solution", direction_field: "Direction field", phase_portrait: "Phase portrait" }[item]}</button>)}
        </div>
        <div className="ode-toolbar__actions">
          <button aria-pressed={playing} onClick={() => setPlaying((value) => !value)} type="button">{playing ? "Pause" : "Play"}</button>
          <button onClick={() => { setPlaying(false); setSampleIndex(spec.initial_sample_index) }} type="button">Reset time</button>
        </div>
      </div>

      <div className="ode-equation-strip">
        <span dangerouslySetInnerHTML={{ __html: equation }} />
        <div>{chips.map(([label, value]) => <span className="ode-parameter" key={label}><i>{label}</i>{format(value)}</span>)}</div>
      </div>

      <div className="ode-plot" ref={plotRef} />

      <div className="ode-scrubber">
        <button aria-pressed={playing} onClick={() => setPlaying((value) => !value)} type="button">{playing ? "Pause" : "Animate"}</button>
        <label><span>time</span><input aria-label="Displayed time" max={compiled.samples.length - 1} min="0" onChange={(event) => { setPlaying(false); setSampleIndex(Number(event.target.value)) }} type="range" value={sampleIndex} /><output>{format(sample.t)}</output></label>
      </div>

      <div className="ode-readout">
        <div><span>state</span><strong>{format(sample.primary)}</strong></div>
        <div><span>{spec.family === "damped_oscillator" ? "velocity" : "rate dy/dt"}</span><strong>{format(spec.family === "damped_oscillator" ? sample.secondary : sample.derivative)}</strong></div>
        <p>Scroll to zoom · drag to pan · double-click to reset · click the curve to move through time</p>
      </div>

      {payload.warnings.map((warning) => <div className="ode-note" key={warning}>{warning}</div>)}
      <details className="ode-details"><summary>Model assumptions</summary><ul>{spec.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul></details>
      <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources} />
    </section>
  )
}
