import { render, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { ChatMarkdown } from "./ChatMarkdown"
import { sanitizeMermaid } from "./MermaidBlock"

describe("ChatMarkdown", () => {
  it("renders mermaid fences as diagrams", async () => {
    const { container } = render(
      <ChatMarkdown text={"```mermaid\ngraph LR\nA-->B\n```"} />
    )

    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull()
    })
  })

  it("normalizes horizontal mermaid flowcharts to vertical layouts", () => {
    expect(sanitizeMermaid("graph LR\nA-->B")).toBe("graph TD\nA-->B")
    expect(sanitizeMermaid("flowchart LR\nA-->B")).toBe("flowchart TD\nA-->B")
  })
})
