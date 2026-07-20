import { useEffect, useRef } from "react"
import { Microphone } from "@phosphor-icons/react"
import { useProjectStore } from "../../store/projectStore"

interface Props {
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  nodeId: string
  nodeLabel: string
}

/**
 * Voice AI tab -> the hands-free voice form of Pair Buddy ("Voice Pair Buddy,
 * Socratic"). STT-only for now: you speak, whisper.cpp transcribes, and the same
 * Socratic backend (STUDY_BUDDY_TURN) replies in text. Shares the studyBuddy
 * conversation store, so it's genuinely the same buddy, just voice-driven.
 * (Voice-out / TTS is a later pass -> see the Tier-4 plan.)
 */
export function VoiceTool(_props: Props) {
  const { studyBuddyHistory, streamingStudyBuddy } = useProjectStore()
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [studyBuddyHistory, streamingStudyBuddy])

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 12, padding: "20px 24px" }}>
        {studyBuddyHistory.length === 0 && !streamingStudyBuddy && (
          <div style={{ margin: "auto", textAlign: "center", color: "#64748B", maxWidth: 320 }}>
            <Microphone size={40} style={{ opacity: 0.25, marginBottom: 12 }} />
            <p style={{ fontSize: 14, lineHeight: 1.5 }}>
              Press the mic and start explaining this concept out loud. Your buddy listens and asks
              back — spoken in, answered in text.
            </p>
          </div>
        )}
        {studyBuddyHistory.map((msg, i) => (
          <div
            key={i}
            style={{
              alignSelf: msg.role === "student" ? "flex-end" : "flex-start",
              background: msg.role === "student" ? "#EEF3F8" : "#FFFFFF",
              color: "#1A1A2E",
              border: msg.role === "student" ? "none" : "1px solid #E8E0D5",
              padding: msg.role === "student" ? "10px 16px" : "14px 18px",
              borderRadius: msg.role === "student" ? 18 : 12,
              maxWidth: "85%",
              fontSize: 15,
              lineHeight: 1.6,
              fontFamily: msg.role === "study_buddy" ? "var(--font-serif)" : "system-ui, sans-serif",
              whiteSpace: "pre-wrap",
              boxShadow: msg.role === "study_buddy" ? "0 4px 16px rgba(0,0,0,0.06)" : "none",
            }}
          >
            {msg.content}
          </div>
        ))}
        {streamingStudyBuddy && (
          <div style={{ alignSelf: "flex-start", background: "#FFFFFF", border: "1px solid #E8E0D5", padding: "14px 18px", borderRadius: 12, maxWidth: "85%", fontSize: 15, lineHeight: 1.6, fontFamily: "var(--font-serif)", whiteSpace: "pre-wrap", boxShadow: "0 4px 16px rgba(0,0,0,0.06)" }}>
            {streamingStudyBuddy.replace(/^__FLAG__/, "")}
            <span style={{ display: "inline-block", width: 8, height: 16, background: "#1A3557", marginLeft: 4, verticalAlign: "middle", animation: "blink 1s step-end infinite" }} />
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div style={{ borderTop: "1px solid #E8E0D5", padding: "16px", background: "#FFFFFF", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <button
          type="button"
          disabled
          title="Voice Buddy is not implemented yet"
          style={{
            background: "#EEF1F5",
            color: "#FFFFFF",
            border: "none",
            borderRadius: "50%",
            width: 64,
            height: 64,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "not-allowed",
            boxShadow: "none",
            opacity: 0.72,
            transition: "all 0.2s ease",
          }}
        >
          <Microphone size={24} color="#A8B0BC" />
        </button>
        <span style={{ fontSize: 12, color: "#94A3B8" }}>
          Voice Buddy is not implemented yet
        </span>
      </div>
    </div>
  )
}
