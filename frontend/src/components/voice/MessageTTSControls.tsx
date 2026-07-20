import { Pause, Play, SpeakerHigh, Stop } from "@phosphor-icons/react"


interface Props {
  active: boolean
  paused: boolean
  speed: number
  onStart: () => void
  onTogglePause: () => void
  onStop: () => void
  onSpeed: (speed: number) => void
  disabled?: boolean
  disabledTitle?: string
}

const buttonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 26,
  height: 26,
  padding: 0,
  borderRadius: 6,
  border: "1px solid #E8E0D5",
  background: "#FAF7F2",
  color: "#1A3557",
  cursor: "pointer",
}

export function MessageTTSControls({
  active,
  paused,
  speed,
  onStart,
  onTogglePause,
  onStop,
  onSpeed,
  disabled = false,
  disabledTitle = "Voice pipeline is disabled in demo",
}: Props) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 6, fontFamily: "system-ui, sans-serif" }}>
      {!active ? (
        <button
          type="button"
          title={disabled ? disabledTitle : "Read response aloud"}
          onClick={disabled ? undefined : onStart}
          disabled={disabled}
          style={{ ...buttonStyle, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1 }}
        >
          <SpeakerHigh size={14} />
        </button>
      ) : (
        <>
          <button type="button" title={paused ? "Resume speech" : "Pause speech"} onClick={onTogglePause} style={buttonStyle}>
            {paused ? <Play size={13} /> : <Pause size={13} />}
          </button>
          <button type="button" title="Stop speech" onClick={onStop} style={buttonStyle}>
            <Stop size={12} weight="fill" />
          </button>
          <select
            aria-label="Speech speed"
            value={speed}
            onChange={(event) => onSpeed(Number(event.target.value))}
            style={{ height: 26, border: "1px solid #E8E0D5", borderRadius: 6, background: "#FAF7F2", color: "#1A3557", fontSize: 11 }}
          >
            <option value={0.8}>0.8×</option>
            <option value={1}>1×</option>
            <option value={1.25}>1.25×</option>
            <option value={1.5}>1.5×</option>
          </select>
        </>
      )}
    </div>
  )
}
