import { useEffect, useRef, useState } from "react"
import { useProjectStore } from "../../store/projectStore"

import katex from "katex"
import "katex/dist/katex.min.css"
import { SpinnerGap } from "@phosphor-icons/react"

interface Props {
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  nodeId: string
  nodeLabel: string
}

export function TutorTool({ sendEvent, nodeId, nodeLabel }: Props) {
  const { lesson, streamingLesson, lessonStreaming, lessonCache, setLesson, intention } = useProjectStore()

  const initializedNodeId = useRef<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Auto-fetch lesson if we don't have it for this node
  useEffect(() => {
    if (initializedNodeId.current !== nodeId && !lessonStreaming && !lesson) {
      initializedNodeId.current = nodeId
      const cached = lessonCache[nodeId]
      if (cached) {
        setLesson({ anchor: "", grounded_truth: cached, citations: [], visual_suggestion: "canvas" })
      } else {
        setLoading(true)
        sendEvent("LEARN_NODE", {
          node_id: nodeId,
          node_label: nodeLabel,
          intention,
        })
      }
    }
  }, [nodeId, nodeLabel, lesson, lessonStreaming, lessonCache, intention, sendEvent, setLesson])

  useEffect(() => {
    if (lessonStreaming || lesson) setLoading(false)
  }, [lessonStreaming, lesson])

  const lessonText = lessonStreaming ? streamingLesson : (lesson?.grounded_truth ?? "")

  const renderInline = (text: string): string => {
    let result = text.replace(/\$\$([^$]+)\$\$/g, (_match, tex) => {
      try {
        return katex.renderToString(tex.trim(), { displayMode: true, throwOnError: false })
      } catch { return tex }
    })
    result = result.replace(/\$([^$]+)\$/g, (_match, tex) => {
      try {
        return katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false })
      } catch { return tex }
    })
    result = result.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    return result
  }

  const renderLesson = (text: string) => {
    const cleaned = text.replace(/\[Source:\s*[^\]]*\]/gi, "")
    return cleaned.split(/\n\n+/).map((para, pi) => {
      const trimmed = para.trim()
      if (!trimmed) return null

      if (trimmed.startsWith("* ") || trimmed.startsWith("- ")) {
        const items = trimmed.split(/\n/).filter((l) => l.trim())
        return (
          <ul key={pi} style={{ margin: "0 0 12px", paddingLeft: 20, lineHeight: 1.75 }}>
            {items.map((item, li) => (
              <li key={li} dangerouslySetInnerHTML={{ __html: renderInline(item.replace(/^[*-]\s*/, "")) }} />
            ))}
          </ul>
        )
      }

      return (
        <p key={pi} style={{ margin: "0 0 12px", lineHeight: 1.75 }}
          dangerouslySetInnerHTML={{ __html: renderInline(trimmed) }} />
      )
    })
  }

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", background: "#FFFFFF", position: "relative" }}>
      {/* Header */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid #F1F5F9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "#1A3557" }}>{nodeLabel}</h3>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 24 }}>
        {loading ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "#9CA3AF" }}>
            <SpinnerGap className="animate-spin" size={24} style={{ marginRight: 8 }} />
            Preparing lecture...
          </div>
        ) : !lessonText ? (
          <div style={{ color: "#9CA3AF", fontSize: 14 }}>No lecture available for this concept.</div>
        ) : (
          <div style={{ color: "#374151", fontSize: 14 }}>
            {renderLesson(lessonText)}
          </div>
        )}
      </div>
    </div>
  )
}
