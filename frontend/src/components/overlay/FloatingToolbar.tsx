import { useEffect } from "react"
import { BookOpen, MagnifyingGlass, NotePencil, Selection } from "@phosphor-icons/react"
import { useInteractionStore, type CursorMode } from "../../store/interactionStore"
import { useContextStore } from "../../store/contextStore"

const ITEMS = [
  { key: "DEFAULT", icon: BookOpen, label: "Read", hotkey: "V" },
  { key: "NOTE_APPEND", icon: NotePencil, label: "Annotate", hotkey: "N" },
  { key: "MAGNIFY", icon: MagnifyingGlass, label: "Loupe", hotkey: "M" },
  { key: "regions", icon: Selection, label: "Regions", hotkey: "R" },
] as const

export function FloatingToolbar() {
  const { cursorMode, setCursorMode, clearGroup, regionsOn, toggleRegions } = useInteractionStore()
  const activeKey = regionsOn ? "regions" : cursorMode

  // Hotkeys: V = default, N = note-append, R = toggle regions, Esc = clear
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === "v" || e.key === "V") setCursorMode("DEFAULT")
      if (e.key === "n" || e.key === "N") setCursorMode("NOTE_APPEND")
      if (e.key === "m" || e.key === "M") setCursorMode("MAGNIFY")
      if (e.key === "r" || e.key === "R") toggleRegions()
      if (e.key === "Escape") {
        clearGroup()
        useContextStore.getState().clearSelection()
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [setCursorMode, clearGroup, toggleRegions])

  const onClick = (key: string) => {
    if (key === "regions") toggleRegions()
    else setCursorMode(key as CursorMode)
  }

  return (
    <div
      style={{
        position: "fixed",
        top: 56,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 1000,
        background: "#FFFFFF",
        border: "1px solid #A8C7DF",
        borderRadius: 6,
        boxShadow: "0 6px 20px rgba(26,53,87,0.18)",
        padding: 6,
        display: "flex",
        gap: 6,
      }}
    >
      {ITEMS.map((it) => {
        const active = it.key === activeKey
        const Icon = it.icon
        return (
          <button
            key={it.key}
            title={`${it.label} (${it.hotkey})`}
            onClick={() => onClick(it.key)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              minHeight: 34,
              padding: "7px 12px",
              borderRadius: 4,
              border: active ? "1px solid #1A3557" : "1px solid transparent",
              background: active ? "#1A3557" : "transparent",
              color: active ? "#FFFFFF" : "#1A3557",
              cursor: "pointer",
              fontSize: 14,
              fontFamily: "system-ui, 'Segoe UI', sans-serif",
              fontWeight: 750,
              transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease",
            }}
            onMouseEnter={(event) => {
              if (!active) event.currentTarget.style.background = "#EEF7F3"
            }}
            onMouseLeave={(event) => {
              if (!active) event.currentTarget.style.background = "transparent"
            }}
          >
            <Icon size={18} weight={active ? "bold" : "regular"} />
            {it.label}
          </button>
        )
      })}
    </div>
  )
}
