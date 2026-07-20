import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { TwoDTextView } from "./TwoDTextView"
import type { TextRefContent } from "../../types"

describe("TwoDTextView", () => {
  it("renders body_markdown as prose", () => {
    const text: TextRefContent = {
      body_markdown: "# Title\n\nSome body paragraph text.",
      source_label: "",
      source_url: "",
    }
    render(<TwoDTextView text={text} />)
    expect(screen.getByText("Some body paragraph text.")).toBeInTheDocument()
  })

  it("renders the source link when source_url is non-empty", () => {
    const text: TextRefContent = {
      body_markdown: "Body text here.",
      source_label: "Article 5, GDPR",
      source_url: "https://example.com/gdpr",
    }
    render(<TwoDTextView text={text} />)
    const link = screen.getByRole("link", { name: "Article 5, GDPR" })
    expect(link).toBeInTheDocument()
    expect(link).toHaveAttribute("href", "https://example.com/gdpr")
  })

  it("omits the source link entirely when source_url is empty", () => {
    const text: TextRefContent = {
      body_markdown: "Body text here.",
      source_label: "",
      source_url: "",
    }
    render(<TwoDTextView text={text} />)
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
  })

  it("renders the optional explanation prop only when provided", () => {
    const text: TextRefContent = { body_markdown: "Body.", source_label: "", source_url: "" }
    const { rerender } = render(<TwoDTextView text={text} />)
    expect(screen.queryByText("Extra context")).not.toBeInTheDocument()

    rerender(<TwoDTextView text={text} explanation="Extra context" />)
    expect(screen.getByText("Extra context")).toBeInTheDocument()
  })

  it("renders standalone LaTeX lines as math", () => {
    const text: TextRefContent = {
      body_markdown: "# Title\n\n\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V",
      source_label: "",
      source_url: "",
    }
    const { container } = render(<TwoDTextView text={text} />)
    expect(screen.getByText("Title")).toBeInTheDocument()
    expect(container.querySelector(".katex")).not.toBeNull()
  })

  it("does not double-render already delimited display math", () => {
    const text: TextRefContent = {
      body_markdown: "$$\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$",
      source_label: "",
      source_url: "",
    }
    const { container } = render(<TwoDTextView text={text} />)

    expect(container.querySelector(".katex")).not.toBeNull()
    expect(container).not.toHaveTextContent("in math mode")
    expect(container).not.toHaveTextContent("style=")
  })

  it("recovers notes that were accidentally saved with doubled display math delimiters", () => {
    const text: TextRefContent = {
      body_markdown: "$$$$\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$$$",
      source_label: "",
      source_url: "",
    }
    const { container } = render(<TwoDTextView text={text} />)

    expect(container.querySelector(".katex")).not.toBeNull()
    expect(container).not.toHaveTextContent("in math mode")
    expect(container).not.toHaveTextContent("style=")
  })
})
