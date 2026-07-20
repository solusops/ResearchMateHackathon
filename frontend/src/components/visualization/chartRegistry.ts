import type { ChartFamily, SemanticChartSpec } from "../../types"

export type ChartRendererId = "plotly"|"d3"|"svg"
interface RendererCapability { id:ChartRendererId;families:ReadonlySet<ChartFamily>;features:ReadonlySet<string>;recommendedPointCount:number;hardPointCount:number }

const registry:RendererCapability[]=[
  {id:"plotly",families:new Set(["line","scatter","area","bar","histogram","box","violin","heatmap","contour","error-band"]),features:new Set(["zoom","hover","select-datum","brush-range","linked-selection"]),recommendedPointCount:20_000,hardPointCount:100_000},
  {id:"d3",families:new Set(["force-graph","tree","sankey","hierarchy","chord","treemap","packed-circles"]),features:new Set(["zoom","hover","select-datum","linked-selection"]),recommendedPointCount:2_000,hardPointCount:10_000},
  {id:"svg",families:new Set(["heatmap"]),features:new Set(["hover","select-datum","linked-selection"]),recommendedPointCount:400,hardPointCount:2_500},
]

export function resolveChartRenderer(spec:SemanticChartSpec,rowCount:number):ChartRendererId {
  const candidates=registry.filter(item=>item.families.has(spec.family)&&rowCount<=item.hardPointCount&&spec.interactions.every(interaction=>item.features.has(interaction)))
  if(!candidates.length)throw new Error(`No verified renderer supports ${spec.family} with the requested interactions and data volume`)
  if(spec.renderer_preference!=="automatic"){
    const preferred=candidates.find(item=>item.id===spec.renderer_preference)
    if(preferred)return preferred.id
  }
  return candidates[0].id
}
