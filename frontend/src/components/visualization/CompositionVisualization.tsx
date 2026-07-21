import { useCallback, useMemo, useState } from "react"
import type { CompositionPayload, RuntimeScalar } from "../../types"
import { API_BASE } from "../../lib/apiBase"
import { CompositionChart } from "./CompositionChart"
import { CompositionThreeScene } from "./CompositionThreeScene"
import { MolstarProteinViewer } from "./MolstarProteinViewer"
import { SemanticDiagram } from "./SemanticDiagram"
import { useCompositionRuntime } from "./compositionRuntime"
import "./compositionVisualization.css"

function CrossSection({a,b,c}:{a:number;b:number;c:number}) {
  const scale=70/Math.max(a,b,.01),rx=b*scale,ry=a*scale,fy=c*scale
  return <svg className="composition-cross-section" viewBox="0 0 240 210" role="img" aria-label="Synchronized elliptical cross-section">
    <line x1="25" x2="215" y1="105" y2="105" className="axis"/><line x1="120" x2="120" y1="18" y2="192" className="axis"/>
    <ellipse cx="120" cy="105" rx={rx} ry={ry} className="ellipse"/>
    <circle cx="120" cy={105-fy} r="4" className="focus"/><circle cx="120" cy={105+fy} r="4" className="focus"/>
    <line x1="120" x2={120+rx} y1="105" y2="105" className="measure"/><text x={126+rx/2} y="98">b = {b.toFixed(2)}</text>
    <line x1="120" x2="120" y1="105" y2={105-ry} className="measure"/><text x="126" y={104-ry/2}>a = {a.toFixed(2)}</text>
    <text x="10" y="202">foci ±{c.toFixed(3)}</text>
  </svg>
}

function ParameterControl({parameter,value,onChange}:{parameter:CompositionPayload["spec"]["parameters"][number];value:RuntimeScalar;onChange:(value:RuntimeScalar)=>void}) {
  if(parameter.value_type==="boolean") return <label className="composition-toggle"><input type="checkbox" checked={Boolean(value)} onChange={event=>onChange(event.target.checked)}/><span>{parameter.label}</span></label>
  if(parameter.value_type==="enum") return <label><span>{parameter.label}</span><select value={String(value)} onChange={event=>onChange(event.target.value)}>{parameter.constraints.allowed_values.map(option=><option key={option}>{option}</option>)}</select></label>
  const min=parameter.constraints.minimum??0,max=parameter.constraints.maximum??10,step=parameter.value_type==="integer"?1:Math.max((max-min)/200,.01)
  return <label className="composition-slider"><span>{parameter.label}<output>{Number(value).toFixed(parameter.value_type==="integer"?0:2)}</output></span><input type="range" min={min} max={max} step={step} value={Number(value)} onChange={event=>onChange(parameter.value_type==="integer"?Math.round(Number(event.target.value)):Number(event.target.value))}/></label>
}

export function CompositionVisualization({payload,projectId,lessonId}:{payload:CompositionPayload;projectId:string;lessonId:string}) {
  const {snapshot,transact,setSelection}=useCompositionRuntime(payload,projectId,lessonId)
  const [showDetails,setShowDetails]=useState(false)
  const [molecularError,setMolecularError]=useState("")
  const onSelect=useCallback((value:string)=>setSelection(value),[setSelection])
  const datasets=useMemo(()=>new Map(payload.spec.datasets.map(dataset=>[dataset.dataset_id,dataset])),[payload.spec.datasets])
  const panels=[...payload.spec.panels].sort((a,b)=>a.order-b.order)
  return <section className="composition-visualization">
    <div className="composition-toolbar">
      <span className="composition-name">{payload.spec.title}</span>
      <div className="composition-controls">{payload.spec.parameters.map(parameter=><ParameterControl key={parameter.parameter_id} parameter={parameter} value={snapshot.values[parameter.parameter_id]} onChange={value=>transact({[parameter.parameter_id]:value})}/>)}</div>
    </div>
    {snapshot.validationError&&<div className="composition-error">{snapshot.validationError}</div>}
    <div className={`composition-grid composition-grid--${Math.min(panels.length,3)}`}>
      {panels.map(panel=>{
        if(panel.kind==="three_scene") return <div className="composition-panel composition-panel--scene" key={panel.panel_id}><CompositionThreeScene geometry={panel.geometry} values={snapshot.values} derived={snapshot.derived} revision={snapshot.revision} onSelect={onSelect}/></div>
        if(panel.kind==="chart") {const dataset=datasets.get(panel.chart.dataset_id);return dataset?<div className="composition-panel composition-panel--chart" key={panel.panel_id}><CompositionChart spec={panel.chart} dataset={dataset} selection={snapshot.selection} onSelect={onSelect}/></div>:null}
        if(panel.kind==="diagram"&&panel.diagram_type==="ellipse_cross_section") return <div className="composition-panel composition-panel--diagram" key={panel.panel_id}><CrossSection a={Number(snapshot.values.a)} b={Number(snapshot.values.b)} c={snapshot.derived.c||0}/></div>
        if(panel.kind==="diagram"&&panel.diagram_type==="semantic"&&panel.semantic) return <div className="composition-panel composition-panel--semantic" key={panel.panel_id}><SemanticDiagram panel={panel} selection={snapshot.selection} onSelect={onSelect}/></div>
        if(panel.kind==="equation") return <div className="composition-panel composition-panel--equations" key={panel.panel_id}>{panel.equations.map(equation=><code key={equation}>{equation}</code>)}<dl>{payload.spec.derived_values.map(value=><div key={value.value_id}><dt>{value.label}</dt><dd>{snapshot.derived[value.value_id]?.toFixed(value.display_precision)} {value.unit}</dd></div>)}</dl></div>
        if(panel.kind==="annotation") return <div className="composition-panel composition-panel--annotation" key={panel.panel_id}>{panel.text}</div>
        if(panel.kind==="molecular"&&projectId&&lessonId) return <div className="composition-panel composition-panel--molecular" key={panel.panel_id}><MolstarProteinViewer assetUrl={`${API_BASE}/api/visual-lessons/${encodeURIComponent(projectId)}/${encodeURIComponent(lessonId)}/assets/${panel.asset_id}`} format={panel.coordinate_format} view={{representation:"cartoon",color_scheme:"chain",spin:false,background:"cream",visible_feature_ids:[]}} resetNonce={0} onError={setMolecularError}/>{molecularError&&<span>{molecularError}</span>}</div>
        return null
      })}
    </div>
    {snapshot.selection&&<div className="composition-selection">Selected: {snapshot.selection}</div>}
    <details className="composition-details" open={showDetails} onToggle={event=>setShowDetails(event.currentTarget.open)}><summary>Assumptions, properties and provenance</summary><div className="composition-details__body">
      {payload.spec.assumptions.length>0&&<ul>{payload.spec.assumptions.map(item=><li key={item}>{item}</li>)}</ul>}
      {payload.warnings.length>0&&<ul>{payload.warnings.map(item=><li key={item}>{item}</li>)}</ul>}
      {payload.spec.mathematical_properties.map(property=><p key={property.name}><strong>{property.name}:</strong> {String(property.value??"unknown")} <small>{property.status}{property.caveat?` · ${property.caveat}`:""}</small></p>)}
      <p>{payload.spec.provenance.interpretation}</p>
    </div></details>
  </section>
}
