import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { AttentionLessonPayload } from "../../types"
import { AttentionLessonView } from "./AttentionLessonView"

const matrix = [
  [0.7, 0.1, 0.1, 0.1],
  [0.2, 0.5, 0.2, 0.1],
  [0.1, 0.2, 0.6, 0.1],
  [0.1, 0.2, 0.2, 0.5],
]

const payload: AttentionLessonPayload = {
  capability: "attention",
  spec: {
    version: "1.0", compiler_version: "attention-1", capability: "attention", project_id: "p1", prompt: "attention",
    title: "How attention moves information", interpretation: "A deterministic standard self-attention lesson.",
    requested_variant: "standard_self_attention", lesson_variant: "standard_self_attention", variant_notice: "",
    tokens: ["Research", "Mate", "reads", "papers"], assumptions: ["Values are illustrative."],
    evidence_sources: [{ source_id: "builtin", origin: "builtin", title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762", document_id: "", page_number: 0, anchor: "", excerpt: "", boxes: [], authority: "canonical" }],
    evidence_claims: [{ claim_id: "attention", text: "Attention mixes values using normalized scores.", claim_type: "standard_definition", support_level: "canonical", source_ids: ["builtin"] }],
    inputs: [], operations: [], assertions: [], panels: [], seed: 170603762, created_at: 0,
    timeline: Array.from({ length: 7 }, (_, index) => ({ step_id: `s${index}`, label: `Step ${index + 1}`, explanation: `Explanation ${index + 1}`, operation_ids: [], active_panel_ids: [], claim_ids: [] })),
  },
  compiled: {
    assertions_passed: true,
    branches: (["unmasked", "causal"] as const).map((branch_id) => ({
      branch_id,
      assertions: [],
      tensors: { Q: matrix, K: matrix, V: matrix, scaledLogits: matrix, attentionWeights: matrix, output: matrix },
    })),
  },
  warnings: [],
}

describe("AttentionLessonView", () => {
  it("keeps token selection synchronized across heatmap, flow, and matrices", () => {
    render(<AttentionLessonView payload={payload} />)
    fireEvent.click(screen.getByRole("button", { name: "reads" }))
    expect(screen.getByText("Where “reads” looks")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "reads" })).toHaveAttribute("data-selected", "true")
  })

  it("switches between precompiled branches and advances the timeline", () => {
    render(<AttentionLessonView payload={payload} />)
    const toggle = screen.getByRole("button", { name: "Causal mask: off" })
    fireEvent.click(toggle)
    expect(screen.getByRole("button", { name: "Causal mask: on" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(screen.getByText("2 / 7")).toBeInTheDocument()
  })

  it("exposes citations and canonical fallback status", () => {
    render(<AttentionLessonView payload={payload} />)
    expect(screen.getAllByText("Canonical fallback").length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText(/Evidence ledger/))
    expect(screen.getByRole("link", { name: "Attention Is All You Need" })).toHaveAttribute("href", "https://arxiv.org/abs/1706.03762")
  })
})
