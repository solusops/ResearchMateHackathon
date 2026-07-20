import type { CSSProperties, ReactElement } from "react"
import { toCitationFlow, type CitationMapNode } from "../../lib/citationGraph"
import type { CitationGraphPayload } from "../../types"

export interface CitationPaperListProps {
  graph: CitationGraphPayload | null
  hoveredId: string | null
  selectedId: string | null
  onHover: (id: string | null) => void
  onSelect: (id: string) => void
}

function PaperRow({
  node,
  isHovered,
  isSelected,
  onHover,
  onSelect,
}: {
  node: CitationMapNode
  isHovered: boolean
  isSelected: boolean
  onHover: (id: string | null) => void
  onSelect: (id: string) => void
}) {
  const background = isSelected ? "#EEF3F8" : isHovered ? "#F5F1EA" : "transparent"
  const title = node.raw.title || node.label
  const authors = node.raw.authors
  const year = node.raw.year

  return (
    <div
      role="button"
      tabIndex={0}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onSelect(node.id)}
      style={{
        padding: "10px 16px",
        cursor: "pointer",
        background,
        borderLeft: node.isOwned ? "3px solid #C2367A" : "3px solid transparent",
      }}
    >
      <div
        style={{
          fontFamily: "'Libre Caslon Text', Georgia, serif",
          color: "#1A3557",
          fontSize: 14,
          lineHeight: 1.3,
        }}
      >
        {title}
      </div>
      {(authors || year) && (
        <div style={{ color: "#6B7280", fontSize: 12, marginTop: 2 }}>
          {authors}
          {authors && year ? ", " : ""}
          {year ?? ""}
        </div>
      )}
    </div>
  )
}

export function CitationPaperList(props: CitationPaperListProps): ReactElement {
  const { graph, hoveredId, selectedId, onHover, onSelect } = props

  const containerStyle: CSSProperties = {
    width: 300,
    flexShrink: 0,
    background: "#FFFFFF",
    borderRight: "1px solid #E8E0D5",
    overflowY: "auto",
    height: "100%",
  }

  if (!graph || graph.nodes.length === 0) {
    return (
      <div style={containerStyle}>
        <div style={{ padding: 16, color: "#6B7280", fontSize: 13 }}>No papers in this map yet.</div>
      </div>
    )
  }

  const { nodes } = toCitationFlow(graph)
  const owned = nodes.filter((n) => n.isOwned)
  const related = nodes.filter((n) => !n.isOwned)

  return (
    <div style={containerStyle}>
      {owned.length > 0 && (
        <>
          <div
            style={{
              padding: "12px 16px 4px",
              fontSize: 11,
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              color: "#6B7280",
              fontWeight: 600,
            }}
          >
            Origin paper
          </div>
          {owned.map((node) => (
            <PaperRow
              key={node.id}
              node={node}
              isHovered={hoveredId === node.id}
              isSelected={selectedId === node.id}
              onHover={onHover}
              onSelect={onSelect}
            />
          ))}
        </>
      )}
      {related.length > 0 && (
        <>
          <div
            style={{
              padding: "12px 16px 4px",
              fontSize: 11,
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              color: "#6B7280",
              fontWeight: 600,
            }}
          >
            Related papers
          </div>
          {related.map((node) => (
            <PaperRow
              key={node.id}
              node={node}
              isHovered={hoveredId === node.id}
              isSelected={selectedId === node.id}
              onHover={onHover}
              onSelect={onSelect}
            />
          ))}
        </>
      )}
    </div>
  )
}
