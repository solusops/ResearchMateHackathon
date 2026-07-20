import { useEffect, useMemo, useRef, useState } from "react"
import type { NucleobaseAtom, NucleobaseMolecule } from "../../types"

interface Props {
  molecule: NucleobaseMolecule
  onError?: (message: string) => void
}

const ELEMENTS: Record<string, { color: number; css: string; radius: number; name: string }> = {
  H: { color: 0xf2f2ed, css: "#e7e7df", radius: 0.26, name: "Hydrogen" },
  C: { color: 0x263d55, css: "#263d55", radius: 0.43, name: "Carbon" },
  N: { color: 0x3d73c5, css: "#3d73c5", radius: 0.46, name: "Nitrogen" },
  O: { color: 0xd9544d, css: "#d9544d", radius: 0.46, name: "Oxygen" },
  P: { color: 0xd68b32, css: "#d68b32", radius: 0.52, name: "Phosphorus" },
  S: { color: 0xd3ad35, css: "#d3ad35", radius: 0.52, name: "Sulfur" },
}

export function NucleobaseMoleculeView({ molecule, onError }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const resetRef = useRef<() => void>(() => undefined)
  const spinRef = useRef(true)
  const [spinning, setSpinning] = useState(true)
  const [selectedAtom, setSelectedAtom] = useState<NucleobaseAtom | null>(null)
  const composition = useMemo(() => {
    const counts = new Map<string, number>()
    molecule.atoms.forEach((atom) => counts.set(atom.element, (counts.get(atom.element) || 0) + 1))
    return Array.from(counts.entries())
  }, [molecule.atoms])
  const bondCount = selectedAtom
    ? molecule.bonds.filter((bond) => bond.atom_a === selectedAtom.atom_id || bond.atom_b === selectedAtom.atom_id).length
    : 0

  useEffect(() => {
    let disposed = false
    let cleanup = () => undefined
    const start = async () => {
      const THREE = await import("three")
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js")
      if (disposed || !hostRef.current) return
      const host = hostRef.current
      const scene = new THREE.Scene()
      scene.background = new THREE.Color(0xf8f4ed)
      const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200)
      const renderer = new THREE.WebGLRenderer({ antialias: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = THREE.PCFSoftShadowMap
      host.appendChild(renderer.domElement)

      const group = new THREE.Group()
      scene.add(group)
      const atomById = new Map(molecule.atoms.map((atom) => [atom.atom_id, atom]))
      const positions = molecule.atoms.map((atom) => new THREE.Vector3(atom.x, atom.y, atom.z))
      const box = new THREE.Box3().setFromPoints(positions)
      const center = box.getCenter(new THREE.Vector3())
      const size = box.getSize(new THREE.Vector3())
      const extent = Math.max(size.x, size.y, size.z, 3)
      group.position.copy(center).multiplyScalar(-1)

      const controls = new OrbitControls(camera, renderer.domElement)
      controls.enableDamping = true
      controls.enablePan = false
      controls.autoRotateSpeed = 0.7
      const resetCamera = () => {
        camera.position.set(extent * 0.25, extent * 0.42, extent * 2.15)
        camera.near = Math.max(0.05, extent / 100)
        camera.far = extent * 20
        camera.updateProjectionMatrix()
        controls.target.set(0, 0, 0)
        controls.update()
      }
      resetRef.current = resetCamera
      resetCamera()

      scene.add(new THREE.HemisphereLight(0xffffff, 0x8b9bab, 2.25))
      const key = new THREE.DirectionalLight(0xffffff, 4.2)
      key.position.set(extent, extent * 1.3, extent * 1.8)
      scene.add(key)
      const fill = new THREE.DirectionalLight(0xa8c9e8, 1.4)
      fill.position.set(-extent, -extent * 0.4, extent)
      scene.add(fill)

      const cylinder = (start: import("three").Vector3, end: import("three").Vector3, offset: import("three").Vector3) => {
        const a = start.clone().add(offset)
        const b = end.clone().add(offset)
        const direction = b.clone().sub(a)
        const mesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.105, 0.105, direction.length(), 18),
          new THREE.MeshStandardMaterial({ color: 0xa9b5bf, roughness: 0.42, metalness: 0.04 }),
        )
        mesh.position.copy(a).add(b).multiplyScalar(0.5)
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
        group.add(mesh)
      }

      molecule.bonds.forEach((bond) => {
        const atomA = atomById.get(bond.atom_a)
        const atomB = atomById.get(bond.atom_b)
        if (!atomA || !atomB) return
        const a = new THREE.Vector3(atomA.x, atomA.y, atomA.z)
        const b = new THREE.Vector3(atomB.x, atomB.y, atomB.z)
        const direction = b.clone().sub(a).normalize()
        const reference = Math.abs(direction.z) < 0.85 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)
        const perpendicular = direction.clone().cross(reference).normalize().multiplyScalar(0.13)
        const offsets = bond.order === 1 ? [new THREE.Vector3()] : [-0.65, 0.65].map((amount) => perpendicular.clone().multiplyScalar(amount))
        offsets.forEach((offset) => cylinder(a, b, offset))
      })

      const clickable: import("three").Mesh[] = []
      const labels: Array<{ element: HTMLElement; mesh: import("three").Mesh }> = []
      molecule.atoms.forEach((atom) => {
        const style = ELEMENTS[atom.element] || ELEMENTS.C
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(style.radius, 32, 22),
          new THREE.MeshStandardMaterial({ color: style.color, roughness: 0.3, metalness: 0.02 }),
        )
        mesh.position.set(atom.x, atom.y, atom.z)
        mesh.userData.atom = atom
        mesh.castShadow = true
        group.add(mesh)
        clickable.push(mesh)
        if (atom.element !== "H") {
          const label = document.createElement("span")
          label.className = "molecule-atom-label"
          label.textContent = atom.element
          label.title = `${style.name}; PubChem atom ${atom.atom_id}`
          host.appendChild(label)
          labels.push({ element: label, mesh })
        }
      })

      const raycaster = new THREE.Raycaster()
      const pointer = new THREE.Vector2()
      let selectedMesh: import("three").Mesh | null = null
      const onPointer = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect()
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
        raycaster.setFromCamera(pointer, camera)
        const hit = raycaster.intersectObjects(clickable, false)[0]?.object as import("three").Mesh | undefined
        if (!hit) return
        selectedMesh?.scale.setScalar(1)
        selectedMesh = hit
        selectedMesh.scale.setScalar(1.22)
        setSelectedAtom(hit.userData.atom as NucleobaseAtom)
      }
      renderer.domElement.addEventListener("pointerdown", onPointer)

      const resize = () => {
        const width = Math.max(1, host.clientWidth)
        const height = Math.max(1, host.clientHeight)
        renderer.setSize(width, height, false)
        camera.aspect = width / height
        camera.updateProjectionMatrix()
      }
      const observer = new ResizeObserver(resize)
      observer.observe(host)
      resize()
      let frame = 0
      const render = () => {
        controls.autoRotate = spinRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        controls.update()
        renderer.render(scene, camera)
        const rect = renderer.domElement.getBoundingClientRect()
        labels.forEach(({ element, mesh }) => {
          const projected = mesh.getWorldPosition(new THREE.Vector3()).project(camera)
          const visible = projected.z > -1 && projected.z < 1
          element.style.display = visible ? "block" : "none"
          element.style.left = `${(projected.x * 0.5 + 0.5) * rect.width}px`
          element.style.top = `${(-projected.y * 0.5 + 0.5) * rect.height}px`
        })
        frame = requestAnimationFrame(render)
      }
      render()
      cleanup = () => {
        cancelAnimationFrame(frame)
        observer.disconnect()
        renderer.domElement.removeEventListener("pointerdown", onPointer)
        labels.forEach(({ element }) => element.remove())
        controls.dispose()
        scene.traverse((object) => {
          const mesh = object as import("three").Mesh
          mesh.geometry?.dispose?.()
          const material = mesh.material
          if (Array.isArray(material)) material.forEach((item) => item.dispose())
          else material?.dispose?.()
        })
        renderer.dispose()
        renderer.domElement.remove()
      }
    }
    void start().catch((error: unknown) => onError?.(error instanceof Error ? error.message : "The molecule could not be rendered."))
    return () => {
      disposed = true
      cleanup()
    }
  }, [molecule, onError])

  return (
    <div className="nucleobase-molecule">
      <div className="nucleobase-molecule__canvas" ref={hostRef} />
      <div className="nucleobase-molecule__identity">
        <strong>{molecule.name}</strong>
        <span>{molecule.molecular_formula}</span>
        <span>PubChem CID {molecule.pubchem_cid}</span>
      </div>
      <div className="nucleobase-molecule__controls">
        <button aria-pressed={spinning} onClick={() => { spinRef.current = !spinning; setSpinning(!spinning) }} type="button">Spin</button>
        <button onClick={() => resetRef.current()} type="button">Reset view</button>
      </div>
      <div className="nucleobase-molecule__legend" aria-label="Element legend">
        {composition.map(([element, count]) => <span key={element}><i style={{ background: ELEMENTS[element]?.css }} />{ELEMENTS[element]?.name || element} <b>{count}</b></span>)}
      </div>
      <div className={`nucleobase-molecule__inspector${selectedAtom ? " is-active" : ""}`} aria-live="polite">
        {selectedAtom
          ? <><strong>{ELEMENTS[selectedAtom.element]?.name} ({selectedAtom.element})</strong><span>PubChem atom {selectedAtom.atom_id} · {bondCount} connected bond{bondCount === 1 ? "" : "s"}</span></>
          : <span>Select an atom to identify it</span>}
      </div>
    </div>
  )
}
