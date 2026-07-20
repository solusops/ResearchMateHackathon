import { useState } from "react"
import type { PaperClarificationPayload } from "../../types"

interface Props {
  clarification: PaperClarificationPayload
  onSubmit: (answer: string) => void
}

export function PaperClarificationBlock({ clarification, onSubmit }: Props) {
  const [customAnswer, setCustomAnswer] = useState("")
  const expired = Date.parse(clarification.expires_at) <= Date.now()
  const disabled = Boolean(clarification.loading || clarification.submittedAnswer || expired)

  return (
    <div style={{ border: "1px solid #DCE2E8", borderLeft: "3px solid #1A3557", background: "#FFFFFF", padding: 12, minWidth: 0 }}>
      <div style={{ color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 15, fontWeight: 700, lineHeight: 1.4 }}>
        {clarification.question}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 10 }}>
        {clarification.choices.map((choice) => (
          <button
            key={choice.id}
            type="button"
            disabled={disabled}
            onClick={() => onSubmit(choice.id)}
            style={{
              border: "1px solid #1A3557",
              background: clarification.submittedAnswer === choice.id ? "#1A3557" : "#FFFFFF",
              color: clarification.submittedAnswer === choice.id ? "#FFFFFF" : "#1A3557",
              padding: "6px 10px",
              borderRadius: 5,
              fontSize: 12,
              fontWeight: 700,
              cursor: disabled ? "not-allowed" : "pointer",
              opacity: disabled && clarification.submittedAnswer !== choice.id ? 0.55 : 1,
            }}
          >
            {choice.label}
          </button>
        ))}
      </div>
      {!clarification.submittedAnswer ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const answer = customAnswer.trim()
            if (answer && !disabled) onSubmit(answer)
          }}
          style={{ display: "flex", gap: 7, marginTop: 8 }}
        >
          <input
            value={customAnswer}
            onChange={(event) => setCustomAnswer(event.target.value)}
            disabled={disabled}
            placeholder="Something else"
            style={{ flex: 1, minWidth: 0, border: "1px solid #CBD5E1", borderRadius: 5, padding: "6px 8px", color: "#1A1A2E", background: "#FAF7F2", fontSize: 12, outline: "none" }}
          />
          <button type="submit" disabled={disabled || !customAnswer.trim()} style={{ border: "none", borderRadius: 5, background: disabled || !customAnswer.trim() ? "#D7DCE2" : "#1A3557", color: disabled || !customAnswer.trim() ? "#7A8491" : "#FFFFFF", padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer" }}>
            Answer
          </button>
        </form>
      ) : null}
      {clarification.loading ? <div style={{ color: "#64748B", fontSize: 11, marginTop: 8 }}>Resolving and searching…</div> : null}
      {expired && !clarification.submittedAnswer ? <div style={{ color: "#8A3D2F", fontSize: 11, marginTop: 8 }}>This clarification expired. Ask for the papers again.</div> : null}
      {clarification.error ? <div style={{ color: "#8A3D2F", fontSize: 11, marginTop: 8 }}>{clarification.error}</div> : null}
    </div>
  )
}
