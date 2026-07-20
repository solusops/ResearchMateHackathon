import { beforeEach, describe, expect, it } from "vitest"
import { useGraphStore } from "../graphStore"
import type { NodeData } from "../../types"

const makeNode = (id: string, overrides: Partial<NodeData> = {}): NodeData => ({
  id,
  label: id,
  description: "",
  status: "ongoing",
  depth: 1,
  complexity: 3,
  parent_id: null,
  children_ids: [],
  ...overrides,
})

describe("graphStore", () => {
  beforeEach(() => {
    useGraphStore.setState({ nodes: [], edges: [] })
  })

  it("setGraph stores nodes and edges", () => {
    useGraphStore.getState().setGraph(
      [{ id: "n1", type: "concept", position: { x: 0, y: 0 }, data: makeNode("n1") }],
      []
    )
    expect(useGraphStore.getState().nodes).toHaveLength(1)
  })

  it("applyNodePatch updates status", () => {
    useGraphStore.setState({
      nodes: [{ id: "n1", type: "concept", position: { x: 0, y: 0 }, data: makeNode("n1") }],
      edges: [],
    })
    useGraphStore.getState().applyNodePatch({ node_id: "n1", status: "completed" })
    expect(useGraphStore.getState().nodes[0].data.status).toBe("completed")
  })

  it("does not affect other nodes when patching one", () => {
    useGraphStore.setState({
      nodes: [
        { id: "n1", type: "concept", position: { x: 0, y: 0 }, data: makeNode("n1") },
        { id: "n2", type: "concept", position: { x: 0, y: 0 }, data: makeNode("n2") },
      ],
      edges: [],
    })
    useGraphStore.getState().applyNodePatch({ node_id: "n1", status: "completed" })
    expect(useGraphStore.getState().nodes[1].data.status).toBe("ongoing")
  })
})
