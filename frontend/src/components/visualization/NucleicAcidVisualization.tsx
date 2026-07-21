import { useMemo, useState } from "react"
import type { NucleicAcidPayload, NucleicFeature, ProteinViewSpec } from "../../types"
import { API_BASE } from "../../lib/apiBase"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { MolstarProteinViewer } from "./MolstarProteinViewer"
import { NucleicComparison } from "./NucleicComparison"
import { NucleicHelixView } from "./NucleicHelixView"
import { NucleobaseMoleculeView } from "./NucleobaseMoleculeView"
import { NucleotideChemistry } from "./NucleotideChemistry"
import "./nucleicVisualization.css"

interface Props {
  payload: NucleicAcidPayload
  projectId: string
  lessonId: string
}

type ViewMode = "helix_3d" | "molecule_3d" | "chemistry" | "comparison" | "structure"

const BASE_COLORS: Record<string, string> = { A: "#59B88A", T: "#E56F9A", U: "#E56F9A", G: "#C566E5", C: "#7482EA" }

export function NucleicAcidVisualization({ payload, projectId, lessonId }: Props) {
  const { spec, compiled } = payload
  const [viewMode, setViewMode] = useState<ViewMode>(spec.composition.primary_view)
  const [selectedBase, setSelectedBase] = useState<string>(spec.focus_base || (spec.molecule === "rna" ? "U" : "A"))
  const [focusedFeature, setFocusedFeature] = useState<NucleicFeature | null>(null)
  const [resetNonce, setResetNonce] = useState(0)
  const [viewerError, setViewerError] = useState("")
  const [helixError, setHelixError] = useState("")
  const [molecularView, setMolecularView] = useState<ProteinViewSpec>({ representation: "ball_and_stick", color_scheme: "chain", spin: false, background: "cream", visible_feature_ids: [] })
  const firstForm = compiled.forms[0]
  const chemistryMolecule = spec.molecule === "rna" ? "rna" : "dna"
  const assetUrl = spec.structure
    ? `${API_BASE}/api/visual-lessons/${encodeURIComponent(projectId)}/${encodeURIComponent(lessonId)}/assets/${encodeURIComponent(spec.structure.coordinate_asset_id)}`
    : ""
  const availableViews = useMemo(() => {
    if (spec.structure) return ["structure"] as ViewMode[]
    if (spec.nucleobase_molecule) return ["molecule_3d", "chemistry"] as ViewMode[]
    const modes: ViewMode[] = ["helix_3d", "chemistry"]
    if (spec.mode === "comparison") modes.splice(1, 0, "comparison")
    return modes
  }, [spec.mode, spec.nucleobase_molecule, spec.structure])
  const visibleFeatures = spec.features.filter((feature) => spec.composition.visible_feature_ids.includes(feature.feature_id))

  const setMolecularField = <K extends keyof ProteinViewSpec>(key: K, value: ProteinViewSpec[K]) => setMolecularView((current) => ({ ...current, [key]: value }))

  return (
    <section className="nucleic-visual" aria-label="DNA and RNA visualization">
      <div className="nucleic-toolbar">
        <div className="nucleic-toolbar__modes" role="group" aria-label="Visualization mode">
          {availableViews.map((mode) => <button aria-pressed={viewMode === mode} key={mode} onClick={() => setViewMode(mode)} type="button">
            {mode === "molecule_3d" ? "3D molecule" : mode === "helix_3d" ? "3D helix" : mode === "chemistry" ? "Chemistry" : mode === "comparison" ? "Compare" : "Structure"}
          </button>)}
        </div>
        <div className="nucleic-toolbar__status">
          {spec.sequence_is_illustrative && !spec.focus_base && <span>illustrative sequence</span>}
          {spec.structure && <span>PDB {spec.structure.pdb_id}</span>}
          {payload.warnings.length > 0 && <span className="is-warning">degraded research</span>}
        </div>
      </div>

      <div className={`nucleic-viewport is-${viewMode}`}>
        {viewMode === "helix_3d" && firstForm && <NucleicHelixView form={firstForm} onError={setHelixError} onSelectBase={(base) => { setSelectedBase(base); setViewMode("chemistry") }} />}
        {viewMode === "helix_3d" && helixError && <div className="nucleic-runtime-error">{helixError}</div>}
        {viewMode === "molecule_3d" && spec.nucleobase_molecule && <NucleobaseMoleculeView molecule={spec.nucleobase_molecule} onError={setHelixError} />}
        {viewMode === "molecule_3d" && helixError && <div className="nucleic-runtime-error">{helixError}</div>}
        {viewMode === "chemistry" && <NucleotideChemistry base={selectedBase} molecule={chemistryMolecule} moleculeData={spec.nucleobase_molecule} onBaseChange={setSelectedBase} />}
        {viewMode === "comparison" && <NucleicComparison forms={compiled.forms} spec={spec} />}
        {viewMode === "structure" && spec.structure && <>
          <MolstarProteinViewer
            assetUrl={assetUrl}
            focusedFeature={focusedFeature}
            format={spec.structure.coordinate_format}
            onError={setViewerError}
            resetNonce={resetNonce}
            view={molecularView}
          />
          {viewerError && <div className="nucleic-runtime-error">{viewerError}</div>}
          <div className="nucleic-structure-tools">
            {spec.features.length > 0 && <select aria-label="Focus molecular feature" onChange={(event) => setFocusedFeature(spec.features.find((feature) => feature.feature_id === event.target.value) ?? null)} value={focusedFeature?.feature_id || ""}>
              <option value="">focus feature</option>
              {spec.features.map((feature) => <option key={feature.feature_id} value={feature.feature_id}>{feature.label}</option>)}
            </select>}
            <button aria-pressed={molecularView.representation === "cartoon"} onClick={() => setMolecularField("representation", "cartoon")} type="button">ribbon</button>
            <button aria-pressed={molecularView.representation === "ball_and_stick"} onClick={() => setMolecularField("representation", "ball_and_stick")} type="button">atoms</button>
            <button aria-pressed={molecularView.spin} onClick={() => setMolecularField("spin", !molecularView.spin)} type="button">spin</button>
            <button onClick={() => setResetNonce((value) => value + 1)} type="button">reset</button>
          </div>
        </>}

        {viewMode === "helix_3d" && !spec.structure && <div className="nucleic-legend" aria-label="Base color legend">
          {Object.entries(BASE_COLORS).filter(([base]) => chemistryMolecule === "rna" ? base !== "T" : base !== "U").map(([base, color]) => <span key={base}><i style={{ background: color }} />{base}</span>)}
        </div>}
        {spec.structure && visibleFeatures.length > 0 && <div className="nucleic-chain-overlay">
          {visibleFeatures.map((feature) => <button aria-pressed={focusedFeature?.feature_id === feature.feature_id} key={feature.feature_id} onClick={() => setFocusedFeature(feature)} type="button"><i style={{ background: feature.color }} />{feature.label}</button>)}
        </div>}
        {spec.structure && <div className="nucleic-structure-meta">
          <span>{spec.structure.experimental_method || "archived structure"}</span>
          {spec.structure.resolution_angstrom > 0 && <span>{spec.structure.resolution_angstrom.toFixed(2)} Å</span>}
          <span>{spec.structure.chains.length} chains</span>
        </div>}
      </div>

      {spec.sequence && !spec.focus_base && <div className="nucleic-sequence-strip">
        <span>5′</span><code>{spec.sequence}</code><span>3′</span>
        {spec.complement && <><span>3′</span><code>{spec.complement}</code><span>5′</span></>}
      </div>}
      {spec.composition.caption && <p className="nucleic-caption">{spec.composition.caption}</p>}
      {spec.assumptions.length > 0 && <details className="nucleic-details"><summary>representation boundaries</summary><ul>{spec.assumptions.map((item) => <li key={item}>{item}</li>)}</ul></details>}
      {payload.warnings.map((warning) => <div className="nucleic-warning" key={warning}>{warning}</div>)}
      <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources} />
    </section>
  )
}
