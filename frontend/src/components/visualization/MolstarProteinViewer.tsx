import { useEffect, useRef, useState } from "react"
import type { NucleicFeature, ProteinFeature, ProteinViewSpec } from "../../types"
import "molstar/build/viewer/molstar.css"

type MolstarViewer = import("molstar/lib/apps/viewer/app").Viewer

interface Props {
  assetUrl: string
  format: "bcif" | "cif"
  view: ProteinViewSpec
  focusedFeature?: ProteinFeature | NucleicFeature | null
  resetNonce: number
  onError: (message: string) => void
  onReady?: () => void
}

const PRESETS = {
  cartoon: "polymer-and-ligand",
  surface: "molecular-surface",
  ball_and_stick: "atomic-detail",
} as const

const COLOR_THEMES = {
  chain: "chain-id",
  secondary_structure: "secondary-structure",
  confidence: "uncertainty",
} as const

function featureElements(feature: ProteinFeature | NucleicFeature) {
  const selector = "selector" in feature ? feature.selector : {
    chain_id: feature.chain_id,
    auth_chain_id: "",
    start: feature.start,
    end: feature.end,
    comp_id: feature.comp_id,
    numbering: "label" as const,
  }
  const base = selector.chain_id ? { label_asym_id: selector.chain_id } : selector.auth_chain_id ? { auth_asym_id: selector.auth_chain_id } : {}
  if (selector.start > 0) {
    if (selector.numbering === "author") return { ...base, beg_auth_seq_id: selector.start, end_auth_seq_id: selector.end || selector.start }
    return { ...base, beg_label_seq_id: selector.start, end_label_seq_id: selector.end || selector.start }
  }
  if (selector.comp_id) return { label_comp_id: selector.comp_id }
  return base
}

async function applyRepresentation(viewer: MolstarViewer, view: ProteinViewSpec) {
  const structures = viewer.plugin.managers.structure.hierarchy.current.structures
  const theme = { globalName: COLOR_THEMES[view.color_scheme] }
  for (const structure of structures) {
    await viewer.plugin.builders.structure.representation.applyPreset(structure.cell, "empty")
    await viewer.plugin.builders.structure.representation.applyPreset(structure.cell, PRESETS[view.representation], { theme })
  }
}

export function MolstarProteinViewer({ assetUrl, format, view, focusedFeature, resetNonce, onError, onReady }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<MolstarViewer | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    let localViewer: MolstarViewer | null = null
    let resizeObserver: ResizeObserver | null = null
    const start = async () => {
      try {
        const { Viewer } = await import("molstar/lib/apps/viewer/app")
        if (cancelled || !hostRef.current) return
        localViewer = await Viewer.create(hostRef.current, {
          layoutIsExpanded: false,
          layoutShowControls: false,
          layoutShowRemoteState: false,
          layoutShowSequence: false,
          layoutShowLog: false,
          layoutShowLeftPanel: false,
          viewportShowControls: false,
          viewportShowExpand: false,
          viewportShowSelectionMode: false,
          viewportShowAnimation: false,
          viewportShowSettings: false,
          viewportShowScreenshotControls: false,
          viewportBackgroundColor: "#F8F4ED",
          disabledExtensions: ["mp4-export", "geo-export", "model-export"],
        })
        if (cancelled) {
          localViewer.dispose()
          return
        }
        viewerRef.current = localViewer
        resizeObserver = new ResizeObserver(() => localViewer?.handleResize())
        resizeObserver.observe(hostRef.current)
        await localViewer.loadStructureFromUrl(assetUrl, "mmcif", format === "bcif", { label: "Research Mate molecular structure" })
        await applyRepresentation(localViewer, view)
        setLoaded(true)
        onReady?.()
      } catch (error) {
        onError(error instanceof Error ? error.message : "The molecular structure could not be rendered.")
      }
    }
    void start()
    return () => {
      cancelled = true
      setLoaded(false)
      viewerRef.current = null
      resizeObserver?.disconnect()
      localViewer?.dispose()
    }
  }, [assetUrl, format])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !loaded) return
    void applyRepresentation(viewer, view).catch((error: unknown) => onError(error instanceof Error ? error.message : "The molecular representation could not be changed."))
  }, [loaded, view.representation, view.color_scheme])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !loaded) return
    const animate = view.spin ? { name: "spin" as const, params: { speed: 1 } } : { name: "off" as const, params: {} }
    viewer.plugin.canvas3d?.setProps({ trackball: { animate } })
  }, [loaded, view.spin])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !loaded) return
    const colors = { cream: "#F8F4ED", white: "#FFFFFF", dark: "#101D2A" }
    void import("molstar/lib/mol-util/color").then(({ Color }) => {
      viewer.plugin.canvas3d?.setProps({ renderer: { backgroundColor: Color.fromHexStyle(colors[view.background]) } })
    })
  }, [loaded, view.background])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !loaded) return
    viewer.structureInteractivity({ action: ["select", "highlight"] })
    if (focusedFeature) {
      viewer.structureInteractivity({ elements: featureElements(focusedFeature), action: ["select", "highlight", "focus"] })
    }
  }, [focusedFeature, loaded])

  useEffect(() => {
    if (resetNonce > 0) viewerRef.current?.plugin.managers.camera.reset()
  }, [resetNonce])

  return <div className="protein-molstar" ref={hostRef}>{!loaded && <div className="protein-molstar__loading">Loading molecular coordinates…</div>}</div>
}
