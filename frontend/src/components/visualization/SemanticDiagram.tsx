import { useMemo, useState } from "react"
import type { CompositionPanel } from "../../types"

type DiagramPanel = Extract<CompositionPanel, { kind: "diagram" }>
type Point = { x:number; y:number }

function positions(panel:DiagramPanel):Record<string,Point> {
  const diagram=panel.semantic!
  const count=Math.max(diagram.nodes.length,1)
  const groups=[...new Set(diagram.nodes.map(node=>node.group||"main"))]
  return Object.fromEntries(diagram.nodes.map((node,index)=>{
    if(diagram.layout==="cycle") {const angle=(Math.PI*2*index/count)-Math.PI/2;return [node.node_id,{x:400+260*Math.cos(angle),y:250+170*Math.sin(angle)}]}
    if(diagram.layout==="flow_vertical") return [node.node_id,{x:400+((index%2)-.5)*210,y:75+index*390/Math.max(count-1,1)}]
    if(diagram.layout==="layered"||diagram.layout==="recurrent_unrolled") {const group=Math.max(groups.indexOf(node.group||"main"),0),siblings=diagram.nodes.filter(item=>(item.group||"main")===(node.group||"main")),within=siblings.indexOf(node);return [node.node_id,{x:110+group*580/Math.max(groups.length-1,1),y:diagram.layout==="recurrent_unrolled"?155+within*190:100+within*300/Math.max(siblings.length-1,1)}]}
    return [node.node_id,{x:85+index*630/Math.max(count-1,1),y:250+(index%2?70:-70)}]
  }))
}

export function SemanticDiagram({panel,selection,onSelect}:{panel:DiagramPanel;selection:string;onSelect:(id:string)=>void}) {
  const diagram=panel.semantic!
  const layout=useMemo(()=>positions(panel),[panel])
  const [zoom,setZoom]=useState(1)
  const width=800/zoom,height=500/zoom,x=(800-width)/2,y=(500-height)/2
  const marker=`arrow-${diagram.diagram_id.replace(/[^a-z0-9]/gi,"")}`
  return <section className="semantic-diagram" aria-label={diagram.title||panel.title}>
    <header><span>{diagram.title||panel.title}</span><div><button onClick={()=>setZoom(value=>Math.min(2.2,value+.2))}>+</button><button onClick={()=>setZoom(value=>Math.max(.65,value-.2))}>−</button><button onClick={()=>setZoom(1)}>Reset</button></div></header>
    <svg viewBox={`${x} ${y} ${width} ${height}`} onWheel={event=>{event.preventDefault();setZoom(value=>Math.max(.65,Math.min(2.2,value+(event.deltaY<0?.12:-.12))))}}>
      <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>
      {diagram.edges.map((edge,index)=>{const from=layout[edge.source],to=layout[edge.target];if(!from||!to)return null;const dx=to.x-from.x,dy=to.y-from.y,length=Math.max(Math.hypot(dx,dy),1),sx=from.x+dx*60/length,sy=from.y+dy*35/length,tx=to.x-dx*60/length,ty=to.y-dy*35/length;return <g className={`semantic-edge semantic-edge--${edge.style}`} key={`${edge.source}-${edge.target}-${index}`}><line x1={sx} y1={sy} x2={tx} y2={ty} markerEnd={edge.direction==="none"?undefined:`url(#${marker})`}/>{edge.direction==="bidirectional"&&<line x1={tx} y1={ty+5} x2={sx} y2={sy+5} markerEnd={`url(#${marker})`}/>} {edge.label&&<text x={(sx+tx)/2} y={(sy+ty)/2-8}>{edge.label}</text>}</g>})}
      {diagram.nodes.map(node=>{const point=layout[node.node_id];const active=selection===node.node_id;return <g key={node.node_id} className={`semantic-node semantic-node--${node.role}${active?" is-selected":""}`} transform={`translate(${point.x},${point.y})`} onClick={()=>onSelect(node.node_id)} tabIndex={0} role="button" onKeyDown={event=>{if(event.key==="Enter"||event.key===" ")onSelect(node.node_id)}}><rect x="-62" y="-34" width="124" height="68" rx="14"/><text textAnchor="middle"><tspan x="0" dy={node.label.length>18?"-.35em":".35em"}>{node.label.slice(0,22)}</tspan>{node.label.length>22&&<tspan x="0" dy="1.2em">{node.label.slice(22,44)}</tspan>}</text></g>})}
    </svg>
  </section>
}
