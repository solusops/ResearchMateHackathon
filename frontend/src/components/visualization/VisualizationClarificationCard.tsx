import { useState } from "react"
import type { VisualizationClarificationCandidate, VisualizationClarificationPayload } from "../../types"

export function VisualizationClarificationCard({resolution,onSelect,onRefine}:{resolution:VisualizationClarificationPayload;onSelect:(candidate:VisualizationClarificationCandidate)=>void;onRefine:(text:string)=>void}) {
  const [refinement,setRefinement]=useState("")
  return <section className="visual-clarification-card">
    <span>Clarify the visual</span>
    <h3>{resolution.question}</h3>
    {resolution.reason&&<p>{resolution.reason}</p>}
    <div>{resolution.candidates.map(candidate=><button key={candidate.candidate_id} onClick={()=>onSelect(candidate)} type="button"><strong>{candidate.label}</strong><small>{candidate.description}</small></button>)}</div>
    {resolution.allow_free_text&&<form onSubmit={event=>{event.preventDefault();if(refinement.trim())onRefine(refinement.trim())}}><input value={refinement} onChange={event=>setRefinement(event.target.value)} placeholder="Or describe the exact visual you want"/><button type="submit" disabled={!refinement.trim()}>Continue</button></form>}
  </section>
}
