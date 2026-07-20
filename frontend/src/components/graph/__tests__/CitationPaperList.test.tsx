import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { CitationPaperList } from "../CitationPaperList"
import type { CitationGraphPayload } from "../../../types"

const graph: CitationGraphPayload = {
  project_id: "p", updated_at: 0, warnings: [],
  nodes: [
    { id: "own", type: "paper", label: "My Paper", title: "My Paper", authors: "A. One", year: 2020, status: "owned", source_file_ids: [], confidence: 1 } as any,
    { id: "ext", type: "paper", label: "Ext", title: "External Work", authors: "B. Two", year: 2015, status: "connector", source_file_ids: [], confidence: 1 } as any,
  ],
  edges: [],
}

describe("CitationPaperList", () => {
  it("renders origin heading and rows, fires select on click", () => {
    const onSelect = vi.fn()
    render(<CitationPaperList graph={graph} hoveredId={null} selectedId={null} onHover={() => {}} onSelect={onSelect} />)
    expect(screen.getByText(/origin paper/i)).toBeTruthy()
    fireEvent.click(screen.getByText("External Work"))
    expect(onSelect).toHaveBeenCalledWith("ext")
  })

  it("fires hover on mouse enter/leave", () => {
    const onHover = vi.fn()
    render(<CitationPaperList graph={graph} hoveredId={null} selectedId={null} onHover={onHover} onSelect={() => {}} />)
    fireEvent.mouseEnter(screen.getByText("External Work"))
    expect(onHover).toHaveBeenCalledWith("ext")
    fireEvent.mouseLeave(screen.getByText("External Work"))
    expect(onHover).toHaveBeenCalledWith(null)
  })
})
