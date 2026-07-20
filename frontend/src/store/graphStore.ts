import { create } from "zustand"
import type { Edge, Node } from "@xyflow/react"
import type { NodeData, NodePatch } from "../types"

export interface NodeAssessment {
  node_id: string
  observation: string
  evidence: string[]
}

interface GraphStore {
  nodes: Node<NodeData>[]
  edges: Edge[]
  assessments: Record<string, NodeAssessment>
  setGraph: (nodes: Node<NodeData>[], edges: Edge[]) => void
  replaceGraphData: (nodes: NodeData[], edges: { source: string; target: string; relationship?: string }[]) => void
  addNode: (data: NodeData) => void
  addEdge: (source: string, target: string, relationship?: string) => void
  applyNodePatch: (patch: NodePatch) => void
  setAssessment: (a: NodeAssessment) => void
  reset: () => void
}

export const useGraphStore = create<GraphStore>((set) => ({
  nodes: [],
  edges: [],
  assessments: {},

  setGraph: (nodes, edges) => set({ nodes, edges }),

  replaceGraphData: (rawNodes, rawEdges) =>
    set(() => {
      const nodes = rawNodes.map((data, i) => ({
        id: data.id,
        type: "concept",
        position: { x: 0, y: 0 },
        data: { ...data, _animIndex: i },
      }))
      const edges = rawEdges.map((e) => ({
        id: `${e.source}-${e.target}`,
        source: e.source,
        target: e.target,
        type: "smoothstep",
        data: { relationship: e.relationship || "prerequisite" },
      }))
      return { nodes, edges }
    }),

  setAssessment: (a) =>
    set((state) => ({ assessments: { ...state.assessments, [a.node_id]: a } })),

  // Incremental streaming (BUILD_GRAPH "fireworks") -> append, ignoring duplicates.
  addNode: (data) =>
    set((state) => {
      if (state.nodes.some((n) => n.id === data.id)) return state
      const dataWithIndex = { ...data, _animIndex: state.nodes.length }
      const node: Node<NodeData> = { id: data.id, type: "concept", position: { x: 0, y: 0 }, data: dataWithIndex }
      return { nodes: [...state.nodes, node] }
    }),

  addEdge: (source, target, relationship = "prerequisite") =>
    set((state) => {
      const id = `${source}-${target}`
      if (state.edges.some((e) => e.id === id)) return state
      const edge: Edge = { id, source, target, type: "smoothstep", data: { relationship } }
      return { edges: [...state.edges, edge] }
    }),

  applyNodePatch: (patch) =>
    set((state) => ({
      nodes: state.nodes.map((n) => {
        if (n.id !== patch.node_id) return n
        const data = { ...n.data }
        if (patch.status) data.status = patch.status
        if (patch.updated_label) data.label = patch.updated_label
        if (patch.updated_description) data.description = patch.updated_description
        if (patch.new_children) {
          data.children_ids = [
            ...data.children_ids,
            ...patch.new_children.filter((c) => !data.children_ids.includes(c)),
          ]
        }
        return { ...n, data }
      }),
    })),

  reset: () => set({ nodes: [], edges: [], assessments: {} }),
}))
