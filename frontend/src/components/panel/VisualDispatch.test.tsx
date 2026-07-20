import { describe, expect, it, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { VisualDispatch } from "./VisualDispatch"
import type { HTML5VisualPayload } from "../../types"

describe("VisualDispatch", () => {
  it("renders FormulaView when visual.formula is set", () => {
    const visual: HTML5VisualPayload = {
      html_code: "<div></div>",
      animation_type: "formula",
      formula: { main_latex: "x = 1", steps: [] },
    }
    const { container } = render(<VisualDispatch visual={visual} nodeId="n1" />)
    expect(container.querySelector(".katex")).toBeTruthy()
  })

  it("renders TwoDTextView when visual.text_ref is set", () => {
    const visual: HTML5VisualPayload = {
      html_code: "<div></div>",
      animation_type: "2d_text",
      text_ref: { body_markdown: "Some referenced legal text.", source_label: "", source_url: "" },
    }
    render(<VisualDispatch visual={visual} nodeId="n1" />)
    expect(screen.getByText("Some referenced legal text.")).toBeInTheDocument()
  })

  it("renders VisualSandbox (iframe) when neither formula nor text_ref is set", () => {
    const visual: HTML5VisualPayload = {
      html_code: "<div>hello</div>",
      animation_type: "2d_text", // decline card: type tag present but no text_ref content
    }
    const { container } = render(<VisualDispatch visual={visual} nodeId="n1" />)
    expect(container.querySelector("iframe")).toBeTruthy()
  })

  it("dispatches a studybuddy-expand-visual window CustomEvent with the visual in detail when Expand is clicked", () => {
    const visual: HTML5VisualPayload = {
      html_code: "<div></div>",
      animation_type: "formula",
      formula: { main_latex: "x = 1", steps: [] },
    }
    const listener = vi.fn()
    window.addEventListener("studybuddy-expand-visual", listener)

    render(<VisualDispatch visual={visual} nodeId="n1" />)
    fireEvent.click(screen.getByTitle("Expand"))

    expect(listener).toHaveBeenCalledTimes(1)
    const event = listener.mock.calls[0][0] as CustomEvent
    expect(event.detail.visual).toEqual(visual)

    window.removeEventListener("studybuddy-expand-visual", listener)
  })
})
