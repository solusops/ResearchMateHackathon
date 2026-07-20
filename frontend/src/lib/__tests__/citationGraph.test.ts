import { describe, expect, it } from "vitest"
import {
  firstAuthorSurname, authorYearLabel, yearColor, nodeRadius, nearestOwnedPath, activeCitationNeighborhood, toCitationFlow,
} from "../citationGraph"
import type { CitationGraphPayload } from "../../types"

describe("citationGraph", () => {
  it("keeps only uploaded paper nodes and verified paper citation edges", () => {
    const graph: CitationGraphPayload = {
      project_id: "p1",
      updated_at: 1,
      warnings: [],
      nodes: [
        { id: "paper:attention", type: "paper", label: "Attention Is All You Need", status: "owned", source_file_ids: ["attention"], confidence: 1 },
        { id: "paper:adam", type: "paper", label: "Adam", title: "Adam: A Method for Stochastic Optimization", status: "owned", source_file_ids: ["adam"], confidence: 1 },
        { id: "method:adam", type: "method", label: "Adam", status: "connector", source_file_ids: ["attention", "adam"], confidence: 0.8 },
      ],
      edges: [
        { id: "cite", source: "paper:attention", target: "paper:adam", relation: "cites", evidence: "Semantic Scholar reference", confidence: 1 },
        { id: "non-citation", source: "paper:attention", target: "method:adam", relation: "not_cites", evidence: "Ignored", confidence: 0.8 },
      ],
    }

    const { nodes, edges } = toCitationFlow(graph)

    expect(nodes.map((node) => node.id)).toEqual(["paper:attention", "paper:adam"])
    expect(nodes.find((node) => node.id === "paper:adam")?.label).toBe("Adam: A Method for Stochastic Optimization")
    expect(edges.map((edge) => edge.id)).toEqual(["cite"])
  })

  it("sizes papers by citation in-degree only", () => {
    const graph: CitationGraphPayload = {
      project_id: "p1",
      updated_at: 1,
      warnings: [],
      nodes: [
        { id: "paper:a", type: "paper", label: "Paper A", status: "owned", source_file_ids: ["a"], confidence: 1 },
        { id: "paper:b", type: "paper", label: "Paper B", status: "owned", source_file_ids: ["b"], confidence: 1 },
        { id: "paper:c", type: "paper", label: "Paper C", status: "owned", source_file_ids: ["c"], confidence: 1 },
      ],
      edges: [
        { id: "e1", source: "paper:a", target: "paper:b", relation: "cites", evidence: "S2", confidence: 1 },
        { id: "e2", source: "paper:c", target: "paper:b", relation: "cites", evidence: "S2", confidence: 1 },
      ],
    }

    const { nodes } = toCitationFlow(graph)
    const paperA = nodes.find((node) => node.id === "paper:a")
    const paperB = nodes.find((node) => node.id === "paper:b")

    expect(paperB?.radius).toBeGreaterThan(paperA?.radius ?? 0)
  })
})

describe("citation derivations", () => {
  it("extracts first-author surname", () => {
    expect(firstAuthorSurname("Ashish Vaswani, Noam Shazeer")).toBe("Vaswani")
    expect(firstAuthorSurname("Yoshua Bengio")).toBe("Bengio")
    expect(firstAuthorSurname(undefined)).toBe("")
    expect(firstAuthorSurname("")).toBe("")
  })

  it("builds author-year label with fallback", () => {
    expect(authorYearLabel({ authors: "Ashish Vaswani, N. Shazeer", year: 2017 } as any)).toBe("Vaswani, 2017")
    expect(authorYearLabel({ year: 2017 } as any)).toBe("2017")
    expect(authorYearLabel({ title: "Deep X" } as any)).toBe("Deep X")
    expect(authorYearLabel({ filename: "a.pdf" } as any)).toBe("a.pdf")
  })

  it("maps year to teal ramp endpoints", () => {
    expect(yearColor(1997, 1997, 2025)).toBe("#BFE3DE")
    expect(yearColor(2025, 1997, 2025)).toBe("#0B3B45")
    expect(yearColor(null, 1997, 2025)).toBe("#9CA3AF")
    expect(yearColor(2010, 2010, 2010)).toBe("#0B3B45") // degenerate range
  })

  it("sizes radius by citations with degree fallback, clamped", () => {
    expect(nodeRadius(0, 0)).toBeGreaterThanOrEqual(18)
    expect(nodeRadius(50000, 0)).toBeLessThanOrEqual(52)
    expect(nodeRadius(1000, 0)).toBeGreaterThan(nodeRadius(0, 1)) // cited beats bare degree
  })

  it("finds nearest-owned path (undirected)", () => {
    const payload: CitationGraphPayload = {
      project_id: "p", updated_at: 0, warnings: [],
      nodes: [
        { id: "own", type: "paper", label: "Own", status: "owned", source_file_ids: [], confidence: 1 } as any,
        { id: "mid", type: "paper", label: "Mid", status: "connector", source_file_ids: [], confidence: 1 } as any,
        { id: "far", type: "paper", label: "Far", status: "connector", source_file_ids: [], confidence: 1 } as any,
        { id: "iso", type: "paper", label: "Iso", status: "connector", source_file_ids: [], confidence: 1 } as any,
      ],
      edges: [
        { id: "e1", source: "far", target: "mid", relation: "cites", evidence: "", confidence: 1 },
        { id: "e2", source: "mid", target: "own", relation: "cites", evidence: "", confidence: 1 },
      ],
    }
    const map = toCitationFlow(payload)
    const r = nearestOwnedPath(map, "far")
    expect(r.nodeIds.has("far")).toBe(true)
    expect(r.nodeIds.has("mid")).toBe(true)
    expect(r.nodeIds.has("own")).toBe(true)
    expect(r.edgeIds.has("e1")).toBe(true)
    expect(r.edgeIds.has("e2")).toBe(true)
    // owned start → itself only
    expect(nearestOwnedPath(map, "own").nodeIds.has("own")).toBe(true)
    expect(nearestOwnedPath(map, "own").edgeIds.size).toBe(0)
    // isolated node with no owned reachable → falls back to itself
    expect(nearestOwnedPath(map, "iso").nodeIds.has("iso")).toBe(true)
  })

  it("highlights only the active uploaded paper plus its incident citation edges", () => {
    const payload: CitationGraphPayload = {
      project_id: "p", updated_at: 0, warnings: [],
      nodes: [
        { id: "a", type: "paper", label: "A", status: "owned", source_file_ids: [], confidence: 1 } as any,
        { id: "b", type: "paper", label: "B", status: "owned", source_file_ids: [], confidence: 1 } as any,
        { id: "c", type: "paper", label: "C", status: "owned", source_file_ids: [], confidence: 1 } as any,
      ],
      edges: [
        { id: "ab", source: "a", target: "b", relation: "cites", evidence: "", confidence: 1 },
        { id: "ca", source: "c", target: "a", relation: "cites", evidence: "", confidence: 1 },
      ],
    }
    const map = toCitationFlow(payload)
    const active = activeCitationNeighborhood(map, "a")
    expect([...active.nodeIds].sort()).toEqual(["a"])
    expect([...active.edgeIds].sort()).toEqual(["ab", "ca"])
  })
})
