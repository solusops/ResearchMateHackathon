from __future__ import annotations

import asyncio
import hashlib
import re
import secrets
import time
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlparse

import httpx

from app.schemas.visual_lesson import (
    EvidenceClaim,
    EvidenceSource,
    ProteinChain,
    ProteinFeature,
    ProteinFeatureSelector,
    ProteinIdentity,
    ProteinLigand,
    ProteinResolutionCandidate,
    ProteinStructure,
    VisualizationRequest,
)
from app.services.visual_lesson_store import VisualLessonStore


PDB_RE = re.compile(r"(?i)(?:\bPDB\s*[:#]?\s*|\b)(?=[0-9A-Za-z]{4}\b)(?=[0-9A-Za-z]*[A-Za-z])([0-9][A-Za-z0-9]{3})\b")
UNIPROT_RE = re.compile(r"(?i)\b(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b")
MUTATION_RE = re.compile(r"\b([A-Z])([1-9][0-9]{0,5})([A-Z])\b")
RESIDUE_RE = re.compile(r"(?i)\bresidue\s+([1-9][0-9]{0,5})\b")

ALLOWED_STRUCTURE_HOSTS = {
    "models.rcsb.org",
    "files.rcsb.org",
    "alphafold.ebi.ac.uk",
    "ftp.ebi.ac.uk",
}
MAX_COORDINATE_BYTES = 50 * 1024 * 1024


class ProteinResolutionError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class ResolvedProtein:
    identity: ProteinIdentity
    structure: ProteinStructure
    coordinate_bytes: bytes
    features: list[ProteinFeature]
    sources: list[EvidenceSource]
    claims: list[EvidenceClaim]
    warnings: list[str] = field(default_factory=list)


@dataclass
class ProteinResolution:
    resolved: ResolvedProtein | None = None
    candidates: list[ProteinResolutionCandidate] = field(default_factory=list)


def _db_source(source_id: str, title: str, url: str, excerpt: str) -> EvidenceSource:
    return EvidenceSource(
        source_id=source_id,
        origin="database",
        title=title,
        url=url,
        excerpt=excerpt[:2400],
        anchor="",
        authority="curated",
    )


def _claim(claim_id: str, text: str, source_ids: list[str], *, missing: bool = False) -> EvidenceClaim:
    return EvidenceClaim(
        claim_id=claim_id,
        text=text,
        claim_type="missing_fact" if missing else "source_fact",
        support_level="missing" if missing else "direct",
        source_ids=source_ids,
    )


class ProteinResolver:
    def __init__(self, store: VisualLessonStore | None = None, client: httpx.AsyncClient | None = None) -> None:
        self.store = store or VisualLessonStore()
        self._client = client

    async def _json(self, url: str, *, params: dict[str, Any] | None = None) -> Any:
        owns_client = self._client is None
        client = self._client or httpx.AsyncClient(timeout=12.0, follow_redirects=False)
        try:
            response = await client.get(url, params=params, headers={"Accept": "application/json"})
            if response.status_code == 404:
                raise ProteinResolutionError("identifier_not_found", "The requested protein or structure identifier was not found.")
            response.raise_for_status()
            return response.json()
        except ProteinResolutionError:
            raise
        except Exception as exc:
            raise ProteinResolutionError("official_database_unavailable", f"Official protein metadata could not be retrieved: {exc}") from exc
        finally:
            if owns_client:
                await client.aclose()

    async def _coordinate_bytes(self, url: str, coordinate_format: str) -> bytes:
        current = url
        owns_client = self._client is None
        client = self._client or httpx.AsyncClient(timeout=30.0, follow_redirects=False)
        try:
            for _ in range(4):
                parsed = urlparse(current)
                if parsed.scheme != "https" or parsed.hostname not in ALLOWED_STRUCTURE_HOSTS:
                    raise ProteinResolutionError("unsafe_structure_url", "The official structure source returned an unsupported coordinate host.")
                async with client.stream("GET", current, headers={"Accept": "application/octet-stream,chemical/x-mmcif"}) as response:
                    if response.status_code in {301, 302, 303, 307, 308}:
                        location = response.headers.get("location", "")
                        if not location:
                            raise ProteinResolutionError("structure_download_failed", "The structure download redirected without a destination.")
                        current = str(httpx.URL(current).join(location))
                        continue
                    response.raise_for_status()
                    declared_size = int(response.headers.get("content-length") or 0)
                    if declared_size > MAX_COORDINATE_BYTES:
                        raise ProteinResolutionError("invalid_structure", "The coordinate file exceeds the 50 MB safety limit.")
                    chunks = bytearray()
                    async for chunk in response.aiter_bytes():
                        chunks.extend(chunk)
                        if len(chunks) > MAX_COORDINATE_BYTES:
                            raise ProteinResolutionError("invalid_structure", "The coordinate file exceeds the 50 MB safety limit.")
                    data = bytes(chunks)
                if len(data) < 64 or len(data) > MAX_COORDINATE_BYTES:
                    raise ProteinResolutionError("invalid_structure", "The coordinate file size is outside the supported range.")
                lowered = data[:512].lower()
                if b"<html" in lowered or b"<!doctype" in lowered:
                    raise ProteinResolutionError("invalid_structure", "The coordinate source returned HTML instead of molecular coordinates.")
                if coordinate_format == "cif" and b"data_" not in lowered:
                    raise ProteinResolutionError("invalid_structure", "The downloaded AlphaFold file is not valid mmCIF content.")
                return data
            raise ProteinResolutionError("structure_download_failed", "The coordinate download exceeded the redirect limit.")
        except ProteinResolutionError:
            raise
        except Exception as exc:
            raise ProteinResolutionError("structure_download_failed", f"The coordinate file could not be downloaded: {exc}") from exc
        finally:
            if owns_client:
                await client.aclose()

    @staticmethod
    def _requested_text(request: VisualizationRequest, context_sources: list[EvidenceSource]) -> str:
        context = " ".join(source.excerpt for source in context_sources if source.origin in {"selection", "project"})
        return f"{request.prompt} {request.selection_text} {request.surrounding_context} {context}"[:20000]

    async def resolve(
        self,
        project_id: str,
        request: VisualizationRequest,
        context_sources: list[EvidenceSource],
        selected_candidate: ProteinResolutionCandidate | None = None,
    ) -> ProteinResolution:
        text = self._requested_text(request, context_sources)
        if selected_candidate:
            if selected_candidate.structure_source == "pdb" and selected_candidate.structure_id:
                if selected_candidate.uniprot_accession and re.search(r"(?i)\b(?:ligand|bound\s+to)\s+", request.prompt):
                    return ProteinResolution(resolved=await self._resolve_uniprot(project_id, request, selected_candidate.uniprot_accession, context_sources))
                return ProteinResolution(resolved=await self._resolve_pdb(project_id, request, selected_candidate.structure_id, context_sources))
            if selected_candidate.structure_source == "alphafold" and selected_candidate.uniprot_accession:
                entry = await self._json(f"https://rest.uniprot.org/uniprotkb/{selected_candidate.uniprot_accession}.json")
                source_id = f"uniprot:{selected_candidate.uniprot_accession}"
                identity = self._identity_from_uniprot(entry, request.prompt, source_id)
                uniprot_source = _db_source(
                    source_id, f"UniProtKB {selected_candidate.uniprot_accession}",
                    f"https://www.uniprot.org/uniprotkb/{selected_candidate.uniprot_accession}",
                    f"{identity.protein_name}; organism {identity.organism or 'not specified'}.",
                )
                return ProteinResolution(resolved=await self._resolve_alphafold(project_id, request, identity, context_sources, uniprot_source, entry))
            if selected_candidate.uniprot_accession:
                return ProteinResolution(resolved=await self._resolve_uniprot(project_id, request, selected_candidate.uniprot_accession, context_sources))

        explicit_pdb = PDB_RE.search(text)
        if explicit_pdb and ("pdb" in explicit_pdb.group(0).lower() or explicit_pdb.group(1).upper() not in {"SHOW", "THIS"}):
            try:
                return ProteinResolution(resolved=await self._resolve_pdb(project_id, request, explicit_pdb.group(1), context_sources))
            except ProteinResolutionError as exc:
                if "pdb" in explicit_pdb.group(0).lower():
                    raise exc

        explicit_uniprot = UNIPROT_RE.search(text)
        if explicit_uniprot:
            return ProteinResolution(resolved=await self._resolve_uniprot(project_id, request, explicit_uniprot.group(0), context_sources))

        query = re.sub(r"(?i)\b(?:visuali[sz]e|show|render|protein|structure|molecule|highlight|residue)\b", " ", request.prompt)
        query = re.sub(r"\s+", " ", query).strip(" .,:-") or request.selection_text.strip()
        if not query:
            raise ProteinResolutionError("protein_name_missing", "Name a protein, PDB ID, or UniProt accession to open the Protein Laboratory.")
        entries = await self._search_uniprot(query)
        if not entries:
            raise ProteinResolutionError("structure_not_found", f"No reviewed protein identity was found for “{query}”.")
        candidates = self._candidates(entries, query)
        if len(candidates) > 1:
            return ProteinResolution(candidates=candidates[:5])
        return ProteinResolution(resolved=await self._resolve_uniprot(project_id, request, candidates[0].uniprot_accession, context_sources))

    async def _search_uniprot(self, query: str) -> list[dict[str, Any]]:
        payload = await self._json(
            "https://rest.uniprot.org/uniprotkb/search",
            params={"query": f"({query}) AND (reviewed:true)", "format": "json", "size": 5},
        )
        results = list(payload.get("results") or [])
        if results:
            return results
        fallback = await self._json(
            "https://rest.uniprot.org/uniprotkb/search",
            params={"query": query, "format": "json", "size": 5},
        )
        return list(fallback.get("results") or [])

    @staticmethod
    def _identity_from_uniprot(entry: dict[str, Any], requested: str, source_id: str) -> ProteinIdentity:
        description = entry.get("proteinDescription") or {}
        recommended = ((description.get("recommendedName") or {}).get("fullName") or {}).get("value")
        submission = ((description.get("submissionNames") or [{}])[0].get("fullName") or {}).get("value")
        genes = entry.get("genes") or []
        gene = ((genes[0].get("geneName") or {}).get("value") if genes else "") or ""
        organism = entry.get("organism") or {}
        synonyms = [item.get("value", "") for item in (description.get("alternativeNames") or []) if isinstance(item, dict)]
        return ProteinIdentity(
            requested_label=requested,
            protein_name=recommended or submission or entry.get("uniProtkbId") or entry.get("primaryAccession") or requested,
            gene_name=gene,
            organism=organism.get("scientificName") or "",
            taxonomy_id=int(organism.get("taxonId") or 0),
            uniprot_accession=entry.get("primaryAccession") or "",
            synonyms=[value for value in synonyms if value][:8],
            source_ids=[source_id],
        )

    def _candidates(self, entries: list[dict[str, Any]], query: str) -> list[ProteinResolutionCandidate]:
        seen: set[str] = set()
        candidates: list[ProteinResolutionCandidate] = []
        for entry in entries:
            accession = str(entry.get("primaryAccession") or "")
            if not accession or accession in seen:
                continue
            seen.add(accession)
            identity = self._identity_from_uniprot(entry, query, f"uniprot:{accession}")
            pdb = self._best_pdb_xref(entry)
            reviewed = "reviewed" in str(entry.get("entryType") or "").lower()
            candidate_id = hashlib.sha256(f"{accession}|{pdb[0] if pdb else 'alphafold'}".encode()).hexdigest()[:20]
            candidates.append(ProteinResolutionCandidate(
                candidate_id=candidate_id,
                protein_name=identity.protein_name,
                gene_name=identity.gene_name,
                organism=identity.organism,
                uniprot_accession=accession,
                structure_source="pdb" if pdb else "alphafold",
                structure_id=pdb[0] if pdb else accession,
                reason=(
                    f"{'Reviewed' if reviewed else 'Unreviewed'} UniProt entry with experimental PDB {pdb[0]}."
                    if pdb else f"{'Reviewed' if reviewed else 'Unreviewed'} UniProt entry; AlphaFold structure will be checked."
                ),
                source_url=f"https://www.uniprot.org/uniprotkb/{accession}",
            ))
            if pdb and pdb[1] < 0.7:
                candidates.append(ProteinResolutionCandidate(
                    candidate_id=hashlib.sha256(f"{accession}|alphafold".encode()).hexdigest()[:20],
                    protein_name=identity.protein_name,
                    gene_name=identity.gene_name,
                    organism=identity.organism,
                    uniprot_accession=accession,
                    structure_source="alphafold",
                    structure_id=accession,
                    reason=f"Predicted full-length alternative; the best experimental PDB covers about {pdb[1] * 100:.0f}% of the sequence.",
                    source_url=f"https://alphafold.ebi.ac.uk/entry/{accession}",
                ))
        return candidates

    @staticmethod
    def _pdb_xrefs(entry: dict[str, Any]) -> list[tuple[str, float, float]]:
        length = int((entry.get("sequence") or {}).get("length") or 0)
        ranked: list[tuple[float, float, str]] = []
        for xref in entry.get("uniProtKBCrossReferences") or []:
            if xref.get("database") != "PDB":
                continue
            props = {item.get("key"): item.get("value") for item in xref.get("properties") or []}
            ranges = re.findall(r"(\d+)-(\d+)", props.get("Chains", ""))
            covered = sum(max(0, int(end) - int(start) + 1) for start, end in ranges)
            coverage = min(1.0, covered / length) if length and covered else 0.0
            match = re.search(r"([0-9]+(?:\.[0-9]+)?)", props.get("Resolution", ""))
            resolution = float(match.group(1)) if match else 99.0
            ranked.append((-coverage, resolution, str(xref.get("id") or "").upper()))
        return [(pdb_id, -coverage_neg, 0.0 if resolution == 99.0 else resolution) for coverage_neg, resolution, pdb_id in sorted(ranked)]

    @classmethod
    def _best_pdb_xref(cls, entry: dict[str, Any]) -> tuple[str, float, float] | None:
        ranked = cls._pdb_xrefs(entry)
        return ranked[0] if ranked else None

    async def _select_pdb_xref(self, entry: dict[str, Any], prompt: str) -> tuple[str, float, float] | None:
        ranked = self._pdb_xrefs(entry)
        if not ranked:
            return None
        ligand_match = re.search(r"(?i)\b(?:ligand|bound\s+to)\s+([A-Za-z0-9_-]{2,24})", prompt)
        if not ligand_match:
            return ranked[0]
        requested_ligand = ligand_match.group(1).lower()
        for candidate in ranked[:8]:
            try:
                metadata = await self._json(f"https://data.rcsb.org/rest/v1/core/entry/{candidate[0]}")
                nonpolymer_ids = list((metadata.get("rcsb_entry_container_identifiers") or {}).get("non_polymer_entity_ids") or [])
                rows = await asyncio.gather(*(
                    self._json(f"https://data.rcsb.org/rest/v1/core/nonpolymer_entity/{candidate[0]}/{entity_id}")
                    for entity_id in nonpolymer_ids
                ))
                labels = " ".join(
                    f"{(row.get('pdbx_entity_nonpoly') or {}).get('comp_id', '')} {(row.get('rcsb_nonpolymer_entity') or {}).get('pdbx_description', '')}"
                    for row in rows
                ).lower()
                if requested_ligand in labels:
                    return candidate
            except ProteinResolutionError:
                continue
        return ranked[0]

    async def _resolve_uniprot(
        self, project_id: str, request: VisualizationRequest, accession: str, context_sources: list[EvidenceSource]
    ) -> ResolvedProtein:
        accession = accession.upper()
        entry = await self._json(f"https://rest.uniprot.org/uniprotkb/{accession}.json")
        source_id = f"uniprot:{accession}"
        identity = self._identity_from_uniprot(entry, accession, source_id)
        uniprot_source = _db_source(
            source_id,
            f"UniProtKB {accession}",
            f"https://www.uniprot.org/uniprotkb/{accession}",
            f"{identity.protein_name}; gene {identity.gene_name or 'not specified'}; organism {identity.organism or 'not specified'}.",
        )
        best_pdb = await self._select_pdb_xref(entry, request.prompt)
        if best_pdb:
            resolved = await self._resolve_pdb(project_id, request, best_pdb[0], context_sources, preferred_accession=accession)
            resolved.identity = identity.model_copy(update={"source_ids": list(dict.fromkeys([*identity.source_ids, *resolved.identity.source_ids]))})
            resolved.sources.insert(0, uniprot_source)
            resolved.claims.insert(0, _claim("protein-identity", f"The resolved target is {identity.protein_name} ({accession}) from {identity.organism}.", [source_id]))
            if best_pdb[1] < 0.7:
                resolved.warnings.append(f"The selected experimental structure covers approximately {best_pdb[1] * 100:.0f}% of the UniProt sequence.")
            return resolved
        return await self._resolve_alphafold(project_id, request, identity, context_sources, uniprot_source, entry)

    async def _resolve_alphafold(
        self,
        project_id: str,
        request: VisualizationRequest,
        identity: ProteinIdentity,
        context_sources: list[EvidenceSource],
        uniprot_source: EvidenceSource,
        uniprot_entry: dict[str, Any],
    ) -> ResolvedProtein:
        payload = await self._json(f"https://alphafold.ebi.ac.uk/api/prediction/{identity.uniprot_accession}")
        record = payload[0] if isinstance(payload, list) and payload else None
        if not record or not record.get("cifUrl"):
            raise ProteinResolutionError("structure_not_found", "No experimental PDB structure or AlphaFold model was found for this protein.")
        coordinate_url = str(record["cifUrl"])
        data = await self._coordinate_bytes(coordinate_url, "cif")
        asset_id = self.store.save_asset(project_id, data, "cif")
        source_id = f"alphafold:{identity.uniprot_accession}"
        af_source = _db_source(
            source_id,
            f"AlphaFold DB {identity.uniprot_accession}",
            f"https://alphafold.ebi.ac.uk/entry/{identity.uniprot_accession}",
            "Predicted protein structure from AlphaFold DB; per-residue confidence is encoded as pLDDT.",
        )
        chain = ProteinChain(
            chain_id="A", auth_chain_id="A", entity_id="1", description=identity.protein_name,
            sequence_length=int(record.get("uniprotEnd") or 0), uniprot_accession=identity.uniprot_accession,
        )
        features = [ProteinFeature(
            feature_id="chain:A", kind="chain", label=f"Chain A · {identity.protein_name}",
            selector=ProteinFeatureSelector(chain_id="A"), color="#315E8A", claim_ids=["protein-chains"],
        )]
        for item in uniprot_entry.get("features") or []:
            feature_type = str(item.get("type") or "")
            if feature_type not in {"Domain", "Region", "Binding site", "Active site"}:
                continue
            location = item.get("location") or {}
            start = int(((location.get("start") or {}).get("value")) or 0)
            end = int(((location.get("end") or {}).get("value")) or start)
            if not start or end < start:
                continue
            kind = "domain" if feature_type in {"Domain", "Region"} else "binding_site"
            if len([feature for feature in features if feature.kind == kind]) >= (6 if kind == "domain" else 8):
                continue
            claim_id = "protein-domains" if kind == "domain" else "protein-binding-sites"
            description = str(item.get("description") or feature_type)
            features.append(ProteinFeature(
                feature_id=f"uniprot:{kind}:{start}:{end}", kind=kind, label=f"{description} · {start}{f'–{end}' if end != start else ''}",
                selector=ProteinFeatureSelector(chain_id="A", auth_chain_id="A", numbering="uniprot", start=start, end=end),
                color="#7A5AA6" if kind == "domain" else "#2B8A78", claim_ids=[claim_id],
                mapping_note="UniProt sequence annotation mapped directly onto the AlphaFold model.",
            ))
        requested_text = f"{request.prompt} {request.selection_text}"
        requested_mutation = MUTATION_RE.search(requested_text)
        requested_residue = RESIDUE_RE.search(requested_text)
        direct_mapping: dict[tuple[str, int], int] = {}
        if requested_mutation or requested_residue:
            position = int(requested_mutation.group(2) if requested_mutation else requested_residue.group(1))
            direct_mapping[(identity.uniprot_accession.upper(), position)] = position
        features.extend(self._requested_residue_features(request, [chain], identity.uniprot_accession, direct_mapping, ["protein-residue-mapping"]))
        structure = ProteinStructure(
            source="alphafold", structure_id=str(record.get("entryId") or f"AF-{identity.uniprot_accession}"),
            coordinate_asset_id=asset_id, coordinate_sha256=asset_id, coordinate_format="cif", source_url=coordinate_url,
            coverage_fraction=1.0, confidence_mode="plddt", chains=[chain], ligands=[],
        )
        sources = [*context_sources, uniprot_source, af_source]
        claims = [
            _claim("protein-identity", f"The resolved target is {identity.protein_name} ({identity.uniprot_accession}).", [uniprot_source.source_id]),
            _claim("structure-provenance", "The displayed coordinates are an AlphaFold prediction, not an experimental PDB structure.", [source_id]),
            _claim("protein-chains", "The predicted model is displayed as chain A.", [source_id]),
        ]
        if any(feature.kind == "domain" for feature in features):
            claims.append(_claim("protein-domains", "Displayed domains are reviewed UniProt sequence annotations mapped to the AlphaFold model.", [uniprot_source.source_id]))
        if any(feature.kind == "binding_site" for feature in features):
            claims.append(_claim("protein-binding-sites", "Displayed functional-site residues are reviewed UniProt annotations mapped to the AlphaFold model.", [uniprot_source.source_id]))
        if any(feature.kind in {"residue", "mutation"} for feature in features):
            claims.append(_claim("protein-residue-mapping", "AlphaFold residue numbering follows the resolved UniProt sequence.", [source_id, uniprot_source.source_id]))
        return ResolvedProtein(identity, structure, data, features, sources, claims, ["This is a predicted structure; low-confidence regions may not represent a stable conformation."])

    async def _resolve_pdb(
        self,
        project_id: str,
        request: VisualizationRequest,
        pdb_id: str,
        context_sources: list[EvidenceSource],
        preferred_accession: str = "",
    ) -> ResolvedProtein:
        pdb_id = pdb_id.upper()
        entry = await self._json(f"https://data.rcsb.org/rest/v1/core/entry/{pdb_id}")
        identifiers = entry.get("rcsb_entry_container_identifiers") or {}
        polymer_ids = [str(value) for value in identifiers.get("polymer_entity_ids") or []]
        nonpolymer_ids = [str(value) for value in identifiers.get("non_polymer_entity_ids") or []]
        polymer_rows, ligand_rows = await asyncio.gather(
            asyncio.gather(*(self._json(f"https://data.rcsb.org/rest/v1/core/polymer_entity/{pdb_id}/{entity_id}") for entity_id in polymer_ids)),
            asyncio.gather(*(self._json(f"https://data.rcsb.org/rest/v1/core/nonpolymer_entity/{pdb_id}/{entity_id}") for entity_id in nonpolymer_ids)),
        )
        protein_entities = [
            (entity_id, row)
            for entity_id, row in zip(polymer_ids, polymer_rows)
            if "protein" in str((row.get("entity_poly") or {}).get("rcsb_entity_polymer_type") or "").lower()
            or "polypeptide" in str((row.get("entity_poly") or {}).get("type") or "").lower()
        ]
        if not protein_entities:
            raise ProteinResolutionError("unsupported_biomolecule", f"PDB {pdb_id} does not contain a protein polymer supported by this laboratory.")
        polymer_ids = [entity_id for entity_id, _ in protein_entities]
        polymer_rows = [row for _, row in protein_entities]
        coordinate_url = f"https://models.rcsb.org/{pdb_id.lower()}.bcif"
        data = await self._coordinate_bytes(coordinate_url, "bcif")
        asset_id = self.store.save_asset(project_id, data, "bcif")

        chains: list[ProteinChain] = []
        accessions: list[str] = []
        descriptions: list[str] = []
        entity_accessions: dict[str, str] = {}
        for entity_id, row in zip(polymer_ids, polymer_rows):
            container = row.get("rcsb_polymer_entity_container_identifiers") or {}
            refs = container.get("reference_sequence_identifiers") or []
            accession = next((str(ref.get("database_accession")) for ref in refs if ref.get("database_name") == "UniProt"), "")
            if accession:
                accessions.append(accession)
                entity_accessions[entity_id] = accession
            description = str((row.get("rcsb_polymer_entity") or {}).get("pdbx_description") or f"Polymer entity {entity_id}")
            descriptions.append(description)
            asym_ids = list(container.get("asym_ids") or [])
            auth_ids = list(container.get("auth_asym_ids") or [])
            length = int((row.get("entity_poly") or {}).get("rcsb_sample_sequence_length") or 0)
            for index, chain_id in enumerate(asym_ids):
                chains.append(ProteinChain(
                    chain_id=str(chain_id), auth_chain_id=str(auth_ids[index] if index < len(auth_ids) else chain_id),
                    entity_id=entity_id, description=description, sequence_length=length, uniprot_accession=accession,
                ))

        ligands: list[ProteinLigand] = []
        for row in ligand_rows:
            container = row.get("rcsb_nonpolymer_entity_container_identifiers") or {}
            comp_id = str((row.get("pdbx_entity_nonpoly") or {}).get("comp_id") or "")
            name = str((row.get("rcsb_nonpolymer_entity") or {}).get("pdbx_description") or comp_id)
            asym_ids = list(container.get("asym_ids") or [])
            ligands.append(ProteinLigand(comp_id=comp_id, name=name, chain_id=str(asym_ids[0] if asym_ids else ""), instance_count=max(1, len(asym_ids))))

        accession = preferred_accession or next((value for value in accessions if value), "")
        identity = ProteinIdentity(
            requested_label=request.prompt, protein_name=descriptions[0] if descriptions else str((entry.get("struct") or {}).get("title") or pdb_id),
            uniprot_accession=accession, source_ids=[f"rcsb:{pdb_id}"],
        )
        identity_source: EvidenceSource | None = None
        if accession:
            try:
                uni = await self._json(f"https://rest.uniprot.org/uniprotkb/{accession}.json")
                identity = self._identity_from_uniprot(uni, request.prompt, f"uniprot:{accession}")
                identity_source = _db_source(
                    f"uniprot:{accession}", f"UniProtKB {accession}",
                    f"https://www.uniprot.org/uniprotkb/{accession}",
                    f"{identity.protein_name}; gene {identity.gene_name or 'not specified'}; organism {identity.organism or 'not specified'}.",
                )
            except ProteinResolutionError:
                pass

        resolution_values = (entry.get("rcsb_entry_info") or {}).get("resolution_combined") or []
        resolution = float(resolution_values[0]) if resolution_values else 0.0
        method = str(((entry.get("exptl") or [{}])[0]).get("method") or "")
        assembly_ids = list(identifiers.get("assembly_ids") or [])
        coverage_values = [float(ref.get("reference_sequence_coverage") or 0.0) for row in polymer_rows for ref in ((row.get("rcsb_polymer_entity_container_identifiers") or {}).get("reference_sequence_identifiers") or []) if ref.get("database_name") == "UniProt"]
        coverage = max(coverage_values) if coverage_values else 0.0
        source_id = f"rcsb:{pdb_id}"
        pdb_source = _db_source(
            source_id,
            f"RCSB PDB {pdb_id}",
            f"https://www.rcsb.org/structure/{pdb_id}",
            f"{(entry.get('struct') or {}).get('title') or pdb_id}; {method or 'experimental method unavailable'}; resolution {resolution or 'not reported'} Å.",
        )
        features = [ProteinFeature(
            feature_id=f"chain:{chain.chain_id}", kind="chain", label=f"Chain {chain.auth_chain_id} · {chain.description}",
            selector=ProteinFeatureSelector(chain_id=chain.chain_id, auth_chain_id=chain.auth_chain_id),
            color="#315E8A", claim_ids=["protein-chains"],
        ) for chain in chains]
        features.extend(ProteinFeature(
            feature_id=f"ligand:{ligand.comp_id}:{index}", kind="ligand", label=f"{ligand.comp_id} · {ligand.name}",
            selector=ProteinFeatureSelector(chain_id=ligand.chain_id, numbering="component", comp_id=ligand.comp_id),
            color="#C96F32", claim_ids=["protein-ligands"],
        ) for index, ligand in enumerate(ligands))
        sifts = await self._sifts_mappings(pdb_id, entity_accessions)
        annotation_features = await self._pdbe_features(pdb_id, polymer_ids, chains)
        features.extend(annotation_features)
        explicit_pdb_numbering = bool(PDB_RE.search(request.prompt) and RESIDUE_RE.search(f"{request.prompt} {request.selection_text}"))
        feature_accession = "" if explicit_pdb_numbering else accession
        features.extend(self._requested_residue_features(request, chains, feature_accession, sifts, ["protein-residue-mapping"]))
        structure = ProteinStructure(
            source="pdb", structure_id=pdb_id, pdb_id=pdb_id, assembly_id=str(assembly_ids[0] if assembly_ids else ""),
            coordinate_asset_id=asset_id, coordinate_sha256=asset_id, coordinate_format="bcif", source_url=coordinate_url,
            experimental_method=method, resolution_angstrom=resolution, coverage_fraction=coverage, confidence_mode="none",
            chains=chains, ligands=ligands,
        )
        claims = [
            _claim("structure-provenance", f"{pdb_id} is an experimental PDB structure determined by {method or 'an archived experimental method'}.", [source_id]),
            _claim("protein-chains", f"The structure contains {len(chains)} polymer chain instance(s).", [source_id]),
            _claim("protein-ligands", f"The structure contains {len(ligands)} catalogued non-polymer ligand type(s).", [source_id]),
        ]
        pdbe_source: EvidenceSource | None = None
        if any(feature.kind in {"domain", "binding_site"} for feature in annotation_features):
            pdbe_source = _db_source(
                f"pdbe:{pdb_id}", f"PDBe/SIFTS annotations for {pdb_id}",
                f"https://www.ebi.ac.uk/pdbe/entry/pdb/{pdb_id.lower()}",
                "Residue-level domains and ligand-binding annotations mapped to the archived PDB structure.",
            )
        if any(feature.kind == "domain" for feature in annotation_features):
            claims.append(_claim("protein-domains", "Displayed domain ranges come from PDBe integrated structural annotations.", [f"pdbe:{pdb_id}"]))
        if any(feature.kind == "binding_site" for feature in annotation_features):
            claims.append(_claim("protein-binding-sites", "Displayed binding-site residues come from PDBe ligand-contact annotations.", [f"pdbe:{pdb_id}"]))
        if identity_source:
            claims.insert(0, _claim("protein-identity", f"The structure maps to {identity.protein_name} ({accession}) from {identity.organism}.", [identity_source.source_id, source_id]))
        if any(feature.kind in {"residue", "mutation"} for feature in features):
            claims.append(_claim("protein-residue-mapping", "The requested residue was mapped using explicit PDB numbering or an official UniProt-to-PDB mapping.", [source_id]))
        elif MUTATION_RE.search(request.prompt) or RESIDUE_RE.search(request.prompt):
            claims.append(_claim("protein-residue-mapping", "The requested residue could not be mapped unambiguously to this structure.", [], missing=True))
        warnings: list[str] = []
        if (MUTATION_RE.search(request.prompt) or RESIDUE_RE.search(request.prompt)) and not any(feature.kind in {"residue", "mutation"} for feature in features):
            warnings.append("The requested residue was not highlighted because its numbering could not be mapped unambiguously.")
        official_sources = [source for source in (identity_source, pdb_source, pdbe_source) if source]
        return ResolvedProtein(identity, structure, data, features, [*context_sources, *official_sources], claims, warnings)

    async def _sifts_mappings(self, pdb_id: str, entity_accessions: dict[str, str]) -> dict[tuple[str, int], int]:
        mappings: dict[tuple[str, int], int] = {}
        for entity_id, accession in entity_accessions.items():
            try:
                payload = await self._json(f"https://www.ebi.ac.uk/pdbe/api/pdb/entry/uniprot_mapping/{pdb_id.lower()}/{entity_id}")
                rows = ((payload.get(pdb_id.lower()) or {}).get("data") or []) if isinstance(payload, dict) else []
                for row in rows:
                    if str(row.get("accession") or "").upper() != accession.upper():
                        continue
                    for segment in row.get("residues") or []:
                        pdb_start = int(segment.get("startIndex") or 0)
                        pdb_end = int(segment.get("endIndex") or 0)
                        uni_start = int(segment.get("unpStartIndex") or 0)
                        uni_end = int(segment.get("unpEndIndex") or 0)
                        if pdb_end - pdb_start != uni_end - uni_start:
                            continue
                        for uniprot_position in range(uni_start, uni_end + 1):
                            mappings[(accession.upper(), uniprot_position)] = pdb_start + (uniprot_position - uni_start)
            except ProteinResolutionError:
                continue
        return mappings

    async def _pdbe_features(self, pdb_id: str, entity_ids: list[str], chains: list[ProteinChain]) -> list[ProteinFeature]:
        output: list[ProteinFeature] = []
        seen_domains: set[tuple[str, int, int]] = set()
        seen_sites: set[tuple[str, int, int]] = set()
        for entity_id in entity_ids:
            entity_chains = [chain for chain in chains if chain.entity_id == entity_id]
            if not entity_chains:
                continue
            try:
                domains_payload, sites_payload = await asyncio.gather(
                    self._json(f"https://www.ebi.ac.uk/pdbe/api/pdb/entry/domains/{pdb_id.lower()}/{entity_id}"),
                    self._json(f"https://www.ebi.ac.uk/pdbe/api/pdb/entry/binding_sites/{pdb_id.lower()}/{entity_id}"),
                    return_exceptions=True,
                )
                if isinstance(domains_payload, dict):
                    rows = ((domains_payload.get(pdb_id.lower()) or {}).get("data") or [])
                    for row in rows:
                        data_type = str(row.get("dataType") or "Domain")
                        if data_type not in {"CATH", "SCOP", "InterPro"}:
                            continue
                        for residue in row.get("residues") or []:
                            start = int(residue.get("startIndex") or 0)
                            end = int(residue.get("endIndex") or 0)
                            details = residue.get("additionalData") or {}
                            name = str(details.get("domainName") or details.get("domainId") or row.get("name") or "Domain")
                            key = (name, start, end)
                            if not start or end < start or key in seen_domains or len([item for item in output if item.kind == "domain"]) >= 6:
                                continue
                            seen_domains.add(key)
                            chain = entity_chains[0]
                            output.append(ProteinFeature(
                                feature_id=f"domain:{entity_id}:{start}:{end}:{len(seen_domains)}", kind="domain",
                                label=f"{name} · {start}–{end}",
                                selector=ProteinFeatureSelector(chain_id=chain.chain_id, auth_chain_id=chain.auth_chain_id, numbering="author", start=start, end=end),
                                color="#7A5AA6", claim_ids=["protein-domains"], mapping_note=f"{data_type} annotation on chain {chain.auth_chain_id}.",
                            ))
                if isinstance(sites_payload, dict):
                    rows = ((sites_payload.get(pdb_id.lower()) or {}).get("data") or [])
                    for row in rows:
                        ligand = str(row.get("accession") or row.get("name") or "Ligand")
                        for residue in row.get("residues") or []:
                            start = int(residue.get("startIndex") or 0)
                            end = int(residue.get("endIndex") or start)
                            key = (ligand, start, end)
                            if not start or key in seen_sites or len([item for item in output if item.kind == "binding_site"]) >= 8:
                                continue
                            seen_sites.add(key)
                            chain = entity_chains[0]
                            output.append(ProteinFeature(
                                feature_id=f"site:{entity_id}:{ligand}:{start}:{end}", kind="binding_site",
                                label=f"{ligand} contact · {start}{f'–{end}' if end != start else ''}",
                                selector=ProteinFeatureSelector(chain_id=chain.chain_id, auth_chain_id=chain.auth_chain_id, numbering="author", start=start, end=end),
                                color="#2B8A78", claim_ids=["protein-binding-sites"], mapping_note=f"PDBe ligand-contact annotation on chain {chain.auth_chain_id}.",
                            ))
            except Exception:
                continue
        return output

    @staticmethod
    def _requested_residue_features(
        request: VisualizationRequest,
        chains: list[ProteinChain],
        accession: str,
        sifts: dict[tuple[str, int], int],
        claim_ids: list[str],
    ) -> list[ProteinFeature]:
        mutation = MUTATION_RE.search(f"{request.prompt} {request.selection_text}")
        residue = RESIDUE_RE.search(f"{request.prompt} {request.selection_text}")
        if not mutation and not residue:
            return []
        uniprot_position = int(mutation.group(2) if mutation else residue.group(1))
        label = mutation.group(0) if mutation else f"Residue {uniprot_position}"
        mapped_position = sifts.get((accession.upper(), uniprot_position)) if accession else None
        numbering = "label"
        if mapped_position is None and not accession:
            mapped_position = uniprot_position
            numbering = "author"
        if mapped_position is None:
            return []
        matching_chains = [chain for chain in chains if not accession or chain.uniprot_accession.upper() == accession.upper()]
        return [ProteinFeature(
            feature_id=f"residue:{chain.chain_id}:{mapped_position}",
            kind="mutation" if mutation else "residue",
            label=f"{label} · chain {chain.auth_chain_id}",
            selector=ProteinFeatureSelector(
                chain_id=chain.chain_id, auth_chain_id=chain.auth_chain_id, numbering=numbering,
                start=mapped_position, end=mapped_position,
            ),
            color="#C84A3A", claim_ids=claim_ids,
            mapping_note=(f"UniProt {uniprot_position} maps to PDB residue {mapped_position}." if accession else "Uses explicit PDB author numbering."),
        ) for chain in matching_chains]


class PendingProteinResolutions:
    def __init__(self) -> None:
        self._items: dict[str, tuple[float, VisualizationRequest, list[EvidenceSource], list[ProteinResolutionCandidate]]] = {}

    def create(self, request: VisualizationRequest, sources: list[EvidenceSource], candidates: list[ProteinResolutionCandidate]) -> str:
        self._purge()
        token = secrets.token_urlsafe(24)
        self._items[token] = (time.time() + 600, request, sources, candidates)
        return token

    def consume(self, token: str, candidate_id: str) -> tuple[VisualizationRequest, list[EvidenceSource], ProteinResolutionCandidate]:
        self._purge()
        item = self._items.pop(token, None)
        if not item:
            raise ProteinResolutionError("resolution_expired", "The protein choice expired. Run the visualization request again.")
        _, request, sources, candidates = item
        candidate = next((candidate for candidate in candidates if candidate.candidate_id == candidate_id), None)
        if not candidate:
            raise ProteinResolutionError("invalid_resolution_choice", "The selected protein candidate is no longer available.")
        return request, sources, candidate

    def _purge(self) -> None:
        now = time.time()
        self._items = {token: item for token, item in self._items.items() if item[0] > now}
