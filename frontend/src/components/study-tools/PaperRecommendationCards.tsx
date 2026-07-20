import { Fragment, useState } from "react"
import { ArrowDown, ArrowSquareOut } from "@phosphor-icons/react"
import type { PaperAcquisitionResponse, PaperAcquisitionStatus, ScholarPaper } from "../../types"

const UNAVAILABLE_PDF_MESSAGE = "No downloadable open-access PDF found."

type ActionState = "idle" | "adding" | "recovery_required" | PaperAcquisitionStatus

export function PaperRecommendationCards({ papers, projectId }: { papers: ScholarPaper[]; projectId: string | null }) {
  const [status, setStatus] = useState<Record<string, { state: ActionState; message?: string }>>({})

  const addPaper = async (paper: ScholarPaper) => {
    if (!projectId || !paper.recommendation_id) return
    const recommendationId = paper.recommendation_id
    setStatus((current) => ({ ...current, [recommendationId]: { state: "adding" } }))
    try {
      const response = await fetch(`/chat/recommendations/${recommendationId}/add-to-project`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId }),
      })
      const body = await response.json().catch(() => null) as PaperAcquisitionResponse | null
      if (body?.project) window.dispatchEvent(new CustomEvent<PaperAcquisitionResponse>("project-paper-added", { detail: body }))
      if (body?.recovery_required || body?.partial) {
        setStatus((current) => ({ ...current, [recommendationId]: { state: "recovery_required", message: body.message || "Paper added. Refresh the citation graph." } }))
        return
      }
      if (body?.status === "unavailable") {
        setStatus((current) => ({ ...current, [recommendationId]: { state: "unavailable", message: UNAVAILABLE_PDF_MESSAGE } }))
        return
      }
      if (!response.ok || !body?.ok || body.status === "failed") {
        setStatus((current) => ({ ...current, [recommendationId]: { state: "failed", message: body?.message || "Add failed." } }))
        return
      }
      setStatus((current) => ({ ...current, [recommendationId]: { state: body.status, message: body.message } }))
    } catch (error) {
      setStatus((current) => ({ ...current, [recommendationId]: { state: "failed", message: error instanceof Error ? error.message : "Add failed." } }))
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <strong style={{ color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 15 }}>Paper matches</strong>
        <span style={{ color: "#64748B", fontSize: 11 }}>{papers.length} ranked results</span>
      </div>
      {papers.map((paper, index) => {
        const id = paper.recommendation_id || paper.url || `${paper.title}-${index}`
        const action = paper.recommendation_id ? status[paper.recommendation_id] : undefined
        const downloadable = Boolean(paper.arxiv_id || paper.can_acquire || (paper.is_open_access && paper.pdf_url))
        const added = action?.state === "added" || action?.state === "already_present"
        const recovery = action?.state === "recovery_required"
        const disabled = !projectId || !paper.recommendation_id || !downloadable || action?.state === "adding" || added || recovery || action?.state === "unavailable"
        const actionLabel = action?.state === "adding" ? "Downloading…" : added ? "Added" : recovery ? "Refresh required" : "Download"
        const groupedByYear = paper.discovery_modes?.includes("hot_domain") && paper.discovery_modes?.includes("hot_by_year")
        const previousYear = index > 0 ? papers[index - 1]?.year_bucket ?? papers[index - 1]?.year : null
        const year = paper.year_bucket ?? paper.year
        return (
          <Fragment key={id}>
          {groupedByYear && year && year !== previousYear ? (
            <div style={{ color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontWeight: 700, fontSize: 14, paddingTop: index ? 6 : 0 }}>
              {year}
            </div>
          ) : null}
          <article style={{ border: "1px solid #DCE2E8", borderLeft: "3px solid #1A3557", background: "#FFFFFF", padding: "11px 12px", display: "flex", flexDirection: "column", gap: 7 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <span style={{ color: "#8B98A8", fontSize: 11, fontWeight: 800, paddingTop: 2 }}>{String(index + 1).padStart(2, "0")}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontWeight: 700, lineHeight: 1.3 }}>{paper.title}</div>
                <div style={{ color: "#64748B", fontSize: 11, lineHeight: 1.4, marginTop: 3 }}>
                  {paper.authors || "Unknown authors"}{paper.year ? ` · ${paper.year}` : ""} · {paper.cited_by ?? 0} citations
                </div>
              </div>
              {paper.url ? <a href={paper.url} target="_blank" rel="noreferrer" title="Open paper" style={{ color: "#1A3557" }}><ArrowSquareOut size={16} /></a> : null}
            </div>
            {paper.why_recommended ? <div style={{ color: "#374151", fontSize: 12, lineHeight: 1.45 }}>{paper.why_recommended}</div> : null}
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                disabled={disabled}
                title={!downloadable ? UNAVAILABLE_PDF_MESSAGE : undefined}
                onClick={() => void addPaper(paper)}
                style={{ border: "none", background: added ? "#1F7A4D" : recovery ? "#8A6519" : disabled ? "#D7DCE2" : "#1A3557", color: disabled && !added && !recovery ? "#7A8491" : "#FFFFFF", padding: "6px 9px", fontSize: 11, fontWeight: 750, cursor: disabled ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}
              >
                <ArrowDown size={13} /> {actionLabel}
              </button>
              {action?.message ? <span style={{ color: added ? "#1F7A4D" : "#64748B", fontSize: 11 }}>{action.message}</span> : null}
            </div>
          </article>
          </Fragment>
        )
      })}
    </div>
  )
}
