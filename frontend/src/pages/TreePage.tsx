import { useCallback, useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import {
  ArrowLeft,
  ArrowRight,
  ArrowsClockwise as RefreshCw,
  Check,
  FileText,
  Plus,
  SpinnerGap as Loader2,
  Trash as Trash2,
  X,
} from "@phosphor-icons/react"
import { CitationDetailPanel } from "../components/graph/CitationDetailPanel"
import { CitationGraphView } from "../components/graph/CitationGraphView"
import { CitationPaperList } from "../components/graph/CitationPaperList"
import { KnowledgeGraph } from "../components/graph/KnowledgeGraph"
import { ConfirmDialog } from "../components/overlay/ConfirmDialog"
import { clearSessionEverywhere } from "../lib/clearSession"
import { useGraphStore } from "../store/graphStore"
import { useInteractionStore } from "../store/interactionStore"
import { useProjectStore } from "../store/projectStore"
import type { AppSession } from "../App"
import type { CitationExplorationDelta, CitationExplorationResponse, CitationGraphNode, CitationGraphPayload, NodeData, PaperAcquisitionResponse, ProjectDetail } from "../types"
import type { Edge, Node } from "@xyflow/react"

interface Props {
  session: AppSession | null
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  onBack: () => void
  onStartStudying: () => void
  onNeedSetup: () => void
  onSessionUpdate: (patch: Partial<AppSession>) => void
  active?: boolean
}

function toFlowNodes(rawNodes: NodeData[]): Node<NodeData>[] {
  return rawNodes.map((node, index) => ({
    id: node.id,
    type: "concept",
    position: { x: index * 200, y: 0 },
    data: { ...node, _animIndex: index },
  }))
}

function toFlowEdges(rawNodes: NodeData[], rawEdges?: any[]): Edge[] {
  if (rawEdges?.length) {
    return rawEdges.map((edge) => ({
      id: `${edge.source}-${edge.target}`,
      source: edge.source,
      target: edge.target,
      type: "smoothstep",
      data: { relationship: edge.relationship },
    }))
  }
  return rawNodes.flatMap((node) =>
    (node.children_ids ?? []).map((childId) => ({
      id: `${node.id}-${childId}`,
      source: node.id,
      target: childId,
      type: "smoothstep",
    }))
  )
}

async function readError(resp: Response, fallback: string): Promise<string> {
  const body = await resp.json().catch(() => null)
  return body?.detail || fallback
}

function defaultCitationSeed(graph: CitationGraphPayload | null): string | null {
  if (!graph?.nodes.length) return null
  const degree = new Map(graph.nodes.map((node) => [node.id, 0]))
  graph.edges.forEach((edge) => {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  })
  return [...graph.nodes].sort((a, b) =>
    (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)
      || (b.cited_by ?? 0) - (a.cited_by ?? 0)
      || a.id.localeCompare(b.id)
  )[0]?.id ?? null
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const merged = new Map(current.map((item) => [item.id, item]))
  incoming.forEach((item) => merged.set(item.id, item))
  return [...merged.values()]
}

export function TreePage({ session, sendEvent, onBack, onStartStudying, onNeedSetup, onSessionUpdate, active = true }: Props) {
  const { nodes, setGraph } = useGraphStore()
  const { setActiveNode } = useProjectStore()
  const { isDemoMode } = useInteractionStore()

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [graphMode, setGraphMode] = useState<"paper" | "citation">("paper")
  const [citationGraph, setCitationGraph] = useState<CitationGraphPayload | null>(null)
  const [citationExploration, setCitationExploration] = useState<CitationExplorationResponse | null>(null)
  const [citationSeedId, setCitationSeedId] = useState<string | null>(null)
  const [selectedCitationId, setSelectedCitationId] = useState<string | null>(null)
  const [hoveredCitationId, setHoveredCitationId] = useState<string | null>(null)
  const [citationLoading, setCitationLoading] = useState(false)
  const [citationMapping, setCitationMapping] = useState(false)
  const [citationError, setCitationError] = useState("")
  const [activePaperId, setActivePaperId] = useState<string>("")
  const [buildingGraph, setBuildingGraph] = useState(false)
  const [updatingPapers, setUpdatingPapers] = useState(false)
  const [paperError, setPaperError] = useState("")
  const [recentPaperIds, setRecentPaperIds] = useState<Set<string>>(() => new Set())
  const [refinementText, setRefinementText] = useState("")
  const [isRefining, setIsRefining] = useState(false)
  const [refineError, setRefineError] = useState("")
  const [isCommitting, setIsCommitting] = useState(false)
  const [commitDone, setCommitDone] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const graphCacheRef = useRef<Record<string, { nodes: Node<NodeData>[]; edges: Edge[] }>>({})
  const activePaperIdRef = useRef("")
  const citationRequestRef = useRef(0)
  const citationProjectIdRef = useRef(session?.projectId ?? "")
  const citationDetailRequestsRef = useRef(new Set<string>())

  const selectedNode = nodes.find((node) => node.id === selectedId)
  const papers = session?.papers?.length
    ? session.papers
    : (session?.contentFiles ?? []).map((filename, index) => ({ filename, file_id: index === 0 ? (session?.documentId ?? filename) : filename }))
  const activePaper = papers.find((paper) => paper.file_id === activePaperId) ?? papers[0] ?? null
  const hasMaterial = papers.length > 0
  const canStudy = hasMaterial && nodes.length > 0
  const activeCitationGraph = citationExploration?.graph ?? citationGraph
  const selectedCitationStillExists = Boolean(selectedCitationId && activeCitationGraph?.nodes.some((node) => node.id === selectedCitationId))
  const effectiveSelectedCitationId = selectedCitationStillExists ? selectedCitationId : null
  const selectedCitation = activeCitationGraph?.nodes.find((node) => node.id === effectiveSelectedCitationId) ?? null

  const snapshotActiveGraph = useCallback((paperId = activePaperIdRef.current) => {
    if (!paperId) return
    const current = useGraphStore.getState()
    if (!current.nodes.length) return
    graphCacheRef.current[paperId] = { nodes: current.nodes, edges: current.edges }
  }, [])

  const selectPaper = useCallback((paperId: string) => {
    if (paperId === activePaperIdRef.current) return
    snapshotActiveGraph()
    setActivePaperId(paperId)
  }, [snapshotActiveGraph])

  useEffect(() => {
    if (!active) return
    if (session?.activePaperId && papers.some((paper) => paper.file_id === session.activePaperId)) {
      setActivePaperId(session.activePaperId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, session?.projectId])

  useEffect(() => {
    if (!active) return
    activePaperIdRef.current = activePaperId
    if (!session) {
      onNeedSetup()
      return
    }
    if (!hasMaterial) return
    if (!activePaperId && papers[0]) {
      setActivePaperId(papers[0].file_id)
      return
    }
    if (!activePaperId) return
    const cached = graphCacheRef.current[activePaperId]
    if (cached) {
      setGraph(cached.nodes, cached.edges)
      setSelectedId(null)
      setBuildingGraph(false)
      onSessionUpdate({ activePaperId })
      return
    }
    if (session.nodes?.length) {
      setGraph(toFlowNodes(session.nodes), toFlowEdges(session.nodes, session.edges))
      snapshotActiveGraph(activePaperId)
      return
    }
    useGraphStore.getState().reset()
    setSelectedId(null)
    setBuildingGraph(true)
    sendEvent("BUILD_GRAPH", {
      intention: session.intention ?? "learn",
      topic: activePaper?.filename ?? session.topic ?? "",
      document_id: activePaperId,
    })
    onSessionUpdate({ activePaperId })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, activePaperId])

  useEffect(() => {
    if (!active) return
    const onDone = () => {
      setBuildingGraph(false)
      snapshotActiveGraph()
    }
    window.addEventListener("graph-build-done", onDone)
    return () => window.removeEventListener("graph-build-done", onDone)
  }, [active, snapshotActiveGraph])

  const applyProjectDetail = useCallback((project: ProjectDetail, addedIds: string[] = []) => {
    onSessionUpdate({
      contentFiles: project.files.map((file) => file.filename),
      papers: project.files,
      documentId: project.document_id || "",
    })
    if (addedIds.length) {
      setRecentPaperIds((current) => new Set([...Array.from(current), ...addedIds]))
      setActivePaperId(addedIds[0])
      return addedIds
    }
    if (!project.files.some((file) => file.file_id === activePaperId)) {
      setActivePaperId(project.files[0]?.file_id ?? "")
    }
    return addedIds
  }, [activePaperId, onSessionUpdate])

  useEffect(() => {
    citationProjectIdRef.current = session?.projectId ?? ""
    citationRequestRef.current += 1
    setCitationGraph(null)
    setCitationExploration(null)
    setCitationSeedId(null)
    setSelectedCitationId(null)
    setHoveredCitationId(null)
    setCitationLoading(false)
    setCitationMapping(false)
    setCitationError("")
    citationDetailRequestsRef.current.clear()
  }, [session?.projectId])

  const loadCitationGraph = useCallback(async (refresh = false) => {
    const projectId = session?.projectId
    if (!projectId) return
    const requestId = ++citationRequestRef.current
    setCitationLoading(true)
    setCitationError("")
    try {
      const resp = refresh
        ? await fetch("/api/citation-graph/refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ project_id: projectId }),
          })
        : await fetch(`/api/citation-graph?project_id=${encodeURIComponent(projectId)}`)
      if (!resp.ok) throw new Error(await readError(resp, "Could not load citation graph"))
      const graph = await resp.json() as CitationGraphPayload
      if (citationRequestRef.current !== requestId || citationProjectIdRef.current !== projectId) return
      setCitationGraph(graph)
      setCitationExploration(null)
      setCitationSeedId(defaultCitationSeed(graph))
    } catch (err) {
      if (citationRequestRef.current !== requestId || citationProjectIdRef.current !== projectId) return
      setCitationError(err instanceof Error ? err.message : String(err))
    } finally {
      if (citationRequestRef.current === requestId && citationProjectIdRef.current === projectId) {
        setCitationLoading(false)
      }
    }
  }, [session?.projectId])

  useEffect(() => {
    if (!active) return
    if (graphMode === "citation" && !citationGraph) void loadCitationGraph(false)
  }, [active, citationGraph, graphMode, loadCitationGraph])

  useEffect(() => {
    if (!active) return
    const onReady = (event: Event) => {
      const detail = (event as CustomEvent<CitationGraphPayload>).detail
      if (detail?.project_id === session?.projectId && detail.project_id === citationProjectIdRef.current) {
        setCitationGraph(detail)
        setCitationSeedId(defaultCitationSeed(detail))
        setCitationLoading(false)
        setSelectedCitationId((current) => current && detail.nodes.some((node) => node.id === current) ? current : null)
      }
    }
    window.addEventListener("citation-graph-ready", onReady)
    return () => window.removeEventListener("citation-graph-ready", onReady)
  }, [active, session?.projectId])

  const reconcilePaperAdded = useCallback((response: PaperAcquisitionResponse) => {
    const project = response.project
    if (!project || project.project_id !== session?.projectId) return
    const existingIds = new Set(papers.map((paper) => paper.file_id))
    const addedIds = project.files.map((file) => file.file_id).filter((fileId) => !existingIds.has(fileId))
    const graph = response.citation_graph
    const hasAuthoritativeGraph = Boolean(graph && graph.project_id === project.project_id)
    citationRequestRef.current += 1
    applyProjectDetail(project, addedIds)
    if (response.recovery_required || response.partial) {
      setCitationError(response.message || "Paper membership changed. Refresh the citation graph to recover.")
      setCitationLoading(false)
    }
    if (!graph || !hasAuthoritativeGraph) {
      // The acquisition response didn't carry a fresh graph (e.g. the
      // post-download refresh hit a transient provider error server-side).
      // Falling through here previously left the old graph/exploration view
      // on screen with no indication the new paper wasn't reflected yet.
      void loadCitationGraph(true)
      return
    }
    const addedNode = graph.nodes.find((candidate) => candidate.source_file_ids.some((fileId) => addedIds.includes(fileId)))
    setCitationGraph(graph)
    setCitationExploration(null)
    setCitationSeedId(defaultCitationSeed(graph))
    if (!response.recovery_required && !response.partial) {
      setCitationError("")
    }
    setCitationLoading(false)
    setSelectedCitationId(addedNode?.id ?? null)
    setHoveredCitationId(null)
  }, [applyProjectDetail, loadCitationGraph, papers, session?.projectId])

  useEffect(() => {
    const onPaperAdded = (event: Event) => {
      reconcilePaperAdded((event as CustomEvent<PaperAcquisitionResponse>).detail)
    }
    window.addEventListener("project-paper-added", onPaperAdded)
    return () => window.removeEventListener("project-paper-added", onPaperAdded)
  }, [reconcilePaperAdded])

  const addPapers = async (incoming: FileList | null) => {
    if (!session || !incoming?.length || updatingPapers) return
    setUpdatingPapers(true)
    setPaperError("")
    const previousIds = new Set(papers.map((paper) => paper.file_id))
    try {
      const form = new FormData()
      Array.from(incoming).forEach((file) => form.append("files", file))
      const resp = await fetch(`/projects/${session.projectId}/files`, { method: "POST", body: form })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to add papers"))
      const project = await resp.json() as ProjectDetail
      const addedIds = project.files.map((file) => file.file_id).filter((id) => !previousIds.has(id))
      applyProjectDetail(project, addedIds)
      if (graphMode === "citation") void loadCitationGraph(true)
    } catch (err) {
      setPaperError(err instanceof Error ? err.message : String(err))
    } finally {
      setUpdatingPapers(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const removeActivePaper = async () => {
    if (!session || !activePaper || updatingPapers) return
    setUpdatingPapers(true)
    setPaperError("")
    try {
      const resp = await fetch(`/projects/${session.projectId}/files/${activePaper.file_id}`, { method: "DELETE" })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to remove paper"))
      const project = await resp.json() as ProjectDetail
      applyProjectDetail(project)
      useGraphStore.getState().reset()
      setSelectedId(null)
      if (graphMode === "citation") void loadCitationGraph(true)
    } catch (err) {
      setPaperError(err instanceof Error ? err.message : String(err))
    } finally {
      setUpdatingPapers(false)
    }
  }

  const handleNodeClick = useCallback(
    (id: string, label: string) => {
      setSelectedId(id)
      setActiveNode(id, label)
    },
    [setActiveNode]
  )

  const openCitationNode = useCallback((id: string) => {
    setSelectedCitationId(id)
  }, [])

  const seedCitationNode = useCallback((id: string) => {
    setCitationSeedId(id)
    setSelectedCitationId(id)
  }, [])

  const enrichCitationEdges = useCallback(async (neighborhoodKey: string, requestId: number) => {
    const projectId = session?.projectId
    if (!projectId || !neighborhoodKey) return
    setCitationMapping(true)
    try {
      const response = await fetch("/api/citation-graph/explore/enrich-edges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, neighborhood_key: neighborhoodKey }),
      })
      if (!response.ok) throw new Error(await readError(response, "Could not map paper connections"))
      const delta = await response.json() as CitationExplorationDelta
      if (citationRequestRef.current !== requestId || citationProjectIdRef.current !== projectId) return
      setCitationExploration((current) => current?.neighborhood_key === delta.neighborhood_key ? {
        ...current,
        graph: {
          ...current.graph,
          nodes: mergeById(current.graph.nodes, delta.nodes),
          edges: mergeById(current.graph.edges, delta.edges),
          warnings: [...new Set([...current.graph.warnings, ...delta.warnings])],
        },
        induced_state: delta.induced_state,
      } : current)
    } catch (error) {
      if (citationRequestRef.current === requestId) {
        setCitationError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (citationRequestRef.current === requestId) setCitationMapping(false)
    }
  }, [session?.projectId])

  const applyExploration = useCallback((exploration: CitationExplorationResponse, requestId: number) => {
    setCitationExploration(exploration)
    setCitationSeedId(exploration.seed_id)
    setSelectedCitationId(exploration.seed_id)
    setHoveredCitationId(null)
    if (exploration.induced_state === "pending") {
      void enrichCitationEdges(exploration.neighborhood_key, requestId)
    }
  }, [enrichCitationEdges])

  const exploreCitation = useCallback(async (candidateId: string) => {
    const projectId = session?.projectId
    if (!projectId || !candidateId) return
    const requestId = ++citationRequestRef.current
    setCitationLoading(true)
    setCitationError("")
    try {
      const response = await fetch("/api/citation-graph/explore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, candidate_id: candidateId }),
      })
      if (!response.ok) throw new Error(await readError(response, "Could not explore this paper"))
      const exploration = await response.json() as CitationExplorationResponse
      if (citationRequestRef.current !== requestId || citationProjectIdRef.current !== projectId) return
      applyExploration(exploration, requestId)
    } catch (error) {
      setCitationError(error instanceof Error ? error.message : String(error))
    } finally {
      setCitationLoading(false)
    }
  }, [applyExploration, session?.projectId])

  const exploreAuthor = useCallback(async (candidateId: string, authorIndex: number) => {
    const projectId = session?.projectId
    if (!projectId || !candidateId) return
    const requestId = ++citationRequestRef.current
    setCitationLoading(true)
    setCitationError("")
    try {
      const response = await fetch("/api/citation-graph/explore/authors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, candidate_id: candidateId, author_index: authorIndex }),
      })
      if (!response.ok) throw new Error(await readError(response, "Could not open this author's papers"))
      const exploration = await response.json() as CitationExplorationResponse
      if (citationRequestRef.current !== requestId || citationProjectIdRef.current !== projectId) return
      applyExploration(exploration, requestId)
    } catch (error) {
      if (citationRequestRef.current === requestId) setCitationError(error instanceof Error ? error.message : String(error))
    } finally {
      if (citationRequestRef.current === requestId) setCitationLoading(false)
    }
  }, [applyExploration, session?.projectId])

  useEffect(() => {
    const projectId = session?.projectId
    const candidateId = typeof selectedCitation?.metadata?.external_candidate_id === "string"
      ? selectedCitation.metadata.external_candidate_id
      : ""
    if (!projectId || !citationExploration || !selectedCitation || !candidateId) return
    if (selectedCitation.metadata?.metadata_quality === "rich" || citationDetailRequestsRef.current.has(candidateId)) return
    citationDetailRequestsRef.current.add(candidateId)
    const neighborhoodKey = citationExploration.neighborhood_key
    void (async () => {
      try {
        const response = await fetch("/api/citation-graph/explore/details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: projectId, candidate_id: candidateId }),
        })
        if (!response.ok) throw new Error(await readError(response, "Could not load paper details"))
        const node = await response.json() as CitationGraphNode
        if (citationProjectIdRef.current !== projectId) return
        setCitationExploration((current) => current?.neighborhood_key === neighborhoodKey ? {
          ...current,
          graph: { ...current.graph, nodes: mergeById(current.graph.nodes, [node]) },
        } : current)
      } catch (error) {
        if (citationProjectIdRef.current === projectId) setCitationError(error instanceof Error ? error.message : String(error))
      }
    })()
  }, [citationExploration, selectedCitation, session?.projectId])

  const downloadCitation = useCallback(async (candidateId: string): Promise<PaperAcquisitionResponse | null> => {
    const projectId = session?.projectId
    if (!projectId || !candidateId) return null
    const response = await fetch("/api/citation-graph/explore/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: projectId, candidate_id: candidateId }),
    })
    const body = await response.json().catch(() => null) as PaperAcquisitionResponse | null
    if (!response.ok || !body) throw new Error(body?.message || "Download failed.")
    return body
  }, [session?.projectId])

  const openPaperSource = useCallback((fileId: string) => {
    if (!fileId) return
    setActivePaperId(fileId)
    onSessionUpdate({ activePaperId: fileId })
    onStartStudying()
  }, [onSessionUpdate, onStartStudying])

  const refineTree = async () => {
    if (!refinementText.trim() || !session || !hasMaterial) return
    setRefineError("")
    setIsRefining(true)
    try {
      const { nodes: currentNodes, edges: currentEdges } = useGraphStore.getState()
      const resp = await fetch("/library/refine-tree", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: session.projectId,
          user_feedback: refinementText,
          intention: session.intention,
          document_id: session.documentId ?? "",
          current_nodes: currentNodes.map((node) => ({
            id: node.data.id,
            label: node.data.label,
            description: node.data.description,
            depth: node.data.depth,
            parent_id: node.data.parent_id,
            children_ids: node.data.children_ids,
            status: node.data.status,
            document_ids: node.data.document_ids,
            origin: node.data.origin,
          })),
          current_edges: currentEdges.map((edge) => ({
            source: edge.source,
            target: edge.target,
            relationship: edge.data?.relationship ?? "depends_on",
          })),
        }),
      })
      if (!resp.ok) {
        const body = await resp.json().catch(() => null)
        throw new Error(body?.detail || "Could not refine the graph")
      }
      const { nodes: newNodes, edges: newEdges } = await resp.json()
      setGraph(toFlowNodes(newNodes), toFlowEdges(newNodes, newEdges))
      setRefinementText("")
    } catch (err) {
      setRefineError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsRefining(false)
    }
  }

  const commitProject = () => {
    if (isCommitting || isDemoMode || !session || !canStudy) return
    setIsCommitting(true)
    setCommitDone(false)
    const onDone = () => { setIsCommitting(false); setCommitDone(true) }
    window.addEventListener("evaluation-done", onDone, { once: true })
    sendEvent("COMMIT_PROJECT", {
      topic: session.topic,
      intention: session.intention,
      document_id: session.documentId ?? "",
      content_files: session.contentFiles ?? [],
    })
  }

  const markSelectedCompleted = () => {
    if (!selectedNode) return
    useGraphStore.getState().applyNodePatch({ node_id: selectedNode.id, status: "completed" })
    sendEvent("UPDATE_NODE_STATUS", { node_id: selectedNode.id, status: "completed" })
  }

  const startStudying = () => {
    if (!canStudy) return
    if (activePaperId) {
      onSessionUpdate({ activePaperId })
    }
    const target = selectedNode ?? nodes.find((node) => node.data.depth > 0) ?? nodes[0]
    if (target) {
      setSelectedId(target.id)
      setActiveNode(target.id, target.data.label)
    }
    onStartStudying()
  }

  const clearSession = async () => {
    await clearSessionEverywhere(session?.projectId ?? null, session?.documentId ?? null)
    setShowClearConfirm(false)
    onNeedSetup()
  }

  const disabledSurfaceStyle: CSSProperties = {
    background: "#F3F0EA",
    color: "#9CA3AF",
    border: "1px solid #E8E0D5",
    borderRadius: 6,
    padding: "4px 12px",
    fontSize: 14,
    fontWeight: 600,
    cursor: "not-allowed",
  }

  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", background: "#FAF7F2" }}>
      <div style={{ height: 48, background: "#FFFFFF", borderBottom: "1px solid #E8E0D5", display: "flex", alignItems: "center", padding: "0 16px", gap: 12, flexShrink: 0 }}>
        <button
          onClick={onBack}
          style={{ background: "transparent", color: "#1A3557", border: "none", cursor: "pointer", fontSize: 20, padding: "0 8px 0 0", lineHeight: 1 }}
          aria-label="Back to Projects"
          title="Back to Projects"
        >
          <ArrowLeft size={16} />
        </button>

        <div style={{ display: "flex", gap: 8, flex: 1, alignItems: "center" }}>
          <button
            onClick={() => setGraphMode("paper")}
            style={{
              background: graphMode === "paper" ? "#1A3557" : "#FFFFFF",
              color: graphMode === "paper" ? "white" : "#1A3557",
              border: "1px solid #1A3557",
              borderRadius: 6,
              padding: "4px 12px",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Knowledge Graph
          </button>
          <button
            onClick={() => setGraphMode("citation")}
            title="Citation Graph"
            style={{
              background: graphMode === "citation" ? "#1A3557" : "#FFFFFF",
              color: graphMode === "citation" ? "white" : "#1A3557",
              border: "1px solid #1A3557",
              borderRadius: 6,
              padding: "4px 12px",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Citation Graph
          </button>
          <button disabled title="Draft Review is not available in this build" style={disabledSurfaceStyle}>Draft Review</button>
        </div>

        <span style={{ color: "#9CA3AF", fontSize: 14 }}>
          Click a node to inspect it. Study starts below.
        </span>
        <button disabled title="Report is not available in this build" style={disabledSurfaceStyle}>Report</button>
        <button disabled title="Evaluation is not available in this build" style={disabledSurfaceStyle}>Evaluation</button>

        <div style={{ position: "relative" }}>
          <button
            onClick={commitProject}
            disabled={isCommitting || isDemoMode || !canStudy}
            title={isDemoMode ? "Disabled in demo mode" : !canStudy ? "Add material and build a graph before committing" : "Commit work against skill tree"}
            style={{
              background: isCommitting || isDemoMode || !canStudy ? "#E8E0D5" : "#1A3557",
              color: isCommitting || isDemoMode || !canStudy ? "#9CA3AF" : "#FAF7F2",
              border: "none",
              borderRadius: 6,
              padding: "6px 14px",
              fontFamily: "'Inter', sans-serif",
              fontSize: 14,
              fontWeight: 500,
              cursor: isCommitting || isDemoMode || !canStudy ? "not-allowed" : "pointer",
            }}
          >
            {isCommitting ? "Committing..." : commitDone ? <span className="ink-stamp" style={{ color: "#FAF7F2", borderColor: "currentColor" }}>Committed <Check size={14} /></span> : "Commit"}
          </button>
        </div>

        <button
          onClick={() => setShowClearConfirm(true)}
          title="Delete project work and start fresh"
          style={{ background: "transparent", color: "#9CA3AF", border: "1px solid #E8E0D5", borderRadius: 6, padding: "4px 12px", fontSize: 14, cursor: "pointer" }}
        >
          Clear
        </button>
      </div>

      {showClearConfirm && (
        <ConfirmDialog
          title="Clear this project?"
          message="This deletes the local graph, notes, generated study material, and uploaded files for this project. This cannot be undone."
          confirmLabel="Clear everything"
          onConfirm={clearSession}
          onCancel={() => setShowClearConfirm(false)}
        />
      )}

      {hasMaterial && (
        <div style={{ height: 46, background: "#FFFFFF", borderBottom: "1px solid #E8E0D5", display: "flex", alignItems: "center", gap: 8, padding: "0 16px", flexShrink: 0, overflowX: "auto" }}>
          <span style={{ color: "#6B7280", fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", flexShrink: 0 }}>
            Paper graphs
          </span>
          {papers.map((paper, index) => {
            const active = activePaper?.file_id === paper.file_id
            const recent = recentPaperIds.has(paper.file_id)
            return (
              <button
                key={paper.file_id}
                onClick={() => selectPaper(paper.file_id)}
                title={paper.filename}
                style={{
                  height: 30,
                  maxWidth: 220,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  border: active ? "1.5px solid #1A3557" : recent ? "1px dashed #9CA3AF" : "1px solid #E8E0D5",
                  borderRadius: 6,
                  padding: "0 10px",
                  background: active ? "#EEF3F8" : recent ? "#F3F0EA" : "#FFFFFF",
                  color: active ? "#1A3557" : "#6B7280",
                  cursor: "pointer",
                  fontSize: 13,
                  fontWeight: active ? 700 : 600,
                  flexShrink: 0,
                }}
              >
                <FileText size={14} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {index + 1}. {paper.filename}
                </span>
                {recent && <span style={{ fontSize: 10, color: "#8A6519" }}>new</span>}
              </button>
            )
          })}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt"
            onChange={(event) => void addPapers(event.target.files)}
            style={{ display: "none" }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={updatingPapers}
            title="Add papers"
            style={{ width: 30, height: 30, display: "grid", placeItems: "center", border: "1px solid #1A3557", borderRadius: 6, background: "#FFFFFF", color: "#1A3557", cursor: updatingPapers ? "wait" : "pointer", flexShrink: 0 }}
          >
            {updatingPapers ? <Loader2 size={14} className="spin" /> : <Plus size={15} />}
          </button>
          <button
            onClick={() => void removeActivePaper()}
            disabled={updatingPapers || !activePaper}
            title="Remove active paper"
            style={{ width: 30, height: 30, display: "grid", placeItems: "center", border: "1px solid #E8E0D5", borderRadius: 6, background: "#FFFFFF", color: "#9CA3AF", cursor: updatingPapers || !activePaper ? "not-allowed" : "pointer", flexShrink: 0 }}
          >
            <Trash2 size={14} />
          </button>
          <button
            onClick={() => void loadCitationGraph(true)}
            disabled={citationLoading || graphMode !== "citation"}
            title="Refresh citation graph"
            style={{
              width: 30,
              height: 30,
              display: "grid",
              placeItems: "center",
              border: "1px solid #E8E0D5",
              borderRadius: 6,
              background: graphMode === "citation" ? "#FFFFFF" : "#F3F0EA",
              color: graphMode === "citation" ? "#1A3557" : "#9CA3AF",
              cursor: citationLoading || graphMode !== "citation" ? "not-allowed" : "pointer",
              flexShrink: 0,
            }}
          >
            {citationLoading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
          </button>
          <button disabled title="Personal Graph is not available in this build" style={{ ...disabledSurfaceStyle, height: 30, padding: "0 10px", flexShrink: 0 }}>
            Personal Graph
          </button>
          {buildingGraph && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#9CA3AF", fontSize: 13, flexShrink: 0 }}>
              <Loader2 size={13} className="spin" /> Building graph
            </span>
          )}
          {paperError && <span style={{ color: "#A33A3A", fontSize: 13, flexShrink: 0 }}>{paperError}</span>}
          {citationError && <span style={{ color: "#A33A3A", fontSize: 13, flexShrink: 0 }}>{citationError}</span>}
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
        {!hasMaterial ? (
          <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 32 }}>
            <div style={{ maxWidth: 520, textAlign: "center" }}>
              <h2 style={{ margin: "0 0 8px", color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 30 }}>
                Add papers to build this project
              </h2>
              <p style={{ margin: "0 0 18px", color: "#6B7280", fontSize: 15, lineHeight: 1.5 }}>
                ResearchMate needs your project material before it can build a table of contents, graph, or study workspace.
              </p>
              <button
                onClick={onBack}
                style={{ background: "#1A3557", color: "#FAF7F2", border: "none", borderRadius: 7, padding: "10px 16px", fontWeight: 700, cursor: "pointer" }}
              >
                Back to Projects
              </button>
            </div>
          </div>
        ) : (
          <>
            {graphMode === "citation" ? (
              <>
                <CitationPaperList
                  graph={activeCitationGraph}
                  hoveredId={hoveredCitationId}
                  selectedId={effectiveSelectedCitationId}
                  onHover={setHoveredCitationId}
                  onSelect={openCitationNode}
                />
                <div style={{ flex: 1, minWidth: 0, minHeight: 0, position: "relative" }}>
                  {citationExploration && (
                    <button
                      type="button"
                      onClick={() => {
                        setCitationExploration(null)
                        const seed = defaultCitationSeed(citationGraph)
                        setCitationSeedId(seed)
                        setSelectedCitationId(seed)
                        setHoveredCitationId(null)
                      }}
                      style={{ position: "absolute", zIndex: 20, top: 12, left: 12, border: "1px solid #D7D0C5", borderRadius: 6, background: "#FFFFFF", color: "#1A3557", padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                    >
                      <ArrowLeft size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} /> Back to project graph
                    </button>
                  )}
                  {citationMapping && (
                    <div style={{ position: "absolute", zIndex: 20, top: 12, right: 12, border: "1px solid #D7D0C5", borderRadius: 6, background: "#FFFFFF", color: "#6B7280", padding: "6px 10px", fontSize: 12 }}>
                      Mapping connectionsâ€¦
                    </div>
                  )}
                  <CitationGraphView
                    graph={activeCitationGraph}
                    loading={citationLoading}
                    hoveredId={hoveredCitationId}
                    selectedId={effectiveSelectedCitationId}
                    seedId={citationSeedId}
                    onHover={setHoveredCitationId}
                    onNodeClick={openCitationNode}
                  />
                </div>
                <div style={{ width: 340, minHeight: 0, display: "flex", flexDirection: "column", background: "#FFFFFF", borderLeft: "1px solid #E8E0D5", overflow: "hidden", flexShrink: 0 }}>
                  {selectedCitation ? (
                    <CitationDetailPanel
                      node={selectedCitation}
                      nodes={activeCitationGraph?.nodes ?? []}
                      edges={(activeCitationGraph?.edges ?? []).filter((edge) => edge.source === selectedCitation.id || edge.target === selectedCitation.id)}
                      projectId={session?.projectId ?? null}
                      onPaperAdded={reconcilePaperAdded}
                      onOpenSource={openPaperSource}
                      onSeedNode={seedCitationNode}
                      onExploreCandidate={exploreCitation}
                      onExploreAuthor={exploreAuthor}
                      onDownloadCandidate={downloadCitation}
                      onClose={() => {
                        setSelectedCitationId(null)
                      }}
                    />
                  ) : (
                    <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 24, color: "#6B7280", textAlign: "center" }}>
                      <div style={{ maxWidth: 260 }}>
                        <h3 style={{ margin: "0 0 8px", color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 20 }}>
                          Citation details
                        </h3>
                        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
                          Select a paper in the list or graph to inspect its references, citations, and metadata here.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div style={{ flex: 1 }}>
                <KnowledgeGraph onNodeClick={handleNodeClick} />
              </div>
            )}

            {graphMode === "paper" && selectedNode && (
              <div style={{ width: 360, display: "flex", flexDirection: "column", background: "#FFFFFF", borderLeft: "1px solid #E8E0D5", overflow: "hidden", flexShrink: 0 }}>
                <div style={{ padding: "14px 16px", borderBottom: "1px solid #E8E0D5", display: "flex", alignItems: "flex-start", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>
                      {selectedNode.data.label}
                    </h3>
                  </div>
                  <button
                    onClick={() => setSelectedId(null)}
                    style={{ background: "none", border: "none", cursor: "pointer", color: "#9CA3AF", fontSize: 18, padding: 0, lineHeight: 1 }}
                    aria-label="Close node panel"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div style={{ flex: 1, overflow: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#6B7280", marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                      Summary
                    </label>
                    <p style={{ color: "#1A1A2E", fontSize: 15, lineHeight: 1.5, margin: 0, fontFamily: "'Libre Caslon Text', Georgia, serif" }}>
                      {selectedNode.data.description || "No description is available for this node yet."}
                    </p>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: 14, color: "#6B7280" }}>
                      Status: <strong style={{ color: selectedNode.data.status === "completed" ? "#1F7A4D" : "#8A6519" }}>{selectedNode.data.status === "completed" ? "Completed" : "Ongoing"}</strong>
                    </div>
                    {selectedNode.data.status !== "completed" && (
                      <button
                        onClick={markSelectedCompleted}
                        style={{ background: "#1A3557", color: "#FAF7F2", border: "none", borderRadius: 7, padding: "9px 12px", fontSize: 14, cursor: "pointer", fontWeight: 700 }}
                      >
                        Mark Completed
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div style={{ borderTop: "1px solid #E8E0D5", background: "#FFFFFF", padding: "12px 16px", display: "flex", gap: 12, alignItems: "flex-end", flexShrink: 0 }}>
        <div style={{ flex: 1 }}>
          <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#9CA3AF", marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Refine curriculum
          </label>
          <textarea
            value={refinementText}
            onChange={(event) => setRefinementText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void refineTree() }}
            placeholder='e.g. "Focus more on thermodynamics", "The tree is missing fluid dynamics", "Too many sub-nodes for chapter 1"'
            rows={2}
            disabled={!canStudy}
            style={{ width: "100%", background: canStudy ? "#FAF7F2" : "#F3F0EA", border: "1px solid #E8E0D5", borderRadius: 8, padding: "8px 12px", fontSize: 15, color: "#1A1A2E", resize: "none", boxSizing: "border-box", outline: "none", fontFamily: "system-ui, sans-serif" }}
          />
          {refineError && <p style={{ color: "#EF4444", fontSize: 14, margin: "6px 0 0" }}>{refineError}</p>}
        </div>
        <button
          onClick={refineTree}
          disabled={isRefining || !refinementText.trim() || !canStudy}
          style={{ background: isRefining || !refinementText.trim() || !canStudy ? "#E8E0D5" : "#1A3557", color: isRefining || !refinementText.trim() || !canStudy ? "#9CA3AF" : "#FAF7F2", border: "none", borderRadius: 8, padding: "10px 20px", fontSize: 15, fontWeight: 600, cursor: isRefining || !refinementText.trim() || !canStudy ? "not-allowed" : "pointer", flexShrink: 0 }}
        >
          {isRefining ? "Refining..." : "Refine"}
        </button>
        <button
          onClick={startStudying}
          disabled={!canStudy}
          style={{ background: canStudy ? "#1A3557" : "#E8E0D5", color: canStudy ? "#FAF7F2" : "#9CA3AF", border: "none", borderRadius: 8, padding: "10px 20px", fontSize: 15, fontWeight: 700, cursor: canStudy ? "pointer" : "not-allowed", display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}
        >
          Start Studying <ArrowRight size={16} />
        </button>
      </div>
    </div>
  )
}
