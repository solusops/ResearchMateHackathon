import type { TextRefContent } from "../../types"
import { renderProse } from "../../lib/markdownProse"

interface Props {
  text: TextRefContent
  explanation?: string
}

export function TwoDTextView({ text, explanation }: Props) {
  return (
    <div style={{ padding: "16px 20px", background: "#FAF7F2", borderRadius: 8, fontFamily: "Georgia, 'Libre Caslon Text', serif", color: "#1A3557" }}>
      {renderProse(text.body_markdown)}
      {text.source_url && (
        <div style={{ marginTop: 12, fontSize: 13 }}>
          <a href={text.source_url} target="_blank" rel="noopener noreferrer" style={{ color: "#4A7FB5" }}>
            {text.source_label || text.source_url}
          </a>
        </div>
      )}
      {explanation && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #E8E0D5", fontSize: 13, color: "#64748B" }}>
          {explanation}
        </div>
      )}
    </div>
  )
}
