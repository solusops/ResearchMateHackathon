export type TTSVoiceSelection = { model_id: string; voice_id: string }

const OPTIONS: { selection: TTSVoiceSelection; label: string }[] = [
  { selection: { model_id: "pocket-tts", voice_id: "anshuman-normal-custom" }, label: "Pocket TTS (Custom)" },
  { selection: { model_id: "piper", voice_id: "en_US-lessac-medium" }, label: "Piper (fallback)" },
]

export function TTSVoicePicker({
  selection,
  onChange,
}: {
  selection: TTSVoiceSelection
  onChange: (selection: TTSVoiceSelection) => void
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "system-ui, sans-serif" }}>
      <select
        aria-label="Voice"
        value={selection.model_id}
        onChange={(event) => {
          const next = OPTIONS.find((option) => option.selection.model_id === event.target.value)
          if (next) onChange(next.selection)
        }}
        style={{
          border: "1px solid #E8E0D5",
          borderRadius: 6,
          padding: "2px 8px",
          fontSize: 11,
          color: "#4A7FB5",
          background: "#FFFFFF",
          cursor: "pointer",
        }}
      >
        {OPTIONS.map((option) => (
          <option key={option.selection.model_id} value={option.selection.model_id}>
            {option.label}
          </option>
        ))}
      </select>
      <a
        href="https://github.com/solusops/ResearchMate/tree/VoiceLab"
        target="_blank"
        rel="noreferrer"
        style={{ fontSize: 10, color: "#9CA3AF", textDecoration: "none" }}
      >
        Looking for other TTS models? Try Voice Lab
      </a>
    </div>
  )
}
