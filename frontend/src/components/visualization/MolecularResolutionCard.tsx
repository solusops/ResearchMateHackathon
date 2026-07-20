import type { MolecularResolutionCandidate, MolecularResolutionPayload } from "../../types"

interface Props {
  resolution: MolecularResolutionPayload
  onSelect: (candidate: MolecularResolutionCandidate) => void
}

export function MolecularResolutionCard({ resolution, onSelect }: Props) {
  return <div className="protein-resolution-card">
    <p className="protein-resolution-card__prompt">This PDB entry contains both protein and nucleic-acid polymers. Choose the visual focus.</p>
    <div className="protein-resolution-list">
      {resolution.candidates.map((candidate) => <button key={candidate.candidate_id} onClick={() => onSelect(candidate)} type="button">
        <span className="protein-resolution-list__name">{candidate.label}</span>
        <span>{candidate.description}</span>
        <small>PDB {candidate.pdb_id}</small>
      </button>)}
    </div>
  </div>
}
