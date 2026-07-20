import type { CitationGraphEdge, CitationGraphNode, CitationGraphPayload } from "../types"

export interface CitationMapNode {
  id: string
  label: string
  radius: number
  authorYearLabel: string
  year: number | null
  citedBy: number
  degree: number
  isOwned: boolean
  raw: CitationGraphNode
}

export interface CitationMapEdge {
  id: string
  source: string
  target: string
  evidence: string
  confidence: number
  raw: CitationGraphEdge
}

export interface CitationMap {
  nodes: CitationMapNode[]
  edges: CitationMapEdge[]
}

function paperLabel(node: CitationGraphNode): string {
  return node.title || node.label || node.filename || "Untitled paper"
}

export function firstAuthorSurname(authors?: string): string {
  if (!authors) return ""
  const first = authors.split(",")[0]?.trim() ?? ""
  if (!first) return ""
  const parts = first.split(/\s+/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ""
}

export function authorYearLabel(node: CitationGraphNode): string {
  const surname = firstAuthorSurname(node.authors)
  if (surname && node.year) return `${surname}, ${node.year}`
  if (surname) return surname
  if (node.year) return String(node.year)
  return node.title || node.label || node.filename || "Untitled"
}

function lerpHex(a: string, b: string, t: number): string {
  const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)]
  const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)]
  const to = (n: number) => Math.round(n).toString(16).toUpperCase().padStart(2, "0")
  return `#${to(pa[0] + (pb[0] - pa[0]) * t)}${to(pa[1] + (pb[1] - pa[1]) * t)}${to(pa[2] + (pb[2] - pa[2]) * t)}`
}

const RAMP_OLD = "#BFE3DE"
const RAMP_NEW = "#0B3B45"

export function yearColor(year: number | null, minYear: number, maxYear: number): string {
  if (year == null) return "#9CA3AF"
  if (maxYear <= minYear) return RAMP_NEW
  const t = Math.min(1, Math.max(0, (year - minYear) / (maxYear - minYear)))
  return lerpHex(RAMP_OLD, RAMP_NEW, t)
}

export function nodeRadius(citedBy: number, degree: number): number {
  const MIN = 18, MAX = 52
  let norm: number
  if (citedBy > 0) {
    norm = Math.min(1, Math.log10(citedBy + 1) / Math.log10(50000)) // ~50k cites saturates
  } else {
    norm = Math.min(1, degree / 12)
  }
  return Math.max(MIN, Math.min(MAX, MIN + (MAX - MIN) * Math.sqrt(norm)))
}

export function nearestOwnedPath(map: CitationMap, nodeId: string): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const start = map.nodes.find((n) => n.id === nodeId)
  if (start?.isOwned) return { nodeIds: new Set([nodeId]), edgeIds: new Set() }
  // adjacency (undirected)
  const adj = new Map<string, Array<{ to: string; edgeId: string }>>()
  map.nodes.forEach((n) => adj.set(n.id, []))
  map.edges.forEach((e) => {
    adj.get(e.source)?.push({ to: e.target, edgeId: e.id })
    adj.get(e.target)?.push({ to: e.source, edgeId: e.id })
  })
  const ownedIds = new Set(map.nodes.filter((n) => n.isOwned).map((n) => n.id))
  // BFS
  const prev = new Map<string, { node: string; edgeId: string }>()
  const queue = [nodeId]
  const seen = new Set([nodeId])
  let goal: string | null = null
  while (queue.length) {
    const cur = queue.shift() as string
    if (ownedIds.has(cur)) { goal = cur; break }
    for (const { to, edgeId } of adj.get(cur) ?? []) {
      if (!seen.has(to)) { seen.add(to); prev.set(to, { node: cur, edgeId }); queue.push(to) }
    }
  }
  if (!goal) {
    // fallback: hovered node + directly incident edges/neighbors
    const nodeIds = new Set([nodeId])
    const edgeIds = new Set<string>()
    for (const { to, edgeId } of adj.get(nodeId) ?? []) { nodeIds.add(to); edgeIds.add(edgeId) }
    return { nodeIds, edgeIds }
  }
  const nodeIds = new Set<string>([goal])
  const edgeIds = new Set<string>()
  let cur = goal
  while (cur !== nodeId) {
    const step = prev.get(cur)
    if (!step) break
    edgeIds.add(step.edgeId)
    nodeIds.add(step.node)
    cur = step.node
  }
  return { nodeIds, edgeIds }
}

export function activeCitationNeighborhood(map: CitationMap, nodeId: string | null): { nodeIds: Set<string>; edgeIds: Set<string> } {
  if (!nodeId) return { nodeIds: new Set(), edgeIds: new Set() }
  const nodeIds = new Set<string>([nodeId])
  const edgeIds = new Set<string>()
  for (const edge of map.edges) {
    if (edge.source === nodeId || edge.target === nodeId) {
      edgeIds.add(edge.id)
    }
  }
  return { nodeIds, edgeIds }
}

export function toCitationFlow(graph: CitationGraphPayload): CitationMap {
  const paperNodes = graph.nodes.filter((node) => node.type === "paper")
  const paperIds = new Set(paperNodes.map((node) => node.id))
  const citationEdges = graph.edges.filter(
    (edge) => edge.relation === "cites" && paperIds.has(edge.source) && paperIds.has(edge.target),
  )
  const indegree = new Map<string, number>()
  const outdegree = new Map<string, number>()
  citationEdges.forEach((edge) => {
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
    outdegree.set(edge.source, (outdegree.get(edge.source) ?? 0) + 1)
  })

  return {
    nodes: paperNodes.map((node) => {
      const citedBy = node.cited_by ?? 0
      const degree = (indegree.get(node.id) ?? 0) + (outdegree.get(node.id) ?? 0)
      return {
        id: node.id,
        label: paperLabel(node),
        radius: nodeRadius(citedBy, degree),
        authorYearLabel: authorYearLabel(node),
        year: node.year ?? null,
        citedBy,
        degree,
        isOwned: node.status === "owned",
        raw: node,
      }
    }),
    edges: citationEdges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      evidence: edge.evidence,
      confidence: edge.confidence,
      raw: edge,
    })),
  }
}
