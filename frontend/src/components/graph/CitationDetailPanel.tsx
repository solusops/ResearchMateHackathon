import { useState, type CSSProperties, type MouseEvent } from "react"
import { ArrowDown, ArrowSquareOut, FilePdf, X } from "@phosphor-icons/react"
import type {
  CitationGraphNode,
  CitationGraphPayload,
  ExternalCitationReference,
  PaperAcquisitionResponse,
  PaperAcquisitionStatus,
} from "../../types"

interface CitationDetailPanelProps {
  node: CitationGraphNode
  nodes: CitationGraphPayload["nodes"]
  edges: CitationGraphPayload["edges"]
  projectId: string | null
  onPaperAdded: (response: PaperAcquisitionResponse) => void
  onOpenSource: (fileId: string) => void
  onSeedNode: (nodeId: string) => void
  onExploreCandidate: (candidateId: string) => void
  onExploreAuthor: (candidateId: string, authorIndex: number) => void
  onDownloadCandidate: (candidateId: string) => Promise<PaperAcquisitionResponse | null>
  onClose: () => void
}

const chipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid #E8E0D5",
  background: "#FAF7F2",
  color: "#1A3557",
  fontSize: 12,
  fontWeight: 700,
  textDecoration: "none",
  cursor: "pointer",
}

const sectionLabelStyle: CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 700,
  color: "#6B7280",
  marginBottom: 7,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
}

const cardStyle: CSSProperties = {
  width: "100%",
  textAlign: "left",
  background: "#FAF7F2",
  border: "1px solid #E8E0D5",
  borderRadius: 7,
  padding: 10,
  color: "#1A1A2E",
  cursor: "pointer",
}

const UNAVAILABLE_PDF_MESSAGE = "No downloadable open-access PDF found."
const AUTHOR_DISPLAY_LIMIT = 8
type ActionState = "idle" | "downloading" | "recovery_required" | PaperAcquisitionStatus

function candidateKey(reference: ExternalCitationReference): string {
  return reference.candidate_id || reference.doi || reference.arxiv_id || reference.title
}

function canDownload(candidate: ExternalCitationReference | CitationGraphNode): boolean {
  if ("status" in candidate) {
    return Boolean(candidate.arxiv_id || candidate.metadata?.can_acquire || (candidate.metadata?.is_open_access && candidate.metadata?.pdf_url))
  }
  return Boolean(candidate.arxiv_id || candidate.can_acquire || (candidate.is_open_access && candidate.pdf_url))
}

export function CitationDetailPanel({
  node,
  nodes,
  edges,
  projectId,
  onPaperAdded,
  onOpenSource,
  onSeedNode,
  onExploreCandidate,
  onExploreAuthor,
  onDownloadCandidate,
  onClose,
}: CitationDetailPanelProps) {
  const [actions, setActions] = useState<Record<string, { state: ActionState; message?: string }>>({})
  const nodeById = new Map(nodes.map((item) => [item.id, item]))
  const title = node.title || node.label || "Untitled paper"
  const outgoing = edges.filter((edge) => edge.relation === "cites" && edge.source === node.id)
  const incoming = edges.filter((edge) => edge.relation === "cites" && edge.target === node.id)
  const verifiedReferences = node.metadata?.verified_unmatched_references ?? []
  const venue = typeof node.metadata?.venue === "string" ? node.metadata.venue : ""
  const yearVenueLine = [node.year ?? undefined, venue].filter(Boolean).join(", ")
  const arxivUrl = node.arxiv_id ? `https://arxiv.org/abs/${node.arxiv_id}` : ""
  const externalCandidateId = typeof node.metadata?.external_candidate_id === "string"
    ? node.metadata.external_candidate_id
    : ""
  const ownedFileId = node.status === "owned" ? node.source_file_ids[0] ?? "" : ""
  const authorDetails = node.metadata?.author_details ?? []
  const destinations = node.metadata?.destinations ?? []
  const openDestination = destinations.find((destination) => destination.label !== "arXiv")

  const download = async (candidateId: string, event?: MouseEvent) => {
    event?.stopPropagation()
    if (!projectId || !candidateId) return
    setActions((current) => ({ ...current, [candidateId]: { state: "downloading" } }))
    try {
      const response = await onDownloadCandidate(candidateId)
      if (!response) throw new Error("Download failed.")
      if (response.project) onPaperAdded(response)
      const state: ActionState = response.recovery_required
        ? "recovery_required"
        : response.status
      setActions((current) => ({ ...current, [candidateId]: { state, message: response.message } }))
    } catch (error) {
      setActions((current) => ({
        ...current,
        [candidateId]: { state: "failed", message: error instanceof Error ? error.message : "Download failed." },
      }))
    }
  }

  const downloadButton = (candidateId: string, available: boolean) => {
    const action = actions[candidateId]
    const added = action?.state === "added" || action?.state === "already_present"
    const busy = action?.state === "downloading"
    const failed = action?.state === "failed" || action?.state === "recovery_required"
    const disabled = !projectId || !candidateId || !available || busy || added || action?.state === "unavailable"
    const label = busy ? "Downloading…" : added ? "Added" : failed ? "Retry" : "Download"
    return (
      <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
        <button
          type="button"
          disabled={disabled}
          title={!available ? UNAVAILABLE_PDF_MESSAGE : undefined}
          onClick={(event) => void download(candidateId, event)}
          style={{
            ...chipStyle,
            border: "none",
            background: added ? "#416A55" : disabled ? "#E5E7EB" : "#1A3557",
            color: disabled && !added ? "#9CA3AF" : "#FFFFFF",
            cursor: disabled ? "not-allowed" : "pointer",
          }}
        >
          <ArrowDown size={13} /> {label}
        </button>
        {/* Without this, a failed/unavailable download silently reverted the
            button to its idle label with no indication anything went wrong. */}
        {(failed || action?.state === "unavailable") && action?.message && (
          <span style={{ fontSize: 11, color: "#B91C1C", maxWidth: 220 }}>{action.message}</span>
        )}
      </span>
    )
  }

  const paperCard = (paper: CitationGraphNode, nodeId: string) => (
    <button
      key={nodeId}
      type="button"
      onClick={() => {
        const candidateId = typeof paper.metadata?.external_candidate_id === "string" ? paper.metadata.external_candidate_id : ""
        if (candidateId) onExploreCandidate(candidateId)
        else onSeedNode(nodeId)
      }}
      style={cardStyle}
    >
      <strong style={{ display: "block", color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", lineHeight: 1.35 }}>
        {paper.title || paper.label}
      </strong>
      {paper.authors && <span style={{ display: "block", color: "#6B7280", fontSize: 12, marginTop: 4, lineHeight: 1.4 }}>{paper.authors}</span>}
    </button>
  )

  return (
    <div style={{ width: "100%", height: "100%", minHeight: 0, display: "flex", flexDirection: "column", background: "#FFFFFF", overflow: "hidden" }}>
      <div style={{ padding: "14px 16px", borderBottom: "1px solid #E8E0D5", display: "flex", alignItems: "flex-start", gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", lineHeight: 1.3 }}>
            {title}
          </h3>
          {authorDetails.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 5px", marginTop: 6, lineHeight: 1.45 }}>
              {authorDetails.slice(0, AUTHOR_DISPLAY_LIMIT).map((author, index, shown) => (
                <button
                  key={`${author.name}-${index}`}
                  type="button"
                  disabled={!externalCandidateId}
                  onClick={() => externalCandidateId && onExploreAuthor(externalCandidateId, index)}
                  style={{ border: 0, padding: 0, background: "transparent", color: externalCandidateId ? "#1A3557" : "#1A1A2E", fontSize: 13, cursor: externalCandidateId ? "pointer" : "default", textDecoration: externalCandidateId ? "underline" : "none", textUnderlineOffset: 2 }}
                >
                  {author.name}{index < shown.length - 1 ? "," : ""}
                </button>
              ))}
              {authorDetails.length > AUTHOR_DISPLAY_LIMIT && (
                <span style={{ fontSize: 13, color: "#6B7280" }}>+{authorDetails.length - AUTHOR_DISPLAY_LIMIT} more</span>
              )}
            </div>
          ) : node.authors ? (
            <div
              style={{
                color: "#1A1A2E",
                fontSize: 13,
                marginTop: 6,
                lineHeight: 1.45,
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {node.authors}
            </div>
          ) : null}
          {yearVenueLine && <div style={{ color: "#6B7280", fontSize: 13, marginTop: 5 }}>{yearVenueLine}</div>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
            {ownedFileId && (
              <button type="button" onClick={() => onOpenSource(ownedFileId)} style={chipStyle}>
                <FilePdf size={13} /> Source
              </button>
            )}
            {arxivUrl && (
              <a href={arxivUrl} target="_blank" rel="noreferrer" style={chipStyle}>
                arXiv <ArrowSquareOut size={12} />
              </a>
            )}
            {openDestination && (
              <a href={openDestination.url} target="_blank" rel="noreferrer" style={chipStyle}>
                Open <ArrowSquareOut size={12} />
              </a>
            )}
            {node.status !== "owned" && externalCandidateId && downloadButton(externalCandidateId, canDownload(node))}
          </div>
        </div>
        <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#9CA3AF", padding: 0 }} aria-label="Close citation panel">
          <X size={18} />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: 16, display: "flex", flexDirection: "column", gap: 15 }}>
        {node.abstract && (
          <div>
            <label style={sectionLabelStyle}>Abstract</label>
            <p style={{ margin: 0, color: "#1A1A2E", fontSize: 13, lineHeight: 1.55 }}>{node.abstract}</p>
          </div>
        )}

        {outgoing.length > 0 && (
          <div>
            <label style={sectionLabelStyle}>This paper cites</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {outgoing.slice(0, 12).map((edge) => {
                const paper = nodeById.get(edge.target)
                return paper ? paperCard(paper, edge.target) : null
              })}
            </div>
          </div>
        )}

        {incoming.length > 0 && (
          <div>
            <label style={sectionLabelStyle}>Cited by</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {incoming.slice(0, 12).map((edge) => {
                const paper = nodeById.get(edge.source)
                return paper ? paperCard(paper, edge.source) : null
              })}
            </div>
          </div>
        )}

        {verifiedReferences.length > 0 && (
          <div>
            <label style={sectionLabelStyle}>Citations outside this project</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {verifiedReferences.slice(0, 12).map((reference) => {
                const key = candidateKey(reference)
                return (
                  <div
                    key={key}
                    role="button"
                    tabIndex={0}
                    onClick={() => reference.candidate_id && onExploreCandidate(reference.candidate_id)}
                    onKeyDown={(event) => {
                      if ((event.key === "Enter" || event.key === " ") && reference.candidate_id) onExploreCandidate(reference.candidate_id)
                    }}
                    style={cardStyle}
                  >
                    <strong style={{ display: "block", color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", lineHeight: 1.35 }}>{reference.title}</strong>
                    {reference.authors && <span style={{ display: "block", color: "#6B7280", fontSize: 12, marginTop: 4, lineHeight: 1.4 }}>{reference.authors}</span>}
                    <span style={{ display: "block", marginTop: 8 }}>
                      {downloadButton(reference.candidate_id, canDownload(reference))}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
