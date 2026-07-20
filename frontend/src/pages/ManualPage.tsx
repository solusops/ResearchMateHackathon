import { useCallback, useEffect, useState } from "react"
import { PDFReader } from "../components/reader/PDFReader"
import { ScientificFigurePanel } from "../components/reader/ScientificFigurePanel"
import { ConfirmDialog } from "../components/overlay/ConfirmDialog"
import { Check, FileText } from "@phosphor-icons/react"
import { useGraphStore } from "../store/graphStore"
import { useProjectStore } from "../store/projectStore"
import { useInteractionStore } from "../store/interactionStore"
import { useContextStore } from "../store/contextStore"
import { saveMarkdownFile, sanitizeFilename } from "../lib/fileSystem"
import { clearSessionEverywhere } from "../lib/clearSession"
import type { AppSession, ProjectPaper } from "../App"
import type { NodeData } from "../types"
import type { Edge, Node } from "@xyflow/react"

interface Props {
  session: AppSession | null
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  onShowTree: () => void
  onNeedSetup: () => void
}

export function ManualPage({ session, sendEvent, onShowTree, onNeedSetup }: Props) {
  const { setGraph, nodes } = useGraphStore()
  const { setProject, activeNodeId, activeNodeLabel, setActiveNode, intention } = useProjectStore()
  const { documentId, setDocumentId, isDemoMode } = useInteractionStore()

  // -- Session bootstrap ------------------------------------------------
  const [projectId, setProjectId] = useState<string | null>(null)
  const [topic, setTopic] = useState("ResearchMate")
  const [isIndexing, setIsIndexing] = useState(false)
  const [contentFiles, setContentFiles] = useState<string[]>([])
  const [papers, setPapers] = useState<ProjectPaper[]>([])
  const [activePDFPath, setActivePDFPath] = useState<string | null>(null)
  const [activePDFUrl, setActivePDFUrl] = useState<string | null>(null)

  // For the right panel -> seed from projectStore if coming from TreePage node selection
  const [activeConcept, setActiveConcept] = useState<string | null>(activeNodeLabel || null)
  const [concepts, setConcepts] = useState<string[]>([])

  const isElectron = typeof window !== "undefined" && !!window.electronAPI

  useEffect(() => {
    if (session) {
      applySession(session)
    } else {
      // No session -> nothing to render here, send the student back to Setup
      // rather than trying to guess at a session from shared/leftover state.
      onNeedSetup()
    }
  }, [])

  const applySession = async (s: AppSession) => {
    let livePapers = s.papers ?? s.contentFiles.map((filename) => ({ filename, file_id: filename }))
    let liveContentFiles = s.contentFiles
    try {
      const resp = await fetch(`/projects/${s.projectId}`)
      if (resp.ok) {
        const project = await resp.json() as { files: ProjectPaper[] }
        livePapers = project.files
        liveContentFiles = project.files.map((file) => file.filename)
      }
    } catch {
      // Keep the session snapshot if the registry refresh is unavailable.
    }
    setProjectId(s.projectId)
    setTopic(s.topic)
    setProject(s.projectId, s.topic, s.intention)
    applyNodes(s.nodes)
    setPapers(livePapers)
    setContentFiles(liveContentFiles)
    setIsIndexing(false)
    const selectedPaper = livePapers.find((paper) => paper.file_id === s.activePaperId) ?? livePapers[0]
    if (selectedPaper) {
      await loadPDF(s.projectId, selectedPaper)
    }
  }

  const applyNodes = (nodes: NodeData[]) => {
    const flowNodes: Node<NodeData>[] = nodes.map((n, i) => ({
      id: n.id,
      type: "concept",
      position: { x: i * 200, y: 0 },
      data: { ...n, _animIndex: i },
    }))
    const edges: Edge[] = nodes.flatMap((n) =>
      (n.children_ids ?? []).map((cid) => ({
        id: `${n.id}-${cid}`,
        source: n.id,
        target: cid,
        type: "smoothstep",
      }))
    )
    setGraph(flowNodes, edges)
  }

  const loadPDF = async (sid: string, paper: ProjectPaper) => {
    setDocumentId(paper.file_id)
    if (isElectron) {
      // Each project has its own upload folder: ~/.studybuddy/projects/uploads/{projectId}/
      const homeDir = await window.electronAPI!.getHomeDir()
      const filePath = `${homeDir}/.studybuddy/projects/uploads/${sid}/${paper.filename}`.replace(/\\/g, "/")
      setActivePDFPath(filePath)
      const url = await window.electronAPI!.getFileUrl(filePath)
      setActivePDFUrl(url)
    } else {
      // Browser mode -> backend serves this session's own upload folder
      setActivePDFPath(`${sid}/${paper.filename}`)
      setActivePDFUrl(`/library/file/${sid}/${encodeURIComponent(paper.filename)}`)
    }
  }

  // -- WebSocket -- sendEvent is provided by parent App (single connection) --

  // Listen for session complete
  useEffect(() => {
    const handler = async (e: Event) => {
      const detail = (e as CustomEvent).detail
      const home = isElectron ? await window.electronAPI!.getHomeDir() : "~"
      await saveMarkdownFile(
        `${home}/.studybuddy/summaries/${sanitizeFilename(topic)}_Summary.md`,
        detail.markdown
      )
    }
    window.addEventListener("session-complete", handler)
    return () => window.removeEventListener("session-complete", handler)
  }, [topic, isElectron])

  // -- Concept highlighting -----------------------------------------------
  const handlePageTextReady = useCallback(
    async (_pageNum: number, text: string) => {
      if (!text.trim() || concepts.length > 0) return  // already have concepts
      try {
        const resp = await fetch("/library/highlight-concepts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ page_text: text, intention }),
        })
        const { concepts: found } = await resp.json()
        setConcepts((prev) => {
          const merged = [...new Set([...prev, ...found])]
          return merged.slice(0, 30)  // cap for performance
        })
      } catch { /* ignore */ }
    },
    [concepts.length, intention]
  )

  const handleConceptClick = useCallback(
    (concept: string) => {
      setActiveConcept(concept)
      // Pick a node id so node-scoped tools (Chat) stay usable.
      const { nodes } = useGraphStore.getState()
      const match = nodes.find((n) =>
        n.data.label.toLowerCase().includes(concept.toLowerCase()) ||
        concept.toLowerCase().includes(n.data.label.toLowerCase())
      )
      const nodeId = match?.id ?? `concept-${concept.toLowerCase().replace(/\s+/g, "-")}`
      setActiveNode(nodeId, concept)
      // Transfer context exactly like a manual text selection, then open Infinite Wiki
      // (it auto-fires on the new selection; Chat also picks up the context chip).
      useContextStore.getState().setSelection([], concept, "")
      window.dispatchEvent(new CustomEvent("studybuddy-open-tool", { detail: { tool: "Infinite Wiki" } }))
    },
    [setActiveNode]
  )

  const [isCommitting, setIsCommitting] = useState(false)
  const [commitDone, setCommitDone] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)

  const commitProject = async () => {
    if (isCommitting || isDemoMode) return
    setIsCommitting(true)
    setCommitDone(false)
    const onDone = () => { setIsCommitting(false); setCommitDone(true) }
    window.addEventListener("evaluation-done", onDone, { once: true })
    
    // Convert canvas nodes/edges to the format expected by the backend evaluate
    sendEvent("COMMIT_PROJECT", {
      topic, intention,
      document_id: documentId || "", content_files: contentFiles,
    })
  }

  const clearSession = async () => {
    await clearSessionEverywhere(projectId, documentId)
    setShowClearConfirm(false)
    onNeedSetup()
  }

  // -- Render -------------------------------------------------------------
  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", background: "#FAF7F2" }}>
      {/* Top bar */}
      <div style={{
        height: 48,
        background: "#FFFFFF",
        borderBottom: "1px solid #E8E0D5",
        display: "flex",
        alignItems: "center",
        padding: "0 16px",
        gap: 12,
        flexShrink: 0,
      }}>
        {/* App name */}
        <span style={{ fontFamily: "'Libre Caslon Text', Georgia, serif", fontWeight: 700, color: "#1A3557", fontSize: 17, marginRight: 8 }}>
          ResearchMate
        </span>

        {/* Document title -> prefer the live-generated root node label over the raw
            topic placeholder (which is "Study Session" whenever Topic was left blank) */}
        <span style={{ color: "#1A1A2E", fontSize: 15, fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {nodes.find((n) => n.data.depth === 0)?.data.label || topic}
        </span>

        {/* Indexing badge */}
        {isIndexing && (
          <span style={{
            background: "#EEF3F8",
            color: "#4A7FB5",
            fontSize: 13,
            padding: "3px 10px",
            borderRadius: 20,
            fontWeight: 500,
          }}>
            Indexing documents…
          </span>
        )}

        {/* File tabs */}
        <div style={{
          display: "flex",
          gap: 4,
          overflowX: "auto",
          maxWidth: "min(44vw, 520px)",
          paddingBottom: 2,
          scrollbarWidth: "thin",
        }}>
          {papers.map((paper) => (
            <button
              key={paper.file_id}
              onClick={() => projectId && loadPDF(projectId, paper)}
              style={{
                background: activePDFPath?.endsWith(paper.filename) ? "#EEF3F8" : "transparent",
                color: activePDFPath?.endsWith(paper.filename) ? "#1A3557" : "#6B7280",
                border: "1px solid",
                borderColor: activePDFPath?.endsWith(paper.filename) ? "#1A3557" : "#E8E0D5",
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 13,
                cursor: "pointer",
                fontWeight: activePDFPath?.endsWith(paper.filename) ? 600 : 400,
                maxWidth: 120,
                flex: "0 0 auto",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {paper.filename.replace(/\.[^.]+$/, "")}
            </button>
          ))}
        </div>

        {/* Tree button */}
        <button
          onClick={onShowTree}
          style={{
            background: "transparent",
            color: "#1A3557",
            border: "1.5px solid #1A3557",
            borderRadius: 8,
            padding: "5px 14px",
            fontSize: 14,
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          Curriculum
        </button>

        {/* Commit */}
        <div style={{ position: "relative" }}>
          <button
            onClick={commitProject}
            disabled={isCommitting || isDemoMode}
            title={isDemoMode ? "Disabled in demo mode" : "Commit work against skill tree"}
            style={{
              background: isCommitting ? "#E8E0D5" : isDemoMode ? "#E8E0D5" : "#1A3557",
              color: isCommitting ? "#9CA3AF" : isDemoMode ? "#D1D5DB" : "#FAF7F2",
              border: "none",
              borderRadius: 6,
              padding: "6px 14px",
              fontFamily: "'Inter', sans-serif",
              fontSize: 14,
              fontWeight: 500,
              cursor: isCommitting || isDemoMode ? "not-allowed" : "pointer",
              transition: "all 0.2s"
            }}
          >
            {isCommitting ? "Committing…" : commitDone ? <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>Committed <Check size={14} /></span> : "Commit"}
          </button>
        </div>

        {/* Clear */}
        <button
          onClick={() => setShowClearConfirm(true)}
          title="Delete session and start fresh"
          style={{
            background: "transparent",
            color: "#9CA3AF",
            border: "1px solid #E8E0D5",
            borderRadius: 8,
            padding: "5px 14px",
            fontSize: 14,
            cursor: "pointer",
          }}
        >
          Clear
        </button>
      </div>

      {showClearConfirm && (
        <ConfirmDialog
          title="Clear this session?"
          message="This permanently deletes your curriculum tree, lessons, flashcards, quiz progress, notes, and the uploaded document for this session. This cannot be undone."
          confirmLabel="Clear everything"
          onConfirm={clearSession}
          onCancel={() => setShowClearConfirm(false)}
        />
      )}

      {/* Main split view */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {/* Left: PDF viewer */}
        {activePDFUrl ? (
          <PDFReader
            fileUrl={activePDFUrl}
            concepts={concepts}
            onPageTextReady={handlePageTextReady}
            onConceptClick={handleConceptClick}
            documentId={documentId || undefined}
            projectId={projectId || undefined}
          />
        ) : (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const file = Array.from(e.dataTransfer.files).find((f) => f.name.endsWith(".pdf"))
              if (file) {
                const url = URL.createObjectURL(file)
                setActivePDFUrl(url)
                setActivePDFPath(file.name)
              }
            }}
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexDirection: "column",
              gap: 16,
              color: "#9CA3AF",
              border: "2px dashed #E8E0D5",
              margin: 24,
              borderRadius: 16,
              cursor: "default",
            }}
          >
            <div style={{ opacity: 0.4 }}><FileText size={40} /></div>
            <p style={{ margin: 0, fontSize: 16, fontFamily: "'Libre Caslon Text', Georgia, serif", color: "#6B7280", textAlign: "center" }}>
              {isElectron ? "Loading document…" : "Drop a PDF here to view it"}
            </p>
            {!isElectron && (
              <p style={{ margin: 0, fontSize: 14, color: "#D1C9C0", textAlign: "center", maxWidth: 320 }}>
                Or open in Electron for automatic PDF loading from your library.
              </p>
            )}
          </div>
        )}

        {/* Right: Scientific figure panel */}
        <ScientificFigurePanel
          activeConcept={activeConcept}
          activeNodeId={activeNodeId}
          sendEvent={sendEvent}
        />
      </div>
    </div>
  )
}
