import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { FormulaView } from "./FormulaView"
import type { FormulaContent } from "../../types"

describe("FormulaView", () => {
  it("renders main_latex via KaTeX", () => {
    const formula: FormulaContent = { main_latex: "E = mc^2", steps: [] }
    const { container } = render(<FormulaView formula={formula} />)
    expect(container.querySelector(".katex")).toBeTruthy()
  })

  it("renders each step's latex and explanation", () => {
    const formula: FormulaContent = {
      main_latex: "a^2 + b^2 = c^2",
      steps: [
        { latex: "a^2 = 4", explanation: "First we square a" },
        { latex: "b^2 = 9", explanation: "Then we square b" },
      ],
    }
    render(<FormulaView formula={formula} />)
    expect(screen.getByText("First we square a")).toBeInTheDocument()
    expect(screen.getByText("Then we square b")).toBeInTheDocument()
    const katexEls = document.querySelectorAll(".katex")
    // main_latex + 2 steps = 3 rendered KaTeX blocks
    expect(katexEls.length).toBe(3)
  })

  it("renders the optional explanation prop only when provided", () => {
    const formula: FormulaContent = { main_latex: "x = 1", steps: [] }
    const { rerender } = render(<FormulaView formula={formula} />)
    expect(screen.queryByText("Overall explanation text")).not.toBeInTheDocument()

    rerender(<FormulaView formula={formula} explanation="Overall explanation text" />)
    expect(screen.getByText("Overall explanation text")).toBeInTheDocument()
  })
})
