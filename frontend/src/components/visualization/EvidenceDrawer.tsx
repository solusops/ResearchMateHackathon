import type { EvidenceClaim, EvidenceSource } from "../../types"

function sourceBadge(source: EvidenceSource) {
  if (source.origin === "builtin") return "Canonical fallback"
  if (source.origin === "database") return "Official database"
  if (source.origin === "project" || source.origin === "selection") return "Project evidence"
  return "Web evidence"
}

export function EvidenceDrawer({ claims, sources }: { claims: EvidenceClaim[]; sources: EvidenceSource[] }) {
  const byId = new Map(sources.map((source) => [source.source_id, source]))
  return (
    <details className="attention-evidence">
      <summary>Evidence ledger · {claims.length} claims</summary>
      <div className="attention-evidence__list">
        {claims.map((claim) => (
          <article key={claim.claim_id}>
            <div className="attention-evidence__claim">
              <span className={`attention-badge support-${claim.support_level}`}>{claim.support_level}</span>
              <p>{claim.text}</p>
            </div>
            {claim.source_ids.map((sourceId) => {
              const source = byId.get(sourceId)
              if (!source) return null
              const locator = source.page_number ? ` · p. ${source.page_number}` : ""
              return (
                <div className="attention-evidence__source" key={sourceId}>
                  <span className="attention-badge">{sourceBadge(source)}</span>
                  {source.url ? <a href={source.url} rel="noreferrer" target="_blank">{source.title}{locator}</a> : <span>{source.title}{locator}</span>}
                  {source.anchor && <blockquote>“{source.anchor}”</blockquote>}
                </div>
              )
            })}
          </article>
        ))}
      </div>
    </details>
  )
}
