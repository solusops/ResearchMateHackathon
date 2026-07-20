import katex from "katex"
import "katex/dist/katex.min.css"
import type { FormulaContent } from "../../types"

function renderTex(src: string, displayMode: boolean): string {
  try {
    return katex.renderToString(src, { displayMode, throwOnError: false })
  } catch {
    return displayMode ? `$$${src}$$` : `$${src}$`
  }
}

interface Props {
  formula: FormulaContent
  explanation?: string
}

export function FormulaView({ formula, explanation }: Props) {
  return (
    <div style={{ padding: "16px 20px", background: "#FAF7F2", borderRadius: 8, fontFamily: "Georgia, 'Libre Caslon Text', serif", color: "#1A3557" }}>
      <div
        style={{ fontSize: 20, marginBottom: formula.steps.length ? 20 : 0, textAlign: "center" }}
        dangerouslySetInnerHTML={{ __html: renderTex(formula.main_latex, true) }}
      />
      {formula.steps.map((step, i) => (
        <div key={i} style={{ marginBottom: 14 }}>
          <div
            style={{ fontSize: 16, marginBottom: 6 }}
            dangerouslySetInnerHTML={{ __html: renderTex(step.latex, true) }}
          />
          <div style={{ fontSize: 13.5, color: "#4A5568", lineHeight: 1.5 }}>{step.explanation}</div>
        </div>
      ))}
      {explanation && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #E8E0D5", fontSize: 13, color: "#64748B" }}>
          {explanation}
        </div>
      )}
    </div>
  )
}
