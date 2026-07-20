import { useEffect, useState } from "react"
import { ProjectStartWindow } from "./components/init/ProjectStartWindow"
import { ManualPage } from "./pages/ManualPage"
import { TreePage } from "./pages/TreePage"
import { useWebSocket } from "./hooks/useWebSocket"
import type { NodeData, KnowledgeEdge } from "./types"
import { FloatingToolbar } from "./components/overlay/FloatingToolbar"
import { useInteractionStore } from "./store/interactionStore"
import { useSelectionGrow } from "./lib/growWords"
import { useGraphStore } from "./store/graphStore"
import { useProjectStore } from "./store/projectStore"

export type AppView = "setup" | "manual" | "tree"

export interface ProjectPaper {
  filename: string
  file_id: string
}

export interface AppSession {
  projectId: string
  topic: string
  intention: string
  nodes: NodeData[]
  edges: KnowledgeEdge[]
  contentFiles: string[]
  papers?: ProjectPaper[]
  activePaperId?: string
  documentId?: string
  lessonCache?: Record<string, string>
}

export default function App() {
  const [view, setView] = useState<AppView>("setup")
  const [session, setProject] = useState<AppSession | null>(null)
  const [checking, setChecking] = useState(true)

  // Single WebSocket at App level -> persists across view transitions
  const { sendEvent } = useWebSocket(session?.projectId ?? null)
  const setDocumentId = useInteractionStore((s) => s.setDocumentId)
  useSelectionGrow()  // word-grow feedback on selected text (chat + notes)

  // On mount, wait briefly for backend to start before showing setup
  useEffect(() => {
    // Small delay so Vite proxy doesn't spam ECONNREFUSED while uvicorn initialises
    const t = setTimeout(() => setChecking(false), 2000)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      console.error("[client-crash] window error", event.error || event.message)
    }
    const onRejection = (event: PromiseRejectionEvent) => {
      console.error("[client-crash] unhandled rejection", event.reason)
    }
    window.addEventListener("error", onError)
    window.addEventListener("unhandledrejection", onRejection)
    return () => {
      window.removeEventListener("error", onError)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [])

  const handleSessionReady = (s: AppSession) => {
    if (session?.projectId !== s.projectId) {
      useGraphStore.getState().reset()
      useProjectStore.getState().reset()
    }
    setProject(s)
    localStorage.setItem("studybuddy_session", JSON.stringify(s))
    if (s.documentId) setDocumentId(s.documentId)
    setView("tree")  // show tree first after upload
  }

  const updateSession = (patch: Partial<AppSession>) => {
    setProject((current) => {
      if (!current) return current
      const next = { ...current, ...patch }
      localStorage.setItem("studybuddy_session", JSON.stringify(next))
      if (next.documentId) setDocumentId(next.documentId)
      return next
    })
  }

  if (checking) {
    return (
      <div style={{ position: "fixed", inset: 0, background: "#FAF7F2", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ color: "#6B7280", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Loading ResearchMate...</span>
      </div>
    )
  }

  return (
    <>
      <div style={{ display: view === "setup" ? "block" : "none", minHeight: "100vh" }}>
        <ProjectStartWindow onSessionReady={handleSessionReady} active={view === "setup"} />
      </div>

      <div style={{ display: view === "tree" ? "block" : "none", minHeight: "100vh" }}>
        <TreePage
          session={session}
          sendEvent={sendEvent}
          onBack={() => setView("setup")}
          onStartStudying={() => setView("manual")}
          onNeedSetup={() => setView("setup")}
          onSessionUpdate={updateSession}
          active={view === "tree"}
        />
      </div>

      {view === "manual" && (
        <>
          <FloatingToolbar />
          <ManualPage
            session={session}
            sendEvent={sendEvent}
            onShowTree={() => setView("tree")}
            onNeedSetup={() => setView("setup")}
          />
        </>
      )}
    </>
  )
}
