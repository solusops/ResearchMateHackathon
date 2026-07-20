import { useEffect, useMemo, useState } from "react"
import type { GraphAlgorithmId, GraphAlgorithmPayload } from "../../types"
import { EvidenceDrawer } from "./EvidenceDrawer"
import "./graphAlgorithmVisualization.css"

const ALGORITHM_LABELS: Record<GraphAlgorithmId, string> = { bfs: "BFS", dfs: "DFS", dijkstra: "Dijkstra", astar: "A*" }
const formatCost = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 })

export function GraphAlgorithmVisualization({ payload }: { payload: GraphAlgorithmPayload }) {
  const { spec, compiled } = payload
  const [algorithm, setAlgorithm] = useState<GraphAlgorithmId>(spec.primary_algorithm)
  const [startNode, setStartNode] = useState(spec.initial_start_node)
  const [targetNode, setTargetNode] = useState(spec.initial_target_node)
  const [selectMode, setSelectMode] = useState<"start" | "target">("target")
  const [stepIndex, setStepIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(700)
  const [viewBox, setViewBox] = useState({ x: 0, y: 0, width: 1000, height: 600 })
  const branch = useMemo(() => compiled.branches.find((item) => item.algorithm === algorithm && item.start_node === startNode && item.target_node === targetNode) || compiled.branches[0], [algorithm, compiled.branches, startNode, targetNode])
  const step = branch.steps[Math.min(stepIndex, branch.steps.length - 1)]

  useEffect(() => {
    setStepIndex(0)
    setPlaying(false)
  }, [algorithm, startNode, targetNode])
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setStepIndex((current) => {
      if (current >= branch.steps.length - 1) {
        setPlaying(false)
        return current
      }
      return current + 1
    }), speed)
    return () => window.clearInterval(timer)
  }, [branch.steps.length, playing, speed])

  const nodeById = useMemo(() => Object.fromEntries(spec.nodes.map((node) => [node.node_id, node])), [spec.nodes])
  const visited = new Set(step.visited)
  const frontier = new Set(step.frontier)
  const path = new Set(step.final_path)
  const parentEdges = new Set(step.parent_edge_ids)
  const activeEdges = new Set(step.active_edge_ids)
  const chooseNode = (nodeId: string) => {
    if (selectMode === "start") {
      setStartNode(nodeId)
      setSelectMode("target")
    } else {
      setTargetNode(nodeId)
    }
  }
  const zoom = (factor: number) => setViewBox((current) => {
    const width = Math.min(1500, Math.max(360, current.width * factor))
    const height = width * 0.6
    return { x: current.x + (current.width - width) / 2, y: current.y + (current.height - height) / 2, width, height }
  })

  return (
    <section className="graph-visual" aria-label="Interactive graph pathfinding visualization">
      <div className="graph-toolbar">
        <div className="graph-algorithms" role="group" aria-label="Search algorithm">
          {(Object.keys(ALGORITHM_LABELS) as GraphAlgorithmId[]).map((item) => <button aria-pressed={algorithm === item} key={item} onClick={() => setAlgorithm(item)} type="button">{ALGORITHM_LABELS[item]}</button>)}
        </div>
        <div className="graph-endpoint-controls">
          <button aria-pressed={selectMode === "start"} onClick={() => setSelectMode("start")} type="button"><i className="is-start" />Start {startNode}</button>
          <button aria-pressed={selectMode === "target"} onClick={() => setSelectMode("target")} type="button"><i className="is-target" />Target {targetNode}</button>
          <button aria-label="Zoom graph in" onClick={() => zoom(0.8)} type="button">+</button>
          <button aria-label="Zoom graph out" onClick={() => zoom(1.25)} type="button">−</button>
          <button onClick={() => setViewBox({ x: 0, y: 0, width: 1000, height: 600 })} type="button">Reset view</button>
        </div>
      </div>

      <div className="graph-stage">
        <svg aria-label={`${ALGORITHM_LABELS[algorithm]} graph`} onWheel={(event) => { event.preventDefault(); zoom(event.deltaY < 0 ? 0.88 : 1.14) }} role="img" viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}>
          <defs>
            <marker id="graph-arrow" markerHeight="8" markerWidth="8" orient="auto" refX="17" refY="4"><path d="M0,0 L8,4 L0,8 Z" /></marker>
            <filter id="graph-node-shadow" height="150%" width="150%" x="-25%" y="-25%"><feDropShadow dx="0" dy="3" floodColor="#183a58" floodOpacity=".18" stdDeviation="4" /></filter>
          </defs>
          <g className="graph-edges">
            {spec.edges.map((edge) => {
              const source = nodeById[edge.source]
              const target = nodeById[edge.target]
              const state = activeEdges.has(edge.edge_id) ? "is-active" : parentEdges.has(edge.edge_id) ? "is-parent" : ""
              return <g className={state} key={edge.edge_id}>
                <line markerEnd={spec.directed ? "url(#graph-arrow)" : undefined} x1={source.x} x2={target.x} y1={source.y} y2={target.y} />
                <text x={(source.x + target.x) / 2} y={(source.y + target.y) / 2 - 9}>{formatCost(edge.weight)}</text>
              </g>
            })}
          </g>
          <g className="graph-nodes">
            {spec.nodes.map((node) => {
              const classes = [
                node.node_id === startNode ? "is-start" : "",
                node.node_id === targetNode ? "is-target" : "",
                node.node_id === step.current_node ? "is-current" : "",
                path.has(node.node_id) ? "is-path" : "",
                frontier.has(node.node_id) ? "is-frontier" : "",
                visited.has(node.node_id) ? "is-visited" : "",
              ].filter(Boolean).join(" ")
              return <g aria-label={`Node ${node.label}`} className={classes} key={node.node_id} onClick={() => chooseNode(node.node_id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") chooseNode(node.node_id) }} role="button" tabIndex={0} transform={`translate(${node.x} ${node.y})`}>
                <circle filter="url(#graph-node-shadow)" r="31" />
                <text>{node.label}</text>
                {node.node_id === startNode ? <text className="graph-node-role" y="49">start</text> : null}
                {node.node_id === targetNode ? <text className="graph-node-role" y="49">target</text> : null}
              </g>
            })}
          </g>
        </svg>

        <aside className="graph-state">
          <div className="graph-state__metric"><span>step</span><strong>{stepIndex} / {branch.steps.length - 1}</strong></div>
          <div><span>frontier</span><div className="graph-chip-row">{step.frontier.length ? step.frontier.map((node) => <i key={node}>{node}</i>) : <em>empty</em>}</div></div>
          <div><span>visited</span><div className="graph-chip-row is-visited">{step.visited.length ? step.visited.map((node) => <i key={node}>{node}</i>) : <em>none</em>}</div></div>
          <div className="graph-distances"><span>known cost</span>{Object.entries(step.distances).sort(([a], [b]) => a.localeCompare(b)).map(([node, value]) => <div key={node}><i>{node}</i><strong>{value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong></div>)}</div>
          {step.final_path.length ? <div className="graph-result"><span>path</span><strong>{step.final_path.join(" → ")}</strong><small>cost {formatCost(branch.path_cost)}</small></div> : null}
        </aside>
      </div>

      <div className="graph-playback">
        <button disabled={stepIndex === 0} onClick={() => { setPlaying(false); setStepIndex((value) => Math.max(0, value - 1)) }} type="button">Previous</button>
        <button aria-pressed={playing} onClick={() => setPlaying((value) => !value)} type="button">{playing ? "Pause" : "Play"}</button>
        <button disabled={stepIndex >= branch.steps.length - 1} onClick={() => { setPlaying(false); setStepIndex((value) => Math.min(branch.steps.length - 1, value + 1)) }} type="button">Next</button>
        <label><span>Search progress</span><input aria-label="Search step" max={branch.steps.length - 1} min="0" onChange={(event) => { setPlaying(false); setStepIndex(Number(event.target.value)) }} type="range" value={stepIndex} /></label>
        <select aria-label="Animation speed" onChange={(event) => setSpeed(Number(event.target.value))} value={speed}><option value="1100">Slow</option><option value="700">Normal</option><option value="350">Fast</option></select>
      </div>
      <p className="graph-caption">{step.description}</p>
      {spec.graph_is_illustrative ? <div className="graph-source-note">Sample graph · click “Start” or “Target”, then choose a node</div> : null}
      {payload.warnings.map((warning) => <div className="graph-source-note" key={warning}>{warning}</div>)}
      <details className="graph-details"><summary>Algorithm assumptions</summary><ul>{spec.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul></details>
      <EvidenceDrawer claims={spec.evidence_claims} sources={spec.evidence_sources} />
    </section>
  )
}
