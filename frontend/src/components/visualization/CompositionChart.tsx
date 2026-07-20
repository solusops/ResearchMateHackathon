import { useEffect, useMemo, useRef } from "react"
import type { CompositionDataset, SemanticChartSpec } from "../../types"
import { resolveChartRenderer } from "./chartRegistry"
import { compileChartRows } from "./chartData"

function field(spec: SemanticChartSpec, channel: string) { return spec.encodings.find((item)=>item.channel===channel)?.field || channel }

export function CompositionChart({ spec, dataset, selection, onSelect }:{spec:SemanticChartSpec;dataset:CompositionDataset;selection:string;onSelect:(value:string)=>void}) {
  const hostRef=useRef<HTMLDivElement>(null)
  const rows=useMemo(()=>compileChartRows(dataset,spec.transforms),[dataset,spec.transforms])
  const renderer=resolveChartRenderer(spec,rows.length)

  useEffect(()=>{
    const host=hostRef.current;if(!host)return
    if(renderer==="d3"){
      let cancelled=false
      void (async()=>{
        const d3=await import("d3");if(cancelled)return
        host.replaceChildren()
        const width=Math.max(host.clientWidth,420),height=Math.max(host.clientHeight,390)
        const source=field(spec,"source"),target=field(spec,"target"),weight=field(spec,"weight")
        const ids=new Set<string>();rows.forEach(row=>{ids.add(String(row[source]));ids.add(String(row[target]))})
        const nodes=Array.from(ids).map(id=>({id}));const links=rows.map(row=>({source:String(row[source]),target:String(row[target]),weight:Number(row[weight]??1)}))
        const svg=d3.select(host).append("svg").attr("viewBox",`0 0 ${width} ${height}`).attr("role","img").attr("aria-label","Interactive force graph")
        const zoomRoot=svg.append("g")
        svg.call(d3.zoom<SVGSVGElement,unknown>().scaleExtent([.3,5]).on("zoom",event=>zoomRoot.attr("transform",event.transform)))
        const lines=zoomRoot.append("g").selectAll("line").data(links).join("line").attr("stroke","#9dafc2").attr("stroke-width",d=>Math.max(1,d.weight))
        const groups=zoomRoot.append("g").selectAll("g").data(nodes).join("g").style("cursor","pointer").on("click",(_,d)=>onSelect(d.id))
        groups.append("circle").attr("r",18).attr("fill",d=>selection===d.id?"#c56b2d":"#1a3557").attr("stroke","#fff").attr("stroke-width",2)
        groups.append("text").text(d=>d.id).attr("text-anchor","middle").attr("dy",4).attr("fill","white").attr("font-size",10)
        const simulation=d3.forceSimulation(nodes as d3.SimulationNodeDatum[]).force("link",d3.forceLink(links).id((d:any)=>d.id).distance(90)).force("charge",d3.forceManyBody().strength(-260)).force("center",d3.forceCenter(width/2,height/2)).force("collision",d3.forceCollide(26)).on("tick",()=>{
          lines.attr("x1",d=>(d.source as any).x).attr("y1",d=>(d.source as any).y).attr("x2",d=>(d.target as any).x).attr("y2",d=>(d.target as any).y)
          groups.attr("transform",(d:any)=>`translate(${d.x},${d.y})`)
        })
        const drag=d3.drag<SVGGElement,{id:string;x?:number;y?:number;fx?:number|null;fy?:number|null}>().on("start",(event,d)=>{if(!event.active)simulation.alphaTarget(.3).restart();d.fx=d.x;d.fy=d.y}).on("drag",(event,d)=>{d.fx=event.x;d.fy=event.y}).on("end",(event,d)=>{if(!event.active)simulation.alphaTarget(0);d.fx=null;d.fy=null})
        groups.call(drag as any)
      })()
      return()=>{cancelled=true;host.replaceChildren()}
    }
    let cancelled=false
    void (async()=>{
      const Plotly=(await import("plotly.js-dist-min")).default;if(cancelled)return
      const xField=field(spec,"x"),yField=field(spec,"y")
      const x=rows.map(row=>row[xField]),y=rows.map(row=>row[yField])
      const type=spec.family==="heatmap"||spec.family==="contour"?spec.family:"scatter"
      const trace:any=type==="scatter"?{x,y,type,mode:spec.family==="line"||spec.family==="area"?"lines+markers":"markers",fill:spec.family==="area"?"tozeroy":undefined,marker:{color:"#2f80c9",size:8},line:{color:"#1a5c9a",width:3}}:{z:rows.map(row=>dataset.columns.map(column=>Number(row[column]??0))),type,colorscale:"Blues"}
      if(spec.family==="bar")trace.type="bar"
      await Plotly.newPlot(host,[trace],{margin:{l:54,r:20,t:20,b:50},paper_bgcolor:"#fbf8f3",plot_bgcolor:"#fbf8f3",font:{family:"system-ui",color:"#1a3557"},xaxis:{title:spec.x_label,gridcolor:"#e3ded6"},yaxis:{title:spec.y_label,gridcolor:"#e3ded6"},dragmode:"pan",showlegend:false},{responsive:true,displaylogo:false,scrollZoom:true})
      ;(host as any).on?.("plotly_click",(event:any)=>onSelect(String(event.points?.[0]?.pointIndex??"")))
    })()
    return()=>{cancelled=true;void import("plotly.js-dist-min").then(module=>module.default.purge(host))}
  },[dataset.columns,onSelect,renderer,rows,selection,spec])
  return <div ref={hostRef} className="composition-chart" />
}
