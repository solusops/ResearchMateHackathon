import { useEffect, useState } from "react"
import { useGraphStore } from "../../store/graphStore"
import { useProjectStore } from "../../store/projectStore"
import type { AppSession } from "../../App"

interface Props {
  session: AppSession | null
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  onClose: () => void
}

interface TrajectoryItem {
  node_id: string
  observation: string
  evidence?: string[]
  ts: number
}

export function EvaluationView({ session, sendEvent, onClose }: Props) {
  const { nodes, assessments } = useGraphStore()
  const intention = useProjectStore((s) => s.intention)
  const [trajectory, setTrajectory] = useState<TrajectoryItem[]>([])
  const [evaluating, setEvaluating] = useState(false)

  const loadTrajectory = () => {
    if (!session?.documentId) return
    fetch(`/session/trajectory/${session.documentId}`)
      .then((r) => r.json())
      .then((d) => setTrajectory(d.trajectory || []))
      .catch(() => { })
  }

  useEffect(() => {
    loadTrajectory()
    const onDone = () => { setEvaluating(false); loadTrajectory() }
    window.addEventListener("evaluation-done", onDone)
    return () => window.removeEventListener("evaluation-done", onDone)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const reevaluate = () => {
    setEvaluating(true)
    sendEvent("COMMIT_PROJECT", {
      topic: session?.topic,
      intention,
      document_id: session?.documentId ?? "",
    })
  }

  const conceptNodes = nodes.filter((n) => n.data.depth !== 0)

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 2000, background: "rgba(26,53,87,0.25)", display: "flex", justifyContent: "center", padding: "32px 0" }}>
      <div style={{ width: "min(880px, 92vw)", background: "#FDFBF7", borderRadius: 12, boxShadow: "0 12px 48px rgba(26,53,87,0.3)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 20px", borderBottom: "1px solid #E8E0D5", flexShrink: 0 }}>
          <span style={{ fontFamily: "var(--font-hand)", fontSize: 24, color: "#1A3557", flex: 1 }}>Evaluation & Trajectory</span>
          <button onClick={reevaluate} disabled={evaluating} style={btn(true)}>{evaluating ? "Evaluating…" : "Re-evaluate"}</button>
          <button onClick={onClose} style={{ ...btn(false), border: "none", fontSize: 18 }}>×</button>
        </div>

        <div style={{ flex: 1, overflow: "auto", padding: "16px 24px 40px" }}>
          {/* Per-node idea observations */}
          <h3 style={{ fontFamily: "var(--font-serif)", color: "#1A3557", fontSize: 17, margin: "4px 0 12px" }}>Per-concept observations</h3>
          {conceptNodes.length === 0 && (
            <p style={{ color: "#9CA3AF", fontSize: 14 }}>No concepts yet.</p>
          )}
          {conceptNodes.map((n) => {
            const a = assessments[n.id]
            return (
              <div key={n.id} style={{ marginBottom: 16, paddingBottom: 14, borderBottom: "1px solid #EFE9E0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                  <span style={{ fontFamily: "var(--font-serif)", fontWeight: 700, color: "#1A1A2E", fontSize: 15, flex: 1 }}>{n.data.label}</span>
                </div>
                {a?.observation && (
                  <p style={{ margin: "8px 0 0", fontSize: 13, color: "#4A5568", lineHeight: 1.5, fontStyle: "italic" }}>{a.observation}</p>
                )}
                {a?.evidence && a.evidence.length > 0 && (
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12.5, color: "#6B7280" }}>
                    {a.evidence.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                )}
              </div>
            )
          })}

          {/* Trajectory timeline */}
          <h3 style={{ fontFamily: "var(--font-serif)", color: "#1A3557", fontSize: 17, margin: "20px 0 12px" }}>Learning trajectory</h3>
          {trajectory.length === 0 ? (
            <p style={{ color: "#9CA3AF", fontSize: 14 }}>No history yet -&gt; Push / Re-evaluate to record a snapshot.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {trajectory.map((t, i) => (
                <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13 }}>
                  <span style={{ color: "#9CA3AF", fontSize: 11, minWidth: 110 }}>
                    {new Date(t.ts * 1000).toLocaleString()}
                  </span>
                  <span style={{ color: "#4A5568", flex: 1 }}>{t.observation}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function btn(primary: boolean): React.CSSProperties {
  return {
    background: primary ? "#1A3557" : "transparent",
    color: primary ? "#FAF7F2" : "#1A3557",
    border: primary ? "none" : "1px solid #E8E0D5",
    borderRadius: 8,
    padding: "6px 14px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  }
}
