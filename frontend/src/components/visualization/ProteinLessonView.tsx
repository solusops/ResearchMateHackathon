import { useMemo, useState } from "react"
import type { ProteinFeature, ProteinLessonPayload, ProteinViewSpec } from "../../types"
import { API_BASE } from "../../lib/apiBase"
import { EvidenceDrawer } from "./EvidenceDrawer"
import { MolstarProteinViewer } from "./MolstarProteinViewer"
import "./proteinLab.css"

interface Props {
  payload: ProteinLessonPayload
  projectId: string
  lessonId: string
}

const FEATURE_GROUPS: Array<{ kinds: ProteinFeature["kind"][]; title: string }> = [
  { kinds: ["chain", "domain"], title: "Chains and regions" },
  { kinds: ["ligand", "binding_site"], title: "Ligands and sites" },
  { kinds: ["residue", "mutation"], title: "Requested residues" },
]

export function ProteinLessonView({ payload, projectId, lessonId }: Props) {
  const { spec } = payload
  const initialFeature = spec.features.find((feature) => spec.view.visible_feature_ids.includes(feature.feature_id)) ?? null
  const [view, setView] = useState<ProteinViewSpec>(spec.view)
  const [focusedFeature, setFocusedFeature] = useState<ProteinFeature | null>(initialFeature)
  const [stepIndex, setStepIndex] = useState(0)
  const [resetNonce, setResetNonce] = useState(0)
  const [viewerError, setViewerError] = useState("")
  const assetUrl = `${API_BASE}/api/visual-lessons/${encodeURIComponent(projectId)}/${encodeURIComponent(lessonId)}/assets/${encodeURIComponent(spec.structure.coordinate_asset_id)}`
  const metadata = useMemo(() => {
    const items = [
      ["Structure", spec.structure.structure_id],
      ["Source", spec.structure.source === "pdb" ? "Experimental PDB" : "AlphaFold prediction"],
      ["Organism", spec.identity.organism || "Not reported"],
      ["Chains", String(spec.structure.chains.length)],
      ["Coverage", spec.structure.coverage_fraction ? `${Math.round(spec.structure.coverage_fraction * 100)}%` : "Not reported"],
    ]
    if (spec.structure.experimental_method) items.push(["Method", spec.structure.experimental_method])
    if (spec.structure.resolution_angstrom) items.push(["Resolution", `${spec.structure.resolution_angstrom.toFixed(2)} Å`])
    return items
  }, [spec])

  const setViewField = <K extends keyof ProteinViewSpec>(key: K, value: ProteinViewSpec[K]) => setView((current) => ({ ...current, [key]: value }))
  const reset = () => {
    setView(spec.view)
    setFocusedFeature(initialFeature)
    setStepIndex(0)
    setViewerError("")
    setResetNonce((value) => value + 1)
  }

  return (
    <section className="protein-lab" aria-label="Protein Laboratory">
      <header className="protein-lab__header">
        <div>
          <span className="protein-lab__eyebrow">Protein Laboratory · verified structure</span>
          <h2>{spec.title}</h2>
          <p>{spec.interpretation}</p>
        </div>
        <div className="protein-lab__badges">
          <span className={`protein-source-badge is-${spec.structure.source}`}>{spec.structure.source === "pdb" ? "Experimental PDB" : "Predicted AlphaFold"}</span>
          {spec.identity.uniprot_accession && <span className="protein-badge">UniProt {spec.identity.uniprot_accession}</span>}
          <span className="protein-badge">Official coordinates</span>
          {payload.warnings.length > 0 && <span className="protein-badge is-warning">Degraded context</span>}
        </div>
      </header>

      <div className="protein-identity-strip">
        <strong>{spec.identity.protein_name}</strong>
        {spec.identity.gene_name && <span>{spec.identity.gene_name}</span>}
        {spec.identity.organism && <span>{spec.identity.organism}</span>}
      </div>

      <div className="protein-controls" aria-label="Protein representation controls">
        <label>Representation
          <select value={view.representation} onChange={(event) => setViewField("representation", event.target.value as ProteinViewSpec["representation"])}>
            <option value="cartoon">Cartoon</option>
            <option value="surface">Molecular surface</option>
            <option value="ball_and_stick">Ball and stick</option>
          </select>
        </label>
        <label>Color
          <select value={view.color_scheme} onChange={(event) => setViewField("color_scheme", event.target.value as ProteinViewSpec["color_scheme"])}>
            <option value="chain">By chain</option>
            <option value="secondary_structure">Secondary structure</option>
            {spec.structure.confidence_mode === "plddt" && <option value="confidence">pLDDT confidence</option>}
          </select>
        </label>
        <label>Background
          <select value={view.background} onChange={(event) => setViewField("background", event.target.value as ProteinViewSpec["background"])}>
            <option value="cream">Cream</option>
            <option value="white">White</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <button aria-pressed={view.spin} onClick={() => setViewField("spin", !view.spin)} type="button">{view.spin ? "Stop spin" : "Spin"}</button>
        <button onClick={() => setResetNonce((value) => value + 1)} type="button">Reset camera</button>
        <button onClick={reset} type="button">Reset lesson</button>
      </div>

      <div className="protein-lab__workspace">
        <div className="protein-viewport-shell">
          <MolstarProteinViewer assetUrl={assetUrl} focusedFeature={focusedFeature} format={spec.structure.coordinate_format} onError={setViewerError} resetNonce={resetNonce} view={view} />
          {viewerError && <div className="protein-viewer-error">Structure viewer: {viewerError}</div>}
          <div className="protein-viewport-caption">
            <span>{focusedFeature ? `Focused: ${focusedFeature.label}` : "Drag to rotate · scroll to zoom · click a verified feature to focus"}</span>
            <span>Coordinates: {spec.structure.structure_id}</span>
          </div>
        </div>

        <aside className="protein-feature-panel">
          {FEATURE_GROUPS.map((group) => {
            const features = spec.features.filter((feature) => group.kinds.includes(feature.kind))
            if (!features.length) return null
            return <div key={group.title}><h3>{group.title}</h3><div className="protein-feature-chips">{features.map((feature) => (
              <button className={focusedFeature?.feature_id === feature.feature_id ? "is-active" : ""} key={feature.feature_id} onClick={() => { setFocusedFeature(feature); setViewerError("") }} type="button">
                <span style={{ background: feature.color }} />{feature.label}
              </button>
            ))}</div>{focusedFeature && group.kinds.includes(focusedFeature.kind) && focusedFeature.mapping_note && <p className="protein-mapping-note">{focusedFeature.mapping_note}</p>}</div>
          })}
          <h3>Structure record</h3>
          <dl>{metadata.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </aside>
      </div>

      <div className="protein-timeline">
        <div className="protein-timeline__controls">
          <button disabled={stepIndex === 0} onClick={() => setStepIndex((value) => value - 1)} type="button">Previous</button>
          <span>{stepIndex + 1} / {spec.timeline.length}</span>
          <button disabled={stepIndex === spec.timeline.length - 1} onClick={() => setStepIndex((value) => value + 1)} type="button">Next</button>
        </div>
        <div><strong>{spec.timeline[stepIndex]?.label}</strong><p>{spec.timeline[stepIndex]?.explanation}</p></div>
        <div className="protein-timeline__rail">{spec.timeline.map((step, index) => <button aria-label={`Go to ${step.label}`} className={index <= stepIndex ? "is-active" : ""} key={step.step_id} onClick={() => setStepIndex(index)} type="button" />)}</div>
      </div>

      {spec.assumptions.length > 0 && <details className="protein-assumptions"><summary>Interpretation boundaries</summary><ul>{spec.assumptions.map((item) => <li key={item}>{item}</li>)}</ul></details>}
      {payload.warnings.map((warning) => <div className="protein-warning" key={warning}>{warning}</div>)}
      <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources} />
    </section>
  )
}
