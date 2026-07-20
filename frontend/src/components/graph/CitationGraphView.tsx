import { useEffect, useMemo, useRef, useState } from "react"
import { activeCitationNeighborhood, toCitationFlow, yearColor } from "../../lib/citationGraph"
import type { CitationMap, CitationMapNode } from "../../lib/citationGraph"
import type { CitationGraphPayload } from "../../types"

interface Props {
  graph: CitationGraphPayload | null
  loading?: boolean
  onNodeClick: (nodeId: string) => void
  hoveredId?: string | null
  selectedId?: string | null
  onHover?: (id: string | null) => void
  seedId?: string | null
}

interface SimNode extends CitationMapNode {
  x: number
  y: number
  vx: number
  vy: number
  fixed: boolean
}

interface SimEdge {
  id: string
  source: SimNode
  target: SimNode
  evidence: string
  curve: number
}

interface GraphComponent {
  nodes: CitationMapNode[]
  edgeCount: number
}

const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.8
const FIT_PADDING = 64
const NODE_WIDTH = 148
const NODE_HEIGHT = 58
const NODE_GAP = 22

function nodeOrder(a: CitationMapNode, b: CitationMapNode) {
  return a.authorYearLabel.localeCompare(b.authorYearLabel) || a.id.localeCompare(b.id)
}

function citationComponents(map: CitationMap): GraphComponent[] {
  const nodeById = new Map(map.nodes.map((node) => [node.id, node]))
  const adjacency = new Map<string, Set<string>>(map.nodes.map((node) => [node.id, new Set<string>()]))
  const edgeCount = new Map<string, number>(map.nodes.map((node) => [node.id, 0]))

  for (const edge of map.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    adjacency.get(edge.source)?.add(edge.target)
    adjacency.get(edge.target)?.add(edge.source)
    edgeCount.set(edge.source, (edgeCount.get(edge.source) ?? 0) + 1)
    if (edge.target !== edge.source) edgeCount.set(edge.target, (edgeCount.get(edge.target) ?? 0) + 1)
  }

  const remaining = new Set(map.nodes.map((node) => node.id))
  const components: GraphComponent[] = []
  while (remaining.size) {
    const firstId = [...remaining].sort((a, b) => nodeOrder(nodeById.get(a)!, nodeById.get(b)!))[0]
    const queue = [firstId]
    const ids: string[] = []
    let edges = 0
    remaining.delete(firstId)
    while (queue.length) {
      const id = queue.shift()!
      ids.push(id)
      edges += edgeCount.get(id) ?? 0
      for (const next of adjacency.get(id) ?? []) {
        if (remaining.delete(next)) queue.push(next)
      }
    }
    components.push({
      nodes: ids.map((id) => nodeById.get(id)!).sort(nodeOrder),
      edgeCount: Math.ceil(edges / 2),
    })
  }
  return components
}

function componentRadius(component: GraphComponent): number {
  if (component.nodes.length <= 1) return 0
  const largestNode = Math.max(...component.nodes.map((node) => node.radius))
  return Math.max(74, Math.sqrt(component.nodes.length) * 46 + largestNode)
}

function deterministicLayout(map: CitationMap, seedId?: string | null): { nodes: SimNode[]; edges: SimEdge[] } {
  const positions = new Map<string, { x: number; y: number }>()
  const components = citationComponents(map)
  const connected = components
    .filter((component) => component.edgeCount > 0)
    .sort((a, b) => b.nodes.length - a.nodes.length || nodeOrder(a.nodes[0], b.nodes[0]))
  const disconnected = components
    .filter((component) => component.edgeCount === 0)
    .flatMap((component) => component.nodes)
    .sort(nodeOrder)

  let connectedBottom = 0
  if (connected.length) {
    const columns = Math.ceil(Math.sqrt(connected.length))
    const largestRadius = Math.max(...connected.map(componentRadius))
    const cellWidth = Math.max(280, largestRadius * 2 + 120)
    const cellHeight = Math.max(240, largestRadius * 2 + 100)
    const rows = Math.ceil(connected.length / columns)
    connected.forEach((component, componentIndex) => {
      const column = componentIndex % columns
      const row = Math.floor(componentIndex / columns)
      const centerX = (column - (columns - 1) / 2) * cellWidth
      const centerY = (row - (rows - 1) / 2) * cellHeight - 48
      const radius = componentRadius(component)
      connectedBottom = Math.max(connectedBottom, centerY + radius)
      if (component.nodes.length === 1) {
        positions.set(component.nodes[0].id, { x: centerX, y: centerY })
        return
      }
      const seed = component.nodes.find((node) => node.id === seedId)
      if (seed) positions.set(seed.id, { x: centerX, y: centerY })
      const orbitNodes = seed ? component.nodes.filter((node) => node.id !== seed.id) : component.nodes
      orbitNodes.forEach((node, nodeIndex) => {
        const angle = (nodeIndex / orbitNodes.length) * Math.PI * 2 - Math.PI / 2
        positions.set(node.id, {
          x: centerX + Math.cos(angle) * radius,
          y: centerY + Math.sin(angle) * radius * 0.78,
        })
      })
    })
  }

  if (disconnected.length) {
    const columns = Math.min(5, Math.max(1, Math.ceil(Math.sqrt(disconnected.length))))
    const rows = Math.ceil(disconnected.length / columns)
    const startY = connected.length ? connectedBottom + 164 : -((rows - 1) * 124) / 2
    disconnected.forEach((node, index) => {
      const column = index % columns
      const row = Math.floor(index / columns)
      positions.set(node.id, {
        x: (column - (columns - 1) / 2) * 166,
        y: startY + row * 124,
      })
    })
  }

  const nodes = map.nodes.map((node) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 }
    return { ...node, ...position, vx: 0, vy: 0, fixed: false }
  })
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const pairedEdges = new Map<string, typeof map.edges>()
  for (const edge of map.edges) {
    const key = [edge.source, edge.target].sort().join("::")
    pairedEdges.set(key, [...(pairedEdges.get(key) ?? []), edge])
  }
  const edgeCurve = new Map<string, number>()
  for (const group of pairedEdges.values()) {
    group.forEach((edge, index) => {
      const direction = edge.source.localeCompare(edge.target) <= 0 ? 1 : -1
      const curve = group.length > 1
        ? (index - (group.length - 1) / 2) * 28
        : 12 * direction
      edgeCurve.set(edge.id, curve)
    })
  }
  const edges = map.edges.flatMap((edge) => {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    return source && target ? [{ id: edge.id, source, target, evidence: edge.evidence, curve: edgeCurve.get(edge.id) ?? 0 }] : []
  })
  return { nodes, edges }
}

export function CitationGraphView({ graph, loading = false, onNodeClick, hoveredId = null, selectedId = null, onHover, seedId = null }: Props) {
  const map: CitationMap = useMemo(() => (graph ? toCitationFlow(graph) : { nodes: [], edges: [] }), [graph])
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const nodesRef = useRef<SimNode[]>([])
  const edgesRef = useRef<SimEdge[]>([])
  const transformRef = useRef({ zoom: 1, panX: 0, panY: 0 })
  const viewportRef = useRef({ width: 1, height: 1 })
  const pointerRef = useRef<{ mode: "pan" | "drag"; node?: SimNode; x: number; y: number } | null>(null)
  const hoveredRef = useRef<string | null>(null)
  const pointerScreenRef = useRef<{ x: number; y: number } | null>(null)
  const drawFrameRef = useRef<number | null>(null)
  const simulationHeatRef = useRef(0)
  const initialFitPendingRef = useRef(false)
  const requestDrawRef = useRef<() => void>(() => undefined)
  const fitViewRef = useRef<() => void>(() => undefined)
  const pathCacheRef = useRef<{ id: string | null; map: CitationMap | null; nodeIds: Set<string>; edgeIds: Set<string> }>({ id: null, map: null, nodeIds: new Set(), edgeIds: new Set() })
  const mapRef = useRef(map)
  const selectedIdRef = useRef(selectedId)
  const interactionRef = useRef({ onNodeClick, onHover })
  const renderDataRef = useRef({ minYear: 0, maxYear: 0 })
  const [hoverLocalId, setHoverLocalId] = useState<string | null>(null)
  const [layoutVersion, setLayoutVersion] = useState(0)

  const hasNodes = map.nodes.length > 0
  const hasEdges = map.edges.length > 0
  const nodeSignature = useMemo(() => map.nodes.map((node) => node.id).sort().join("|"), [map.nodes])
  const years = useMemo(() => map.nodes.map((node) => node.year).filter((year): year is number => year != null), [map])
  const minYear = years.length ? Math.min(...years) : 0
  const maxYear = years.length ? Math.max(...years) : 0
  mapRef.current = map
  selectedIdRef.current = selectedId
  interactionRef.current = { onNodeClick, onHover }
  renderDataRef.current = { minYear, maxYear }

  useEffect(() => {
    hoveredRef.current = hoveredId ?? null
    requestDrawRef.current()
  }, [hoveredId])

  useEffect(() => {
    requestDrawRef.current()
  }, [selectedId])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const toScreen = (x: number, y: number) => {
      const { zoom, panX, panY } = transformRef.current
      const { width, height } = viewportRef.current
      return { x: width / 2 + panX + x * zoom, y: height / 2 + panY + y * zoom }
    }
    const toWorld = (x: number, y: number) => {
      const { zoom, panX, panY } = transformRef.current
      const { width, height } = viewportRef.current
      return { x: (x - width / 2 - panX) / zoom, y: (y - height / 2 - panY) / zoom }
    }
    const fitView = () => {
      const nodes = nodesRef.current
      const { width: viewportWidth, height: viewportHeight } = viewportRef.current
      if (!nodes.length || viewportWidth <= 1 || viewportHeight <= 1) return
      const minX = Math.min(...nodes.map((node) => node.x - NODE_WIDTH / 2 - 36))
      const maxX = Math.max(...nodes.map((node) => node.x + NODE_WIDTH / 2 + 36))
      const minY = Math.min(...nodes.map((node) => node.y - NODE_HEIGHT / 2 - 36))
      const maxY = Math.max(...nodes.map((node) => node.y + NODE_HEIGHT / 2 + 36))
      const width = Math.max(1, maxX - minX)
      const height = Math.max(1, maxY - minY)
      const usableWidth = Math.max(1, viewportWidth - FIT_PADDING * 2)
      const usableHeight = Math.max(1, viewportHeight - FIT_PADDING * 2)
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(usableWidth / width, usableHeight / height)))
      transformRef.current = {
        zoom,
        panX: -((minX + maxX) / 2) * zoom,
        panY: -((minY + maxY) / 2) * zoom,
      }
      requestDrawRef.current()
    }
    const cardBoundary = (
      center: { x: number; y: number },
      toward: { x: number; y: number },
      halfWidth: number,
      halfHeight: number,
    ) => {
      const dx = toward.x - center.x
      const dy = toward.y - center.y
      if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return center
      const scale = Math.min(
        Math.abs(dx) < 0.001 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(dx),
        Math.abs(dy) < 0.001 ? Number.POSITIVE_INFINITY : halfHeight / Math.abs(dy),
      )
      return { x: center.x + dx * scale, y: center.y + dy * scale }
    }
    const drawEdge = (edge: SimEdge, active: boolean, dimmed: boolean) => {
      const sourceCenter = toScreen(edge.source.x, edge.source.y)
      const targetCenter = toScreen(edge.target.x, edge.target.y)
      const distance = Math.hypot(targetCenter.x - sourceCenter.x, targetCenter.y - sourceCenter.y)
      if (distance < 2) return
      const normalX = -(targetCenter.y - sourceCenter.y) / distance
      const normalY = (targetCenter.x - sourceCenter.x) / distance
      const control = {
        x: (sourceCenter.x + targetCenter.x) / 2 + normalX * edge.curve * transformRef.current.zoom,
        y: (sourceCenter.y + targetCenter.y) / 2 + normalY * edge.curve * transformRef.current.zoom,
      }
      const halfWidth = (NODE_WIDTH / 2) * transformRef.current.zoom
      const halfHeight = (NODE_HEIGHT / 2) * transformRef.current.zoom
      const source = cardBoundary(sourceCenter, control, halfWidth, halfHeight)
      const target = cardBoundary(targetCenter, control, halfWidth, halfHeight)
      ctx.save()
      ctx.globalAlpha = active ? 0.95 : dimmed ? 0.12 : 0.48
      ctx.strokeStyle = active ? "#1A3557" : "#8FA0AE"
      ctx.lineWidth = active ? 2.2 : 1.15
      ctx.beginPath()
      ctx.moveTo(source.x, source.y)
      ctx.quadraticCurveTo(control.x, control.y, target.x, target.y)
      ctx.stroke()
      ctx.restore()
    }
    const roundedRect = (x: number, y: number, width: number, height: number, radius: number) => {
      const r = Math.min(radius, width / 2, height / 2)
      ctx.beginPath()
      ctx.moveTo(x + r, y)
      ctx.lineTo(x + width - r, y)
      ctx.quadraticCurveTo(x + width, y, x + width, y + r)
      ctx.lineTo(x + width, y + height - r)
      ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
      ctx.lineTo(x + r, y + height)
      ctx.quadraticCurveTo(x, y + height, x, y + height - r)
      ctx.lineTo(x, y + r)
      ctx.quadraticCurveTo(x, y, x + r, y)
      ctx.closePath()
    }
    const wrappedLines = (text: string, maxWidth: number, maxLines: number): string[] => {
      const words = text.trim().split(/\s+/).filter(Boolean)
      if (!words.length) return ["Untitled paper"]
      const lines: string[] = []
      let current = ""
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word
        if (ctx.measureText(candidate).width <= maxWidth || !current) {
          current = candidate
          continue
        }
        lines.push(current)
        current = word
        if (lines.length === maxLines - 1) break
      }
      if (lines.length < maxLines && current) lines.push(current)
      const consumed = lines.join(" ").split(/\s+/).length
      if (consumed < words.length || ctx.measureText(lines[lines.length - 1] ?? "").width > maxWidth) {
        let last = lines[maxLines - 1] ?? lines[lines.length - 1] ?? ""
        while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1).trimEnd()
        lines[Math.min(maxLines, lines.length) - 1] = `${last}…`
      }
      return lines.slice(0, maxLines)
    }
    const tickPhysics = () => {
      const nodes = nodesRef.current
      const heat = simulationHeatRef.current
      if (heat <= 0.002 || nodes.length < 2) return false

      for (const edge of edgesRef.current) {
        const dx = edge.target.x - edge.source.x
        const dy = edge.target.y - edge.source.y
        const distance = Math.max(1, Math.hypot(dx, dy))
        const spring = (distance - 218) * 0.006 * heat
        const fx = (dx / distance) * spring
        const fy = (dy / distance) * spring
        if (!edge.source.fixed) { edge.source.vx += fx; edge.source.vy += fy }
        if (!edge.target.fixed) { edge.target.vx -= fx; edge.target.vy -= fy }
      }

      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i]
        if (!a.fixed) {
          a.vx += -a.x * 0.00045 * heat
          a.vy += -a.y * 0.00045 * heat
        }
        for (let j = i + 1; j < nodes.length; j += 1) {
          const b = nodes[j]
          let dx = b.x - a.x
          let dy = b.y - a.y
          if (Math.abs(dx) + Math.abs(dy) < 0.01) {
            dx = ((i + 1) * 17 % 11) - 5
            dy = ((j + 1) * 13 % 11) - 5
          }
          const distanceSq = Math.max(400, dx * dx + dy * dy)
          const distance = Math.sqrt(distanceSq)
          const force = Math.min(1.8, 12500 / distanceSq) * heat
          const fx = (dx / distance) * force
          const fy = (dy / distance) * force
          if (!a.fixed) { a.vx -= fx; a.vy -= fy }
          if (!b.fixed) { b.vx += fx; b.vy += fy }
        }
      }

      for (const node of nodes) {
        if (node.fixed) continue
        node.vx *= 0.84
        node.vy *= 0.84
        node.x += node.vx
        node.y += node.vy
      }

      // Rectangular collision, repeated so dense clusters cannot settle with cards overlapping.
      for (let pass = 0; pass < 4; pass += 1) {
        for (let i = 0; i < nodes.length; i += 1) {
          for (let j = i + 1; j < nodes.length; j += 1) {
            const a = nodes[i]
            const b = nodes[j]
            const dx = b.x - a.x
            const dy = b.y - a.y
            const overlapX = NODE_WIDTH + NODE_GAP - Math.abs(dx)
            const overlapY = NODE_HEIGHT + NODE_GAP - Math.abs(dy)
            if (overlapX <= 0 || overlapY <= 0) continue
            if (overlapX < overlapY) {
              const shift = overlapX / (a.fixed || b.fixed ? 1 : 2)
              const sign = dx >= 0 ? 1 : -1
              if (!a.fixed) a.x -= shift * sign
              if (!b.fixed) b.x += shift * sign
            } else {
              const shift = overlapY / (a.fixed || b.fixed ? 1 : 2)
              const sign = dy >= 0 ? 1 : -1
              if (!a.fixed) a.y -= shift * sign
              if (!b.fixed) b.y += shift * sign
            }
          }
        }
      }
      simulationHeatRef.current *= 0.975
      return true
    }
    const draw = () => {
      drawFrameRef.current = null
      const simulationRunning = tickPhysics()
      const { width, height } = viewportRef.current
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = "#FFFFFF"
      ctx.fillRect(0, 0, width, height)

      const activeId = hoveredRef.current ?? selectedIdRef.current
      const activeMap = mapRef.current
      if (pathCacheRef.current.id !== activeId || pathCacheRef.current.map !== activeMap) {
        pathCacheRef.current = activeId
          ? { id: activeId, map: activeMap, ...activeCitationNeighborhood(activeMap, activeId) }
          : { id: null, map: activeMap, nodeIds: new Set(), edgeIds: new Set() }
      }
      const { nodeIds: activeNodeIds, edgeIds: activeEdgeIds } = pathCacheRef.current
      for (const edge of edgesRef.current) drawEdge(edge, activeEdgeIds.has(edge.id), activeNodeIds.size > 0)

      const { zoom } = transformRef.current
      const { minYear: currentMinYear, maxYear: currentMaxYear } = renderDataRef.current
      for (const node of nodesRef.current) {
        const point = toScreen(node.x, node.y)
        const dim = activeNodeIds.size > 0 && !activeNodeIds.has(node.id)
        const hovered = hoveredRef.current === node.id
        const selected = selectedIdRef.current === node.id
        const cardWidth = NODE_WIDTH * zoom
        const cardHeight = NODE_HEIGHT * zoom
        const left = point.x - cardWidth / 2
        const top = point.y - cardHeight / 2
        ctx.save()
        ctx.globalAlpha = dim ? 0.2 : 1
        roundedRect(left, top, cardWidth, cardHeight, 7 * zoom)
        ctx.fillStyle = hovered || selected ? "#F7F4EE" : "#FFFDFC"
        ctx.fill()
        ctx.lineWidth = hovered || selected ? 2.2 : node.isOwned ? 1.6 : 1.1
        ctx.strokeStyle = hovered || selected ? "#1A3557" : node.isOwned ? "#587080" : "#A7B2BA"
        ctx.stroke()
        ctx.fillStyle = yearColor(node.year, currentMinYear, currentMaxYear)
        roundedRect(left, top, 5 * zoom, cardHeight, 3 * zoom)
        ctx.fill()
        ctx.font = `${hovered ? 600 : 700} ${Math.max(8, (hovered ? 11 : 12) * zoom)}px ${hovered ? "system-ui, sans-serif" : "'Libre Caslon Text', Georgia, serif"}`
        ctx.fillStyle = "#1A3557"
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        if (hovered) {
          const lines = wrappedLines(node.raw.title || node.label, cardWidth - 22 * zoom, 3)
          const lineHeight = 14 * zoom
          lines.forEach((line, index) => {
            ctx.fillText(line, point.x + 2 * zoom, point.y + (index - (lines.length - 1) / 2) * lineHeight)
          })
        } else {
          const label = node.authorYearLabel
          let contained = label
          const maxTextWidth = cardWidth - 22 * zoom
          while (contained.length > 3 && ctx.measureText(`${contained}…`).width > maxTextWidth) contained = contained.slice(0, -1)
          ctx.fillText(contained === label ? label : `${contained.trimEnd()}…`, point.x + 2 * zoom, point.y)
        }
        ctx.restore()
      }
      if (simulationRunning) {
        requestDraw()
      } else if (initialFitPendingRef.current) {
        initialFitPendingRef.current = false
        fitViewRef.current()
      }
    }
    const requestDraw = () => {
      if (drawFrameRef.current === null) drawFrameRef.current = requestAnimationFrame(draw)
    }
    const resize = () => {
      const rect = container.getBoundingClientRect()
      const width = Math.max(1, Math.floor(rect.width))
      const height = Math.max(1, Math.floor(rect.height))
      const dpr = window.devicePixelRatio || 1
      const changed = width !== viewportRef.current.width || height !== viewportRef.current.height
      viewportRef.current = { width, height }
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr)
        canvas.height = Math.floor(height * dpr)
        canvas.style.width = `${width}px`
        canvas.style.height = `${height}px`
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
      if (changed && nodesRef.current.length) fitView()
      requestDraw()
    }
    const hitNode = (clientX: number, clientY: number): SimNode | undefined => {
      const rect = canvas.getBoundingClientRect()
      const x = clientX - rect.left
      const y = clientY - rect.top
      return nodesRef.current.find((node) => {
        const point = toScreen(node.x, node.y)
        const { zoom } = transformRef.current
        return Math.abs(point.x - x) <= (NODE_WIDTH / 2) * zoom + 5
          && Math.abs(point.y - y) <= (NODE_HEIGHT / 2) * zoom + 5
      })
    }
    const onPointerDown = (event: PointerEvent) => {
      initialFitPendingRef.current = false
      const rect = canvas.getBoundingClientRect()
      const node = hitNode(event.clientX, event.clientY)
      canvas.setPointerCapture(event.pointerId)
      if (node) {
        const world = toWorld(event.clientX - rect.left, event.clientY - rect.top)
        node.x = world.x
        node.y = world.y
        node.vx = 0
        node.vy = 0
        node.fixed = true
        pointerRef.current = { mode: "drag", node, x: event.clientX, y: event.clientY }
      } else {
        pointerRef.current = { mode: "pan", x: event.clientX, y: event.clientY }
      }
      requestDraw()
    }
    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      pointerScreenRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      const pointer = pointerRef.current
      if (pointer?.mode === "drag" && pointer.node) {
        const world = toWorld(event.clientX - rect.left, event.clientY - rect.top)
        pointer.node.x = world.x
        pointer.node.y = world.y
        simulationHeatRef.current = Math.max(simulationHeatRef.current, 0.28)
        requestDraw()
        return
      }
      if (pointer?.mode === "pan") {
        transformRef.current.panX += event.clientX - pointer.x
        transformRef.current.panY += event.clientY - pointer.y
        pointer.x = event.clientX
        pointer.y = event.clientY
        requestDraw()
        return
      }
      const next = hitNode(event.clientX, event.clientY)?.id ?? null
      if (next !== hoveredRef.current) {
        hoveredRef.current = next
        setHoverLocalId(next)
        interactionRef.current.onHover?.(next)
      }
      requestDraw()
    }
    const onPointerLeave = () => {
      pointerScreenRef.current = null
      if (hoveredRef.current !== null) {
        hoveredRef.current = null
        setHoverLocalId(null)
        interactionRef.current.onHover?.(null)
      }
      requestDraw()
    }
    const onPointerUp = (event: PointerEvent) => {
      const pointer = pointerRef.current
      if (pointer?.mode === "drag" && pointer.node) {
        const moved = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 5
        pointer.node.vx = 0
        pointer.node.vy = 0
        if (moved) {
          pointer.node.fixed = true
        } else {
          pointer.node.fixed = false
          simulationHeatRef.current = Math.max(simulationHeatRef.current, 0.28)
          interactionRef.current.onNodeClick(pointer.node.id)
        }
      }
      pointerRef.current = null
      requestDraw()
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      initialFitPendingRef.current = false
      const rect = canvas.getBoundingClientRect()
      const before = toWorld(event.clientX - rect.left, event.clientY - rect.top)
      const current = transformRef.current
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current.zoom * (event.deltaY < 0 ? 1.1 : 0.9)))
      current.zoom = nextZoom
      const after = toWorld(event.clientX - rect.left, event.clientY - rect.top)
      current.panX += (after.x - before.x) * nextZoom
      current.panY += (after.y - before.y) * nextZoom
      requestDraw()
    }

    requestDrawRef.current = requestDraw
    fitViewRef.current = fitView
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()
    canvas.addEventListener("pointerdown", onPointerDown)
    canvas.addEventListener("pointermove", onPointerMove)
    canvas.addEventListener("pointerup", onPointerUp)
    canvas.addEventListener("pointercancel", onPointerUp)
    canvas.addEventListener("pointerleave", onPointerLeave)
    canvas.addEventListener("wheel", onWheel, { passive: false })

    return () => {
      observer.disconnect()
      if (drawFrameRef.current !== null) cancelAnimationFrame(drawFrameRef.current)
      drawFrameRef.current = null
      requestDrawRef.current = () => undefined
      fitViewRef.current = () => undefined
      canvas.removeEventListener("pointerdown", onPointerDown)
      canvas.removeEventListener("pointermove", onPointerMove)
      canvas.removeEventListener("pointerup", onPointerUp)
      canvas.removeEventListener("pointercancel", onPointerUp)
      canvas.removeEventListener("pointerleave", onPointerLeave)
      canvas.removeEventListener("wheel", onWheel)
    }
  }, [])

  useEffect(() => {
    const layout = deterministicLayout(map, seedId)
    nodesRef.current = layout.nodes
    edgesRef.current = layout.edges
    simulationHeatRef.current = layout.nodes.length > 1 ? 1 : 0
    initialFitPendingRef.current = layout.nodes.length > 1
    pathCacheRef.current = { id: null, map: null, nodeIds: new Set(), edgeIds: new Set() }
    fitViewRef.current()
    requestDrawRef.current()
  // Rebuild positions only when node identity or the chosen seed changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeSignature, layoutVersion, seedId])

  useEffect(() => {
    const currentById = new Map(nodesRef.current.map((node) => [node.id, node]))
    for (const incoming of map.nodes) {
      const current = currentById.get(incoming.id)
      if (!current) continue
      current.label = incoming.label
      current.radius = incoming.radius
      current.authorYearLabel = incoming.authorYearLabel
      current.year = incoming.year
      current.citedBy = incoming.citedBy
      current.degree = incoming.degree
      current.isOwned = incoming.isOwned
      current.raw = incoming.raw
    }
    const pairedEdges = new Map<string, typeof map.edges>()
    for (const edge of map.edges) {
      const key = [edge.source, edge.target].sort().join("::")
      pairedEdges.set(key, [...(pairedEdges.get(key) ?? []), edge])
    }
    const edgeCurve = new Map<string, number>()
    for (const group of pairedEdges.values()) {
      group.forEach((edge, index) => {
        const direction = edge.source.localeCompare(edge.target) <= 0 ? 1 : -1
        edgeCurve.set(edge.id, group.length > 1 ? (index - (group.length - 1) / 2) * 28 : 12 * direction)
      })
    }
    edgesRef.current = map.edges.flatMap((edge) => {
      const source = currentById.get(edge.source)
      const target = currentById.get(edge.target)
      return source && target ? [{ id: edge.id, source, target, evidence: edge.evidence, curve: edgeCurve.get(edge.id) ?? 0 }] : []
    })
    pathCacheRef.current = { id: null, map: null, nodeIds: new Set(), edgeIds: new Set() }
    simulationHeatRef.current = Math.max(simulationHeatRef.current, edgesRef.current.length ? 0.28 : 0)
    requestDrawRef.current()
  }, [map])

  return (
    <div ref={containerRef} style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden", background: "#FFFFFF" }}>
      {!loading && !hasNodes && (
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", zIndex: 10, color: "#6B7280", background: "#FFFFFF" }}>
          <div style={{ textAlign: "center", maxWidth: 440 }}>
            <h3 style={{ margin: "0 0 8px", color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 22 }}>
              No uploaded papers in this map
            </h3>
            <p style={{ margin: 0, lineHeight: 1.5, fontSize: 14 }}>
              Add papers or refresh the graph to map verified citations between papers in this project.
            </p>
          </div>
        </div>
      )}
      {loading && (
        <div style={{ position: "absolute", top: 12, left: 12, zIndex: 12, background: "#FFFFFF", border: "1px solid #E8E0D5", borderRadius: 7, padding: "6px 10px", color: "#6B7280", fontSize: 13 }}>
          Syncing verified citations...
        </div>
      )}
      {hasNodes && !hasEdges && (
        <div style={{ position: "absolute", top: 12, left: 12, zIndex: 11, background: "#FFFFFF", border: "1px solid #E8E0D5", borderRadius: 7, padding: "6px 10px", color: "#6B7280", fontSize: 13 }}>
          No verified paper-to-paper citations found yet.
        </div>
      )}
      <canvas ref={canvasRef} aria-label="Verified paper citation network" style={{ display: "block", width: "100%", height: "100%", cursor: hoverLocalId ? "pointer" : "grab" }} />
      {hasNodes && (
        <div style={{ position: "absolute", top: 12, right: 12, zIndex: 12, display: "flex", gap: 6 }}>
          <button type="button" onClick={() => { initialFitPendingRef.current = false; fitViewRef.current() }} title="Fit graph" style={{ border: "1px solid #D7D0C5", borderRadius: 5, background: "#FFFFFF", color: "#1A3557", padding: "4px 8px", fontSize: 12, cursor: "pointer" }}>
            Fit
          </button>
          <button type="button" onClick={() => setLayoutVersion((version) => version + 1)} title="Reset graph layout" style={{ border: "1px solid #D7D0C5", borderRadius: 5, background: "#FFFFFF", color: "#1A3557", padding: "4px 8px", fontSize: 12, cursor: "pointer" }}>
            Reset
          </button>
        </div>
      )}
      {years.length > 0 && (
        <div style={{ position: "absolute", right: 16, bottom: 16, zIndex: 11, background: "#FFFFFF", border: "1px solid #E8E0D5", borderRadius: 7, padding: "7px 9px", fontSize: 11, color: "#64748B", fontFamily: "system-ui, sans-serif" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: yearColor(minYear, minYear, maxYear), display: "inline-block" }} />
            <span>{minYear}</span>
            <span style={{ color: "#9CA3AF" }}>to</span>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: yearColor(maxYear, minYear, maxYear), display: "inline-block" }} />
            <span>{maxYear}</span>
          </div>
        </div>
      )}
    </div>
  )
}
