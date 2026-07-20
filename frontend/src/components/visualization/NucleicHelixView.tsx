import { useEffect, useRef } from "react"
import type { CompiledNucleicForm } from "../../types"

interface Props {
  form: CompiledNucleicForm
  onSelectBase: (base: string) => void
  onError?: (message: string) => void
  showCallouts?: boolean
}

const BASE_COLORS: Record<string, number> = {
  A: 0x59b88a,
  T: 0xe56f9a,
  U: 0xe56f9a,
  G: 0xc566e5,
  C: 0x7482ea,
}

export function NucleicHelixView({ form, onSelectBase, onError, showCallouts = true }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const selectRef = useRef(onSelectBase)
  selectRef.current = onSelectBase
  const isDoubleStranded = form.points.some((point) => point.strand_b.length > 0)

  useEffect(() => {
    let disposed = false
    let cleanup = () => {}
    const start = async () => {
      const THREE = await import("three")
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js")
      if (disposed || !hostRef.current) return
      const host = hostRef.current
      const scene = new THREE.Scene()
      scene.background = new THREE.Color(0xf8f4ed)
      const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 1000)
      camera.position.set(43, 24, 42)
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.outputColorSpace = THREE.SRGBColorSpace
      host.appendChild(renderer.domElement)
      const controls = new OrbitControls(camera, renderer.domElement)
      controls.enableDamping = true
      controls.autoRotate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      controls.autoRotateSpeed = form.form === "z_dna" ? -0.65 : 0.65
      controls.target.set(0, 0, 0)

      scene.add(new THREE.HemisphereLight(0xffffff, 0x8090a0, 2.5))
      const key = new THREE.DirectionalLight(0xffffff, 3.4)
      key.position.set(20, 25, 35)
      scene.add(key)
      const group = new THREE.Group()
      group.rotation.x = Math.PI / 2.25
      scene.add(group)
      const clickable: import("three").Object3D[] = []

      const cylinder = (a: number[], b: number[], radius: number, color: number, opacity = 1) => {
        const startPoint = new THREE.Vector3(a[0], a[1], a[2])
        const endPoint = new THREE.Vector3(b[0], b[1], b[2])
        const direction = endPoint.clone().sub(startPoint)
        const geometry = new THREE.CylinderGeometry(radius, radius, direction.length(), 12)
        const material = new THREE.MeshStandardMaterial({ color, roughness: 0.46, metalness: 0.04, transparent: opacity < 1, opacity })
        const mesh = new THREE.Mesh(geometry, material)
        mesh.position.copy(startPoint).add(endPoint).multiplyScalar(0.5)
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize())
        group.add(mesh)
      }

      const addStrand = (key: "strand_a" | "strand_b", color: number) => {
        const points = form.points.filter((point) => point[key].length).map((point) => new THREE.Vector3(...point[key] as [number, number, number]))
        if (points.length > 1) {
          const curve = new THREE.CatmullRomCurve3(points)
          group.add(new THREE.Mesh(
            new THREE.TubeGeometry(curve, Math.max(48, points.length * 8), 0.82, 12, false),
            new THREE.MeshStandardMaterial({ color, roughness: 0.38 }),
          ))
        }
      }
      addStrand("strand_a", 0xd7a642)
      addStrand("strand_b", 0x315e8a)

      for (const point of form.points) {
        const pairs: Array<[number[], string]> = [[point.strand_a, point.base]]
        if (point.strand_b.length) pairs.push([point.strand_b, point.complement])
        for (const [position, base] of pairs) {
          const sphere = new THREE.Mesh(
            new THREE.SphereGeometry(1.34, 20, 14),
            new THREE.MeshStandardMaterial({ color: BASE_COLORS[base] ?? 0x8d9baa, roughness: 0.35 }),
          )
          sphere.position.set(position[0], position[1], position[2])
          sphere.userData.base = base
          group.add(sphere)
          clickable.push(sphere)
        }
        if (point.strand_b.length) {
          const midpoint = point.strand_a.map((value, index) => (value + point.strand_b[index]) / 2)
          cylinder(point.strand_a, midpoint, 0.34, BASE_COLORS[point.base] ?? 0x8d9baa)
          cylinder(midpoint, point.strand_b, 0.34, BASE_COLORS[point.complement] ?? 0x8d9baa)
          const offset = point.index % 3 === 0 ? 0.55 : -0.55
          cylinder([midpoint[0], midpoint[1] - 1.1, midpoint[2] + offset], [midpoint[0], midpoint[1] + 1.1, midpoint[2] + offset], 0.09, 0x8d9baa, 0.72)
        }
      }

      const raycaster = new THREE.Raycaster()
      const pointer = new THREE.Vector2()
      const onPointer = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect()
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
        raycaster.setFromCamera(pointer, camera)
        const hit = raycaster.intersectObjects(clickable, false)[0]
        if (hit?.object.userData.base) selectRef.current(String(hit.object.userData.base))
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
        controls.update()
        renderer.render(scene, camera)
        frame = requestAnimationFrame(render)
      }
      render()
      cleanup = () => {
        cancelAnimationFrame(frame)
        observer.disconnect()
        renderer.domElement.removeEventListener("pointerdown", onPointer)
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
    void start().catch((error: unknown) => onError?.(error instanceof Error ? error.message : "The 3D helix could not be rendered."))
    return () => {
      disposed = true
      cleanup()
    }
  }, [form, onError])

  return (
    <div className="nucleic-helix-stage">
      <div className="nucleic-helix-canvas" ref={hostRef} />
      {showCallouts && <>
        <span className="nucleic-callout is-backbone">backbone</span>
        {isDoubleStranded ? <>
          <span className="nucleic-callout is-pairs">base pairs</span>
          <span className="nucleic-callout is-major">major groove</span>
          <span className="nucleic-callout is-minor">minor groove</span>
        </> : <span className="nucleic-callout is-pairs">single strand</span>}
        <span className="nucleic-callout is-five">5′</span>
        <span className="nucleic-callout is-three">3′</span>
      </>}
    </div>
  )
}
