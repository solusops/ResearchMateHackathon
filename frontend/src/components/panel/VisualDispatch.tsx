import { useCallback, useEffect, useState } from "react"
import type { HTML5VisualPayload } from "../../types"
import { VisualSandbox } from "./VisualSandbox"
import { FormulaView } from "./FormulaView"
import { TwoDTextView } from "./TwoDTextView"

interface Props {
  visual: HTML5VisualPayload | null
  nodeId: string
  height?: number
  initialRepairCount?: number
  onVisualChange?: (visual: HTML5VisualPayload, repairCount: number) => void
}

export function VisualDispatch({ visual, nodeId, height, initialRepairCount = 0, onVisualChange }: Props) {
  const [runtimeVisual, setRuntimeVisual] = useState(visual)
  const [repairCount, setRepairCount] = useState(initialRepairCount)

  useEffect(() => setRuntimeVisual(visual), [visual])
  useEffect(() => setRepairCount(initialRepairCount), [initialRepairCount])

  const handleVisualRepaired = useCallback((repairedVisual: HTML5VisualPayload) => {
    setRuntimeVisual(repairedVisual)
    setRepairCount(1)
    onVisualChange?.(repairedVisual, 1)
  }, [onVisualChange])

  if (!runtimeVisual) {
    return <VisualSandbox visual={null} nodeId={nodeId} height={height} />
  }

  const handleExpand = () => {
    window.dispatchEvent(new CustomEvent("studybuddy-expand-visual", { detail: { visual: runtimeVisual, repairCount } }))
  }

  const expandButton = (
    <button
      onClick={handleExpand}
      title="Expand"
      style={{
        position: "absolute",
        top: 6,
        right: 6,
        zIndex: 5,
        background: "rgba(255,255,255,0.85)",
        border: "1px solid #E8E0D5",
        borderRadius: 6,
        width: 28,
        height: 28,
        cursor: "pointer",
        fontSize: 14,
        color: "#1A3557",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      ⤢
    </button>
  )

  const sourceLabel =
    runtimeVisual.source === "web"
      ? "Source: web"
      : null

  const sourceBadge = sourceLabel ? (
    <div
      style={{
        fontSize: 11,
        color: "#8A6D3B",
        background: "#FBF3E3",
        border: "1px solid #EFDDB4",
        borderRadius: 4,
        padding: "3px 8px",
        marginBottom: 6,
        display: "inline-block",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      {sourceLabel}
    </div>
  ) : null

  if (runtimeVisual.formula) {
    return (
      <div style={{ position: "relative" }}>
        {expandButton}
        {sourceBadge}
        <FormulaView formula={runtimeVisual.formula} explanation={runtimeVisual.explanation} />
      </div>
    )
  }
  if (runtimeVisual.text_ref) {
    return (
      <div style={{ position: "relative" }}>
        {expandButton}
        {sourceBadge}
        <TwoDTextView text={runtimeVisual.text_ref} explanation={runtimeVisual.explanation} />
      </div>
    )
  }
  return (
    <div style={{ position: "relative" }}>
      {expandButton}
      {sourceBadge}
      <VisualSandbox
        visual={runtimeVisual}
        nodeId={nodeId}
        animationType={runtimeVisual.animation_type}
        height={height}
        repairAllowed={!runtimeVisual.trusted_template && repairCount < 1}
        onVisualRepaired={handleVisualRepaired}
      />
    </div>
  )
}
