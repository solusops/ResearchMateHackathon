from __future__ import annotations

import hashlib

from app.schemas.visual_lesson import ProteinLessonSpec
from app.services.visual_lesson_store import LessonNotFoundError, VisualLessonStore


class ProteinSpecValidationError(ValueError):
    pass


class ProteinSpecValidator:
    def __init__(self, store: VisualLessonStore) -> None:
        self.store = store

    def validate(self, spec: ProteinLessonSpec) -> None:
        structure = spec.structure
        try:
            path = self.store.asset_path(spec.project_id, structure.coordinate_asset_id, structure.coordinate_format)
        except LessonNotFoundError as exc:
            raise ProteinSpecValidationError("The cached coordinate asset is missing") from exc
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != structure.coordinate_sha256 or digest != structure.coordinate_asset_id:
            raise ProteinSpecValidationError("The coordinate asset checksum does not match the protein spec")
        if structure.source == "pdb" and (not structure.pdb_id or structure.confidence_mode != "none"):
            raise ProteinSpecValidationError("Experimental PDB structures must carry a PDB ID and no pLDDT mode")
        if structure.source == "alphafold" and structure.confidence_mode != "plddt":
            raise ProteinSpecValidationError("AlphaFold structures must disclose pLDDT confidence")
        if spec.view.color_scheme == "confidence" and structure.confidence_mode != "plddt":
            raise ProteinSpecValidationError("Confidence coloring is only valid for AlphaFold pLDDT structures")

        chain_ids = {chain.chain_id for chain in structure.chains}
        auth_chain_ids = {chain.auth_chain_id for chain in structure.chains}
        ligand_ids = {ligand.comp_id for ligand in structure.ligands}
        claim_ids = {claim.claim_id for claim in spec.evidence_claims}
        feature_ids: set[str] = set()
        for feature in spec.features:
            if feature.feature_id in feature_ids:
                raise ProteinSpecValidationError(f"Duplicate protein feature ID: {feature.feature_id}")
            feature_ids.add(feature.feature_id)
            selector = feature.selector
            if selector.chain_id and selector.chain_id not in chain_ids:
                raise ProteinSpecValidationError(f"Feature references unknown chain {selector.chain_id}")
            if selector.auth_chain_id and selector.auth_chain_id not in auth_chain_ids:
                raise ProteinSpecValidationError(f"Feature references unknown author chain {selector.auth_chain_id}")
            if feature.kind == "ligand" and selector.comp_id not in ligand_ids:
                raise ProteinSpecValidationError(f"Feature references unknown ligand {selector.comp_id}")
            if feature.kind in {"residue", "mutation", "domain", "binding_site"} and (selector.start <= 0 or selector.end < selector.start):
                raise ProteinSpecValidationError(f"Feature {feature.feature_id} has invalid residue bounds")
            if not feature.claim_ids or any(claim_id not in claim_ids for claim_id in feature.claim_ids):
                raise ProteinSpecValidationError(f"Feature {feature.feature_id} is not linked to verified evidence")
        if any(feature_id not in feature_ids for feature_id in spec.view.visible_feature_ids):
            raise ProteinSpecValidationError("The initial protein view references an unknown feature")
