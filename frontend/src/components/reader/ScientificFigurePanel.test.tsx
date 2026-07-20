import { describe, expect, it, vi } from "vitest"
import { render, screen, fireEvent, act } from "@testing-library/react"
import { ScientificFigurePanel } from "./ScientificFigurePanel"
import type { HTML5VisualPayload } from "../../types"

const sampleVisual: HTML5VisualPayload = {
  html_code: "<div>hello</div>",
  animation_type: "2d_text",
  text_ref: { body_markdown: "Some referenced legal text.", source_label: "", source_url: "" },
}

function dispatchExpandVisual(visual: HTML5VisualPayload) {
  act(() => {
    window.dispatchEvent(new CustomEvent("studybuddy-expand-visual", { detail: { visual } }))
  })
}

describe("ScientificFigurePanel — full-panel visual overlay", () => {
  it("opens the overlay when a studybuddy-expand-visual event is dispatched", () => {
    render(<ScientificFigurePanel activeConcept={null} activeNodeId={null} sendEvent={vi.fn()} />)

    expect(screen.queryByTitle("Close (Esc)")).not.toBeInTheDocument()

    dispatchExpandVisual(sampleVisual)

    expect(screen.getByTitle("Close (Esc)")).toBeInTheDocument()
    expect(screen.getByText("Some referenced legal text.")).toBeInTheDocument()
  })

  it("closes the overlay when Escape is pressed", () => {
    render(<ScientificFigurePanel activeConcept={null} activeNodeId={null} sendEvent={vi.fn()} />)

    dispatchExpandVisual(sampleVisual)
    expect(screen.getByTitle("Close (Esc)")).toBeInTheDocument()

    fireEvent.keyDown(window, { key: "Escape" })

    expect(screen.queryByTitle("Close (Esc)")).not.toBeInTheDocument()
  })

  it("closes the overlay when the close (x) button is clicked", () => {
    render(<ScientificFigurePanel activeConcept={null} activeNodeId={null} sendEvent={vi.fn()} />)

    dispatchExpandVisual(sampleVisual)
    const closeButton = screen.getByTitle("Close (Esc)")
    fireEvent.click(closeButton)

    expect(screen.queryByTitle("Close (Esc)")).not.toBeInTheDocument()
  })

  it("does not remount the underlying Wiki tab content when the overlay opens and closes", () => {
    render(<ScientificFigurePanel activeConcept={null} activeNodeId={null} sendEvent={vi.fn()} />)

    // Default tab is "Wiki" — InfiniteWiki renders its empty-state placeholder.
    const wikiNodeBefore = screen.getByText("Select text in Read mode")

    dispatchExpandVisual(sampleVisual)
    expect(screen.getByTitle("Close (Esc)")).toBeInTheDocument()

    fireEvent.click(screen.getByTitle("Close (Esc)"))
    expect(screen.queryByTitle("Close (Esc)")).not.toBeInTheDocument()

    const wikiNodeAfter = screen.getByText("Select text in Read mode")

    // Same DOM node identity proves InfiniteWiki was never unmounted/remounted by the
    // overlay opening and closing — it stayed mounted as a sibling the whole time.
    expect(wikiNodeAfter).toBe(wikiNodeBefore)
  })
})
