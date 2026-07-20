import type { ProteinResolutionCandidate, ProteinResolutionPayload } from "../../types"

export function ProteinResolutionCard({ resolution, onSelect }: { resolution: ProteinResolutionPayload; onSelect: (candidate: ProteinResolutionCandidate) => void }) {
  return (
    <section className="protein-resolution-card">
      <span className="protein-lab__eyebrow">Protein identity required</span>
      <h3>Which biological target did you mean?</h3>
      <p>These are distinct reviewed records. Choose one so Research Mate never substitutes an organism, gene, or subunit silently.</p>
      <div className="protein-resolution-list">
        {resolution.candidates.map((candidate) => (
          <button key={candidate.candidate_id} onClick={() => onSelect(candidate)} type="button">
            <span className="protein-resolution-list__name">{candidate.protein_name}</span>
            <span>{candidate.gene_name || "Gene not specified"} · {candidate.organism || "Organism not specified"}</span>
            <span>{candidate.uniprot_accession}{candidate.structure_id ? ` · ${candidate.structure_source === "pdb" ? "PDB" : "AlphaFold"} ${candidate.structure_id}` : ""}</span>
            <small>{candidate.reason}</small>
          </button>
        ))}
      </div>
      <p className="protein-resolution-card__expiry">This choice remains available for {Math.round(resolution.expires_in_seconds / 60)} minutes.</p>
    </section>
  )
}
