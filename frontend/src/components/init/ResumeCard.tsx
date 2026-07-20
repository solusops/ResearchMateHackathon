import { useEffect, useState } from "react"

interface ResumeStats {
  title: string
  last_active: number
  total_nodes: number
  mastered_nodes: number
  active_nodes: number
  weak_areas: string[]
  tokens_used: string
}

interface Props {
  documentId: string
  onResume: () => void
  onCancel: () => void
  resuming: boolean
}

/**
 * Per-project resume card (the two-step "select a project -> see its stats ->
 * continue" flow). Styled to match the app: cream / navy / Libre Caslon serif,
 * NOT the old dark dashboard theme. The "Picks up where you left off" line is
 * pulled from this student's Cognee memory (weak_areas), so it shows the
 * memory layer doing real work, not a generic stat card.
 */
export function ResumeCard({ documentId, onResume, onCancel, resuming }: Props) {
  const [stats, setStats] = useState<ResumeStats | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    fetch(`/library/history/${documentId}/resume-stats`)
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load project stats")
        return r.json()
      })
      .then(setStats)
      .catch((e) => setError(e.message))
  }, [documentId])

  const progress = stats && stats.total_nodes > 0
    ? Math.round((stats.mastered_nodes / stats.total_nodes) * 100)
    : 0

  const lastActive = stats?.last_active
    ? new Date(stats.last_active * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : "—"

  return (
    <div style={overlayStyle}>
      <div style={cardStyle}>
        {error ? (
          <>
            <p style={{ color: "#B45309", fontSize: 15, margin: "0 0 16px" }}>{error}</p>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button onClick={onCancel} style={cancelButtonStyle}>Close</button>
            </div>
          </>
        ) : !stats ? (
          <p style={{ color: "#9CA3AF", fontSize: 15, margin: 0 }}>Loading project…</p>
        ) : (
          <>
            <h2 style={titleStyle}>{stats.title}</h2>
            <p style={{ margin: "0 0 20px", color: "#6B7280", fontSize: 13 }}>Last active {lastActive}</p>

            <div style={{ display: "flex", gap: 12, marginBottom: 20 }}>
              <div style={statBoxStyle}>
                <span style={statLabelStyle}>Progress</span>
                <span style={statValueStyle}>{progress}%</span>
              </div>
              <div style={statBoxStyle}>
                <span style={statLabelStyle}>Completed</span>
                <span style={statValueStyle}>{stats.mastered_nodes} / {stats.total_nodes}</span>
              </div>
            </div>

            {stats.weak_areas.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <span style={{ ...statLabelStyle, display: "block", marginBottom: 8 }}>Picks up where you left off</span>
                <ul style={{ margin: 0, paddingLeft: 18, color: "#4A5568", fontSize: 13.5, lineHeight: 1.6 }}>
                  {stats.weak_areas.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 12 }}>
              <button onClick={onCancel} style={cancelButtonStyle} disabled={resuming}>Cancel</button>
              <button onClick={onResume} style={resumeButtonStyle} disabled={resuming}>
                {resuming ? "Opening…" : "Resume Project"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const overlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(26,53,87,0.25)",
  backdropFilter: "blur(3px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 100,
  padding: 24,
}

const cardStyle: React.CSSProperties = {
  background: "#FDFBF7",
  border: "1px solid #E8E0D5",
  borderRadius: 14,
  padding: 28,
  width: "100%",
  maxWidth: 460,
  boxShadow: "0 20px 48px rgba(26,53,87,0.18)",
}

const titleStyle: React.CSSProperties = {
  margin: "0 0 4px",
  color: "#1A3557",
  fontSize: 24,
  fontWeight: 700,
  fontFamily: "'Libre Caslon Text', Georgia, serif",
}

const statBoxStyle: React.CSSProperties = {
  flex: 1,
  background: "#FAF7F2",
  border: "1px solid #E8E0D5",
  borderRadius: 10,
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 6,
}

const statLabelStyle: React.CSSProperties = {
  fontSize: 11,
  color: "#6B7280",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
}

const statValueStyle: React.CSSProperties = {
  fontSize: 22,
  color: "#1A3557",
  fontWeight: 700,
  fontFamily: "'Libre Caslon Text', Georgia, serif",
}

const cancelButtonStyle: React.CSSProperties = {
  background: "transparent",
  color: "#1A3557",
  border: "1px solid #E8E0D5",
  borderRadius: 8,
  padding: "8px 18px",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
}

const resumeButtonStyle: React.CSSProperties = {
  background: "#1A3557",
  color: "#FAF7F2",
  border: "none",
  borderRadius: 8,
  padding: "8px 22px",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
}
