import { useEffect, useRef, useState } from "react"
import type { HTML5VisualPayload } from "../../types"

const API_BASE = ""

// Wraps the visual HTML with an onerror handler that posts SANDBOX_ERROR to parent
function wrapHtml(htmlCode: string): string {
  const errorScript = `<script>window.onerror=function(m,s,l){window.parent.postMessage({type:'SANDBOX_ERROR',error:m+' (line '+l+')'},'*');return true};</script>`
  return `<!DOCTYPE html><html><head>${errorScript}</head><body style="margin:0;background:#FAF7F2">${htmlCode}</body></html>`
}

interface Props {
  visual: HTML5VisualPayload | null
  nodeId: string
  animationType?: string
  height?: number
  repairAllowed?: boolean
  onVisualRepaired?: (visual: HTML5VisualPayload) => void
}

export function VisualSandbox({ visual, nodeId, animationType = "canvas", height, repairAllowed = true, onVisualRepaired }: Props) {
  const [srcDoc, setSrcDoc] = useState<string>("")
  const [repairing, setRepairing] = useState(false)
  const [failure, setFailure] = useState("")
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const repairAttemptedRef = useRef(!repairAllowed)
  const repairInFlightRef = useRef(false)

  useEffect(() => {
    repairAttemptedRef.current = !repairAllowed
    repairInFlightRef.current = false
    setFailure("")
  }, [nodeId])

  useEffect(() => {
    if (visual) {
      setSrcDoc(wrapHtml(visual.html_code))
      setRepairing(false)
      setFailure("")
    }
  }, [visual])

  useEffect(() => {
    const handler = async (e: MessageEvent) => {
      if (e.data?.type !== "SANDBOX_ERROR" || !visual) return
      if (e.source !== iframeRef.current?.contentWindow) return
      if (!repairAllowed || repairAttemptedRef.current || repairInFlightRef.current) {
        setFailure("The generated visual still failed after its repair attempt.")
        return
      }
      repairAttemptedRef.current = true
      repairInFlightRef.current = true
      setRepairing(true)
      try {
        const resp = await fetch(`${API_BASE}/sandbox/repair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            original_html: visual.html_code,
            error_message: e.data.error,
            node_id: nodeId,
            animation_type: animationType,
          }),
        })
        if (!resp.ok) throw new Error(`Repair failed (${resp.status})`)
        const data = await resp.json()
        const candidate = data?.visual as HTML5VisualPayload | undefined
        if (!candidate?.html_code?.trim()) throw new Error("Repair returned an empty visual")
        const repairedVisual: HTML5VisualPayload = {
          ...visual,
          ...candidate,
          explanation: candidate.explanation || visual.explanation,
          source: visual.source,
        }
        setSrcDoc(wrapHtml(repairedVisual.html_code))
        onVisualRepaired?.(repairedVisual)
      } catch {
        setFailure("Automatic repair could not produce a runnable visual.")
      } finally {
        repairInFlightRef.current = false
        setRepairing(false)
      }
    }
    window.addEventListener("message", handler)
    return () => window.removeEventListener("message", handler)
  }, [visual, nodeId, animationType, repairAllowed, onVisualRepaired])

  if (!visual && !repairing) {
    return (
      <div style={{ color: "#64748b", padding: 24, textAlign: "center" }}>
        No visual generated yet.
      </div>
    )
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ position: "relative", width: "100%", height: height || 380, borderRadius: 8, overflow: "auto", flexShrink: 0 }}>
        {repairing && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(0,0,0,0.7)",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 10,
              fontSize: 14,
            }}
          >
            Repairing visual…
          </div>
        )}
        <iframe
          ref={iframeRef}
          title="visual-sandbox"
          srcDoc={srcDoc}
          sandbox="allow-scripts"
          style={{ width: "100%", height: "100%", border: "none", background: "#FAF7F2" }}
        />
        {failure && (
          <div
            role="alert"
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(250,247,242,0.96)",
              color: "#8B3A2B",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
              textAlign: "center",
              zIndex: 9,
              fontSize: 14,
            }}
          >
            {failure}
          </div>
        )}
      </div>

      {visual && visual.explanation && (
        <div style={{
          padding: "10px 14px",
          background: "#F0F5FA",
          borderLeft: "4px solid #4A7FB5",
          borderRadius: "0 8px 8px 0",
          color: "#1A3557",
          fontSize: 13,
          lineHeight: 1.45,
          fontFamily: "system-ui, sans-serif"
        }}>
          <strong style={{ display: "block", marginBottom: 4, fontSize: 13.5 }}>How it works:</strong>
          {visual.explanation}
        </div>
      )}
    </div>
  )
}
