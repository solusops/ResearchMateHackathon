import { useState } from "react"
import { CheckCircle, MagnifyingGlass, UploadSimple, WarningCircle, XCircle } from "@phosphor-icons/react"

interface Props {
  projectId: string
  sendEvent: (type: string, data?: Record<string, unknown>) => void
}

interface VerificationResult {
  claim: string
  verdict: "supported" | "partial" | "unsupported" | "contradicted" | "not-found"
  evidence: string
  citation: string
}

export function DraftWorkspace({ projectId }: Props) {
  const [mode, setMode] = useState<"judge" | "generate">("judge")
  const [draftContent, setDraftContent] = useState("")
  const [isVerifying, setIsVerifying] = useState(false)
  const [results, setResults] = useState<VerificationResult[]>([])
  
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const text = ev.target?.result as string
      setDraftContent(text)
    }
    reader.readAsText(file)
  }

  const runVerification = async () => {
    if (!draftContent) return
    setIsVerifying(true)
    try {
      const res = await fetch(`/draft/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, text: draftContent })
      })
      if (res.ok) {
        const data = await res.json()
        setResults(data.results || [])
      }
    } catch (e) {
      console.error(e)
    } finally {
      setIsVerifying(false)
    }
  }

  return (
    <div style={{ display: "flex", flex: 1, height: "100%", background: "#FAF7F2", overflow: "hidden" }}>
      {/* Left Pane - Draft Input */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", borderRight: "1px solid #E8E0D5" }}>
        <div style={{ padding: "16px 24px", borderBottom: "1px solid #E8E0D5", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#FFFFFF" }}>
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <h2 style={{ fontFamily: "var(--font-serif)", fontSize: 20, color: "#1A3557", margin: 0 }}>Draft Text</h2>
            <div style={{ display: "flex", background: "#F1F5F9", borderRadius: 8, padding: 4 }}>
              <button
                onClick={() => setMode("judge")}
                style={{
                  background: mode === "judge" ? "#FFFFFF" : "transparent",
                  color: mode === "judge" ? "#1A3557" : "#64748B",
                  border: "none",
                  padding: "4px 12px",
                  borderRadius: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: mode === "judge" ? "0 1px 2px rgba(0,0,0,0.05)" : "none"
                }}
              >
                Judge
              </button>
              <button
                onClick={() => setMode("generate")}
                style={{
                  background: mode === "generate" ? "#FFFFFF" : "transparent",
                  color: mode === "generate" ? "#1A3557" : "#64748B",
                  border: "none",
                  padding: "4px 12px",
                  borderRadius: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: mode === "generate" ? "0 1px 2px rgba(0,0,0,0.05)" : "none"
                }}
              >
                Generate
              </button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <label style={{ 
              background: "#E8E0D5", 
              color: "#1A3557", 
              padding: "6px 12px", 
              borderRadius: 6, 
              fontSize: 14, 
              fontWeight: 600, 
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6
            }}>
              <UploadSimple size={16} />
              Upload .txt
              <input type="file" accept=".txt" onChange={handleFileUpload} style={{ display: "none" }} />
            </label>
            <button 
              onClick={runVerification}
              disabled={isVerifying || !draftContent}
              style={{
                background: isVerifying || !draftContent ? "#E8E0D5" : "#1A3557",
                color: isVerifying || !draftContent ? "#9CA3AF" : "white",
                border: "none",
                padding: "6px 12px",
                borderRadius: 6,
                fontSize: 14,
                fontWeight: 600,
                cursor: isVerifying || !draftContent ? "not-allowed" : "pointer"
              }}
            >
              {isVerifying ? "Verifying..." : "Run Verification"}
            </button>
          </div>
        </div>
        <textarea
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          placeholder="Paste your draft text here, or upload a .txt file. Make sure to include your citations (e.g., [1] or Author, 2024)."
          style={{
            flex: 1,
            padding: 24,
            fontSize: 16,
            lineHeight: 1.6,
            fontFamily: "var(--font-serif)",
            border: "none",
            resize: "none",
            outline: "none",
            background: "transparent"
          }}
        />
      </div>

      {/* Right Pane - Reviewer Report */}
      <div style={{ width: 400, display: "flex", flexDirection: "column", background: "#FFFFFF" }}>
        <div style={{ padding: "16px 24px", borderBottom: "1px solid #E8E0D5", background: "#F8F9FA" }}>
          <h2 style={{ fontFamily: "var(--font-serif)", fontSize: 20, color: "#1A3557", margin: 0 }}>Reviewer Report</h2>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          {results.length === 0 && !isVerifying && (
            <div style={{ textAlign: "center", color: "#64748B", marginTop: 40 }}>
              <MagnifyingGlass size={48} style={{ opacity: 0.2, marginBottom: 16 }} />
              <p>Run verification to cross-check your claims against the project sources.</p>
            </div>
          )}
          
          {results.map((res, i) => {
            let icon = <WarningCircle size={18} color="#EAB308" />
            if (res.verdict === "supported") icon = <CheckCircle size={18} color="#22C55E" />
            else if (res.verdict === "unsupported" || res.verdict === "contradicted") icon = <XCircle size={18} color="#EF4444" />
            
            return (
              <div key={i} style={{ 
                border: "1px solid #E8E0D5", 
                borderRadius: 8, 
                padding: 16,
                background: "#FAF7F2"
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                  {icon}
                  <span style={{ fontWeight: 600, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.5, color: "#1A3557" }}>
                    {res.verdict}
                  </span>
                </div>
                <div style={{ fontSize: 15, color: "#1A1A2E", marginBottom: 12, fontStyle: "italic", borderLeft: "2px solid #CBD5E1", paddingLeft: 10 }}>
                  "{res.claim}"
                </div>
                <div style={{ fontSize: 14, color: "#475569", lineHeight: 1.5 }}>
                  <strong>Source says:</strong> {res.evidence}
                </div>
                <div style={{ fontSize: 12, color: "#94A3B8", marginTop: 8, textAlign: "right" }}>
                  Citation: {res.citation}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
