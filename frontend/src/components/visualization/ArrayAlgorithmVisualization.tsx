import { useEffect, useMemo, useState } from "react"
import type { ArrayAlgorithmId, ArrayAlgorithmPayload } from "../../types"
import { EvidenceDrawer } from "./EvidenceDrawer"
import "./arrayAlgorithmVisualization.css"

const LABELS: Record<ArrayAlgorithmId,string> = { bubble_sort:"Bubble", insertion_sort:"Insertion", selection_sort:"Selection", merge_sort:"Merge", quick_sort:"Quicksort", linear_search:"Linear search", binary_search:"Binary search" }
const format = (value:number) => value.toLocaleString(undefined,{maximumFractionDigits:2})

export function ArrayAlgorithmVisualization({payload}:{payload:ArrayAlgorithmPayload}) {
  const {spec,compiled}=payload
  const [algorithm,setAlgorithm]=useState<ArrayAlgorithmId>(spec.primary_algorithm)
  const [stepIndex,setStepIndex]=useState(0)
  const [playing,setPlaying]=useState(false)
  const [speed,setSpeed]=useState(550)
  const [zoom,setZoom]=useState(1)
  const branch=useMemo(()=>compiled.branches.find(item=>item.algorithm===algorithm)||compiled.branches[0],[algorithm,compiled.branches])
  const step=branch.steps[Math.min(stepIndex,branch.steps.length-1)]
  useEffect(()=>{setStepIndex(0);setPlaying(false)},[algorithm])
  useEffect(()=>{if(!playing)return;const timer=window.setInterval(()=>setStepIndex(current=>{if(current>=branch.steps.length-1){setPlaying(false);return current}return current+1}),speed);return()=>window.clearInterval(timer)},[branch.steps.length,playing,speed])
  const low=Math.min(...step.values), high=Math.max(...step.values), span=Math.max(high-low,1)
  const compared=new Set(step.compared_indices), active=new Set(step.active_indices), sorted=new Set(step.sorted_indices)
  return <section className="array-visual" aria-label="Interactive sorting and searching visualization">
    <div className="array-toolbar">
      <div className="array-algorithms">{spec.enabled_algorithms.map(item=><button aria-pressed={algorithm===item} key={item} onClick={()=>setAlgorithm(item)} type="button">{LABELS[item]}</button>)}</div>
      <div className="array-zoom"><button aria-label="Make array cells smaller" onClick={()=>setZoom(value=>Math.max(.65,value-.15))} type="button">−</button><button aria-label="Make array cells larger" onClick={()=>setZoom(value=>Math.min(1.8,value+.15))} type="button">+</button><button onClick={()=>setZoom(1)} type="button">Reset view</button></div>
    </div>
    <div className="array-stage" style={{"--array-zoom":zoom} as React.CSSProperties}>
      <div className="array-bars">
        {step.values.map((value,index)=>{
          const classes=[compared.has(index)?"is-compared":"",active.has(index)?"is-active":"",sorted.has(index)?"is-sorted":"",step.pivot_index===index?"is-pivot":"",step.found_index===index?"is-found":"",step.range_start>=0&&(index<step.range_start||index>step.range_end)?"is-muted":""].filter(Boolean).join(" ")
          const height=18+((value-low)/span)*72
          return <div className={`array-item ${classes}`} key={index}><span className="array-value">{format(value)}</span><i style={{height:`${height}%`}}/><small>{index}</small></div>
        })}
      </div>
      {spec.has_search_target?<div className="array-target"><span>target</span><strong>{format(spec.search_target)}</strong></div>:null}
    </div>
    <div className="array-playback">
      <button disabled={stepIndex===0} onClick={()=>{setPlaying(false);setStepIndex(value=>Math.max(0,value-1))}} type="button">Previous</button>
      <button aria-pressed={playing} onClick={()=>setPlaying(value=>!value)} type="button">{playing?"Pause":"Play"}</button>
      <button disabled={stepIndex>=branch.steps.length-1} onClick={()=>{setPlaying(false);setStepIndex(value=>Math.min(branch.steps.length-1,value+1))}} type="button">Next</button>
      <label><span>Execution</span><input aria-label="Algorithm step" max={branch.steps.length-1} min="0" onChange={event=>{setPlaying(false);setStepIndex(Number(event.target.value))}} type="range" value={stepIndex}/><output>{stepIndex}/{branch.steps.length-1}</output></label>
      <select aria-label="Animation speed" onChange={event=>setSpeed(Number(event.target.value))} value={speed}><option value="900">Slow</option><option value="550">Normal</option><option value="240">Fast</option></select>
    </div>
    <div className="array-readout"><p>{step.description}</p><div><span>comparisons <strong>{step.comparisons}</strong></span><span>writes <strong>{step.writes}</strong></span><span>operation <strong>{step.operation.replace("_"," ")}</strong></span></div></div>
    {spec.input_is_illustrative?<div className="array-note">Sample input · supply a bracketed array to use your own values</div>:null}
    {payload.warnings.map(warning=><div className="array-note" key={warning}>{warning}</div>)}
    <details className="array-details"><summary>Algorithm assumptions</summary><ul>{spec.assumptions.map(assumption=><li key={assumption}>{assumption}</li>)}</ul></details>
    <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources}/>
  </section>
}
