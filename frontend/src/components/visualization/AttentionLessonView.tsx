import { useEffect, useMemo, useState } from "react"
import type { AttentionBranchId, AttentionLessonPayload } from "../../types"
import { AttentionEquation } from "./AttentionEquation"
import { AttentionHeatmap } from "./AttentionHeatmap"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { TensorMatrix } from "./TensorMatrix"
import { TokenStrip } from "./TokenStrip"
import { WeightedAttentionFlow } from "./WeightedAttentionFlow"
import "./attentionLab.css"

export function AttentionLessonView({ payload }: { payload: AttentionLessonPayload }) {
  const { spec, compiled } = payload
  const preferredBranch: AttentionBranchId = spec.lesson_variant === "causal_self_attention" ? "causal" : "unmasked"
  const [selectedToken, setSelectedToken] = useState(0)
  const [branchId, setBranchId] = useState<AttentionBranchId>(preferredBranch)
  const [stepIndex, setStepIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const branch = useMemo(() => compiled.branches.find((item) => item.branch_id === branchId) ?? compiled.branches[0], [branchId, compiled.branches])
  const step = spec.timeline[stepIndex]

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setStepIndex((current) => {
        if (current >= spec.timeline.length - 1) {
          setPlaying(false)
          return current
        }
        return current + 1
      })
    }, 1200)
    return () => window.clearInterval(timer)
  }, [playing, spec.timeline.length])

  const reset = () => {
    setSelectedToken(0)
    setBranchId(preferredBranch)
    setStepIndex(0)
    setPlaying(false)
  }

  return (
    <section className="attention-lab" aria-label="Attention Laboratory">
      <header className="attention-lab__header">
        <div>
          <span className="attention-lab__eyebrow">Attention Laboratory · verified computation</span>
          <h2>{spec.title}</h2>
          <p>{spec.interpretation}</p>
        </div>
        <div className="attention-lab__badges">
          <span className="attention-badge">Illustrative values</span>
          {spec.evidence_sources.some((source) => source.origin === "project" || source.origin === "selection") && <span className="attention-badge">Project evidence</span>}
          {spec.evidence_sources.some((source) => source.origin === "web") && <span className="attention-badge">Web evidence</span>}
          {spec.evidence_sources.some((source) => source.origin === "builtin") && <span className="attention-badge">Canonical fallback</span>}
          {spec.lesson_variant === "generic_fallback" && <span className="attention-badge is-warning">Unsupported-variant mismatch</span>}
          {payload.warnings.length > 0 && <span className="attention-badge is-warning">Degraded research</span>}
        </div>
      </header>

      {spec.variant_notice && <aside className="attention-notice"><strong>Variant boundary:</strong> {spec.variant_notice}</aside>}
      <TokenStrip onSelect={setSelectedToken} selectedIndex={selectedToken} tokens={spec.tokens} />

      <div className="attention-timeline">
        <div className="attention-timeline__controls">
          <button disabled={stepIndex === 0} onClick={() => setStepIndex((value) => Math.max(0, value - 1))} type="button">Previous</button>
          <button onClick={() => setPlaying((value) => !value)} type="button">{playing ? "Pause" : "Play"}</button>
          <button disabled={stepIndex === spec.timeline.length - 1} onClick={() => setStepIndex((value) => Math.min(spec.timeline.length - 1, value + 1))} type="button">Next</button>
          <button aria-pressed={branchId === "causal"} onClick={() => setBranchId((value) => value === "causal" ? "unmasked" : "causal")} type="button">Causal mask: {branchId === "causal" ? "on" : "off"}</button>
          <button onClick={reset} type="button">Reset</button>
        </div>
        <div className="attention-timeline__step">
          <span>{stepIndex + 1} / {spec.timeline.length}</span>
          <div><strong>{step?.label}</strong><p>{step?.explanation}</p></div>
        </div>
        <div className="attention-timeline__rail" aria-label="Lesson progress">
          {spec.timeline.map((item, index) => <button aria-label={`Go to ${item.label}`} className={index <= stepIndex ? "is-active" : ""} key={item.step_id} onClick={() => setStepIndex(index)} type="button" />)}
        </div>
      </div>

      <AttentionEquation causal={branchId === "causal"} />
      <div className="attention-lab__grid">
        <div className="attention-lab__panel">
          <AttentionHeatmap onSelectRow={setSelectedToken} selectedRow={selectedToken} tokens={spec.tokens} weights={branch.tensors.attentionWeights} />
        </div>
        <div className="attention-lab__panel">
          <WeightedAttentionFlow selectedIndex={selectedToken} tokens={spec.tokens} weights={branch.tensors.attentionWeights[selectedToken]} />
        </div>
        <div className="attention-lab__panel attention-lab__matrices">
          {(["Q", "K", "V", "scaledLogits", "attentionWeights", "output"] as const).map((tensorId) => branch.tensors[tensorId] && (
            <TensorMatrix key={tensorId} label={tensorId} rowLabels={spec.tokens} selectedRow={selectedToken} values={branch.tensors[tensorId]} />
          ))}
        </div>
        <div className="attention-lab__panel attention-lab__explanation">
          <h3>What to notice</h3>
          <p>The selected query token scores every key. Softmax turns those scores into a row of weights; that same row mixes the value vectors into the selected output.</p>
          {spec.assumptions.length > 0 && <><h3>Assumptions</h3><ul>{spec.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul></>}
          {payload.warnings.map((warning) => <p className="attention-warning" key={warning}>{warning}</p>)}
        </div>
      </div>
      <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources} />
    </section>
  )
}
