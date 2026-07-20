import { ArrowClockwise, Check, Microphone, X } from "@phosphor-icons/react"
import type { CSSProperties } from "react"
import type { SpeechInputState } from "../../hooks/useSpeechInput"

interface Props {
  voice: SpeechInputState
}

const iconButton: CSSProperties = {
  width: 30,
  height: 30,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 7,
  border: "1px solid #E8E0D5",
  background: "#FFFFFF",
  color: "#1A3557",
  cursor: "pointer",
  flexShrink: 0,
}

function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
}

export function VoiceComposer({ voice }: Props) {
  if (!voice.state || voice.state === "idle") return null

  if (voice.state === "recording") {
    return (
      <div style={barStyle} aria-live="polite">
        <button type="button" onClick={voice.cancel} title="Cancel recording" style={iconButton}><X size={15} /></button>
        <span style={{ minWidth: 42, fontVariantNumeric: "tabular-nums", color: "#1A3557", fontWeight: 700 }}>{duration(voice.elapsedMs ?? 0)}</span>
        <span style={{ flex: 1, color: "#B42318", fontWeight: 700 }}><span aria-hidden="true">●</span> Recording…</span>
        <button type="button" onClick={voice.finishRecording} title="Finish recording" style={iconButton}><Check size={16} /></button>
      </div>
    )
  }

  if (voice.state === "transcribing") {
    return (
      <div style={barStyle} aria-live="polite">
        <button type="button" onClick={voice.cancel} title="Cancel transcription" style={iconButton}><X size={15} /></button>
        <span style={{ flex: 1, color: "#1A3557" }}>Transcribing…</span>
      </div>
    )
  }

  if (voice.state === "preview") {
    return (
      <div style={{ ...barStyle, alignItems: "flex-start" }}>
        <button type="button" onClick={voice.cancel} title="Discard transcript" style={iconButton}><X size={15} /></button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <textarea
            value={voice.previewTranscript ?? ""}
            onChange={(event) => voice.setPreviewTranscript?.(event.target.value)}
            aria-label="Voice transcript preview"
            rows={2}
            style={{
              width: "100%",
              boxSizing: "border-box",
              resize: "vertical",
              border: "1px dashed #B8C5D5",
              borderRadius: 7,
              background: "rgba(74, 127, 181, 0.07)",
              color: "rgba(26, 53, 87, 0.72)",
              padding: "7px 9px",
              font: "inherit",
              lineHeight: 1.4,
              outline: "none",
            }}
          />
          {voice.draft?.pauses.length ? (
            <span style={{ display: "block", marginTop: 4, color: "#718096", fontSize: 11 }}>
              {voice.draft.pauses.length} pause{voice.draft.pauses.length === 1 ? "" : "s"} detected
            </span>
          ) : null}
        </div>
        <button type="button" onClick={voice.retry} title="Retry transcription" style={iconButton}><ArrowClockwise size={15} /></button>
        <button type="button" onClick={voice.commit} title="Append transcript to message" style={iconButton}><Check size={16} /></button>
      </div>
    )
  }

  return (
    <div style={{ ...barStyle, borderColor: "#F1B8B5", background: "#FFF7F6" }} role="alert">
      <button type="button" onClick={voice.cancel} title="Dismiss voice error" style={iconButton}><X size={15} /></button>
      <span style={{ flex: 1, color: "#9F2D24" }}>{voice.error || "Voice transcription failed."}</span>
      <button type="button" onClick={voice.retry} disabled={!voice.canRetry} title="Retry transcription" style={{ ...iconButton, opacity: voice.canRetry ? 1 : 0.45 }}>
        <ArrowClockwise size={15} />
      </button>
    </div>
  )
}

export function VoiceMicButton({ voice, demoDisabledTitle }: Props & { demoDisabledTitle?: string }) {
  const disabled = voice.state === "transcribing" || voice.state === "preview" || (demoDisabledTitle != null && !voice.isAvailable)
  return (
    <button
      type="button"
      onClick={voice.toggleRecording}
      disabled={disabled}
      title={
        demoDisabledTitle != null && !voice.isAvailable
          ? demoDisabledTitle
          : voice.recording ? "Finish voice recording" : voice.loading ? "Voice model is loading" : voice.isAvailable ? "Start voice dictation" : voice.error || "Voice dictation is unavailable"
      }
      style={{
        background: voice.recording ? "#FEE2E2" : voice.isAvailable ? "#FAF7F2" : "#EEF1F5",
        color: voice.recording ? "#B91C1C" : voice.isAvailable ? "#4A7FB5" : "#A8B0BC",
        border: `1px solid ${voice.recording ? "#FCA5A5" : voice.isAvailable ? "#E8E0D5" : "#D8DEE8"}`,
        borderRadius: 8,
        padding: "0 12px",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.72 : 1,
      }}
    >
      <Microphone size={16} />
    </button>
  )
}

const barStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 9,
  margin: "0 12px 8px",
  padding: "8px",
  border: "1px solid #E8E0D5",
  borderRadius: 9,
  background: "#FAF7F2",
  fontFamily: "ui-sans-serif, sans-serif",
  fontSize: 13,
}
