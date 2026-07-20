import { useCallback, useEffect, useState } from "react"

import { useInteractionStore } from "../../store/interactionStore"
import { TabBar } from "../panel/TabBar"
import { InfiniteWiki } from "../panel/InfiniteWiki"
import { VisualDispatch } from "../panel/VisualDispatch"
import { useGraphStore } from "../../store/graphStore"
import { useContextStore } from "../../store/contextStore"
import { ChatTool } from "../study-tools/ChatTool"
import { PairBuddyTool } from "../study-tools/PairBuddyTool"
import { AttentionLessonView } from "../visualization/AttentionLessonView"
import { ProteinLessonView } from "../visualization/ProteinLessonView"
import { NucleicAcidVisualization } from "../visualization/NucleicAcidVisualization"
import { ThermodynamicsVisualization } from "../visualization/ThermodynamicsVisualization"
import { DifferentialEquationVisualization } from "../visualization/DifferentialEquationVisualization"
import { GraphAlgorithmVisualization } from "../visualization/GraphAlgorithmVisualization"
import { ArrayAlgorithmVisualization } from "../visualization/ArrayAlgorithmVisualization"
import { CompositionVisualization } from "../visualization/CompositionVisualization"
import type { HTML5VisualPayload, VisualLessonPayload } from "../../types"

interface Props {
  activeConcept: string | null
  activeNodeId: string | null
  sendEvent: (type: string, data?: Record<string, unknown>) => void
}

export function ScientificFigurePanel({ activeConcept, activeNodeId, sendEvent }: Props) {

  const { nodes } = useGraphStore()
  const { setSelection } = useContextStore()
  const { isDemoMode } = useInteractionStore()

  // Unified tab controller for all 5 tabs
  const [activeTab, setActiveTab] = useState("Wiki")

  // Full-panel overlay for an expanded visual (opened via VisualDispatch's expand button)
  const [fullscreenVisual, setFullscreenVisual] = useState<HTML5VisualPayload | null>(null)
  const [fullscreenVisualRepairCount, setFullscreenVisualRepairCount] = useState(0)
  const [fullscreenLesson, setFullscreenLesson] = useState<VisualLessonPayload | null>(null)
  const [fullscreenLessonId, setFullscreenLessonId] = useState("")
  const [fullscreenProjectId, setFullscreenProjectId] = useState("")

  // A region/figure click can request opening a specific tool tab.
  useEffect(() => {
    const onOpenTool = (e: Event) => {
      const tool = (e as CustomEvent).detail?.tool
      if (tool === "Wiki" || tool === "Chat" || tool === "Pair Buddy") setActiveTab(tool)
    }
    window.addEventListener("studybuddy-open-tool", onOpenTool)
    return () => window.removeEventListener("studybuddy-open-tool", onOpenTool)
  }, [])

  useEffect(() => {
    const onExpandVisual = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.visual) {
        setFullscreenVisual(detail.visual as HTML5VisualPayload)
        setFullscreenVisualRepairCount(Number(detail.repairCount || 0))
      }
    }
    window.addEventListener("studybuddy-expand-visual", onExpandVisual)
    return () => window.removeEventListener("studybuddy-expand-visual", onExpandVisual)
  }, [])

  useEffect(() => {
    const onExpandLesson = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.lesson) {
        setFullscreenLesson(detail.lesson as VisualLessonPayload)
        setFullscreenLessonId(String(detail.lessonId || ""))
        setFullscreenProjectId(String(detail.projectId || ""))
      }
    }
    window.addEventListener("researchmate-expand-lesson", onExpandLesson)
    return () => window.removeEventListener("researchmate-expand-lesson", onExpandLesson)
  }, [])

  useEffect(() => {
    if (!fullscreenVisual && !fullscreenLesson) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      const active = document.activeElement
      const isTyping = active instanceof HTMLElement && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)
      if (isTyping) return
      setFullscreenVisual(null)
      setFullscreenVisualRepairCount(0)
      setFullscreenLesson(null)
      setFullscreenLessonId("")
      setFullscreenProjectId("")
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [fullscreenLesson, fullscreenVisual])

  const node = nodes.find((n) => n.id === activeNodeId)

  // Capture text selections inside the panel and push to contextStore
  // so Infinite Wiki can auto-fire on them
  const handlePanelMouseUp = useCallback(() => {
    const sel = window.getSelection()
    if (activeTab === "Wiki") return
    if (!sel || sel.isCollapsed) {
      return
    }
    const text = sel.toString().trim()
    if (text.length < 3) return
    setSelection([], text, "")
  }, [activeTab, setSelection])


  return (
    <div
      style={{
        width: "40%",
        position: "relative",
        display: "flex",
        flexDirection: "column",
        background: "#FFFFFF",
        borderLeft: "1px solid #E2E8F0",
        boxShadow: "-8px 0 24px rgba(0, 0, 0, 0.05)",
        height: "100%",
        zIndex: 10,
      }}
    >

      {/* Node Status Controls */}
      {node && (
        <div style={{ padding: "12px 16px", borderBottom: "1px solid #E8E0D5", background: "#FDFBF8", flexShrink: 0, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: "#4A5568" }}>
            Status: <span style={{ color: node.data.status === "completed" ? "#38A169" : "#D69E2E" }}>{node.data.status === "completed" ? "Completed" : "Ongoing"}</span>
          </span>
          {node.data.status !== "completed" && (
            <button
              onClick={() => {
                useGraphStore.getState().applyNodePatch({ node_id: node.id, status: "completed" })
                sendEvent("UPDATE_NODE_STATUS", { node_id: node.id, status: "completed" })
              }}
              style={{
                background: "#1A3557",
                color: "#FFFFFF",
                border: "none",
                borderRadius: 4,
                padding: "6px 12px",
                fontSize: 12,
                cursor: "pointer",
                fontWeight: 600
              }}
            >
              Mark Completed
            </button>
          )}
        </div>
      )}

      {/* Main Tab bar */}
      <TabBar
        tabs={["Wiki", "Chat", "Pair Buddy"]}
        active={activeTab}
        onChange={setActiveTab}
        disabledTabs={isDemoMode ? ["Pair Buddy"] : []}
      />

      {/* Tab contents */}
      <div
        style={{
          flex: 1,
          overflow: "auto",
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
        }}
        onMouseUp={handlePanelMouseUp}
      >
        {activeTab === "Pair Buddy" && (
          isDemoMode ? (
            <div style={{ padding: 24, color: "#9CA3AF", fontSize: 13 }}>Pair Buddy is disabled in demo mode.</div>
          ) : (
            <PairBuddyTool key={activeNodeId || "project-pair-buddy"} sendEvent={sendEvent} nodeId={activeNodeId || "project"} nodeLabel="Project papers" />
          )
        )}
        {activeTab === "Chat" && (
          <ChatTool key={activeNodeId || "project-chat"} sendEvent={sendEvent} nodeId={activeNodeId || "project"} nodeLabel={node?.data.label || activeConcept || "Project"} />
        )}
        {activeTab === "Wiki" && (
          <InfiniteWiki isActive={activeTab === "Wiki"} sendEvent={sendEvent} />
        )}
      </div>

      {(fullscreenVisual || fullscreenLesson) && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 1000,
            background: "#FAF7F2",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ display: "flex", justifyContent: "flex-end", padding: "8px 12px", flexShrink: 0 }}>
            <button
              onClick={() => { setFullscreenVisual(null); setFullscreenVisualRepairCount(0); setFullscreenLesson(null); setFullscreenLessonId(""); setFullscreenProjectId("") }}
              title="Close (Esc)"
              style={{
                background: "none",
                border: "1px solid #E8E0D5",
                borderRadius: 6,
                width: 32,
                height: 32,
                cursor: "pointer",
                fontSize: 18,
                color: "#1A3557",
              }}
            >
              ×
            </button>
          </div>
          <div style={{ flex: 1, overflow: "auto", minHeight: 0, padding: "0 20px 20px" }}>
            {fullscreenLesson?.capability === "attention" ? <AttentionLessonView payload={fullscreenLesson} /> : null}
            {fullscreenLesson?.capability === "protein" && fullscreenLessonId && fullscreenProjectId
              ? <ProteinLessonView lessonId={fullscreenLessonId} payload={fullscreenLesson} projectId={fullscreenProjectId} />
              : null}
            {fullscreenLesson?.capability === "nucleic_acid"
              ? <NucleicAcidVisualization lessonId={fullscreenLessonId} payload={fullscreenLesson} projectId={fullscreenProjectId} />
              : null}
            {fullscreenLesson?.capability === "thermodynamics"
              ? <ThermodynamicsVisualization payload={fullscreenLesson} />
              : null}
            {fullscreenLesson?.capability === "differential_equation"
              ? <DifferentialEquationVisualization payload={fullscreenLesson} />
              : null}
            {fullscreenLesson?.capability === "graph_algorithm"
              ? <GraphAlgorithmVisualization payload={fullscreenLesson} />
              : null}
            {fullscreenLesson?.capability === "array_algorithm"
              ? <ArrayAlgorithmVisualization payload={fullscreenLesson} />
              : null}
            {fullscreenLesson?.capability === "composition"
              ? <CompositionVisualization payload={fullscreenLesson} projectId={fullscreenProjectId} lessonId={fullscreenLessonId} />
              : null}
            {!fullscreenLesson && fullscreenVisual
              ? <VisualDispatch visual={fullscreenVisual} nodeId="fullscreen" initialRepairCount={fullscreenVisualRepairCount} />
              : null}
          </div>
        </div>
      )}
    </div>
  )
}
