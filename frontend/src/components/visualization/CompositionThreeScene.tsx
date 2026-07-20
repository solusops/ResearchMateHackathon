import { useEffect, useRef, useState } from "react"
import type { CompositionGeometrySpec, RuntimeScalar } from "../../types"
import { evaluateExpressionProgram } from "./compositionRuntime"

interface Props {
  geometry: CompositionGeometrySpec
  values: Record<string, RuntimeScalar>
  derived: Record<string, number>
  revision: number
  onSelect: (value: string) => void
}

export function CompositionThreeScene({ geometry, values, derived, revision, onSelect }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const workerRef = useRef<Worker | null>(null)
  const [diagnostic, setDiagnostic] = useState(geometry.kind === "implicit_surface" ? "Preparing numerical surface…" : "Drag to orbit · scroll to zoom")

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let frame = 0
    let resizeObserver: ResizeObserver | null = null
    const cleanup: Array<() => void> = []

    void (async () => {
      const THREE = await import("three")
      const { OrbitControls } = await import("three/addons/controls/OrbitControls.js")
      if (disposed) return
      const scene = new THREE.Scene()
      scene.background = new THREE.Color("#fbf8f3")
      const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 1000)
      camera.position.set(4.8, 3.2, 5.2)
      const renderer = new THREE.WebGLRenderer({ antialias:true, alpha:false })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.outputColorSpace = THREE.SRGBColorSpace
      host.replaceChildren(renderer.domElement)
      const controls = new OrbitControls(camera, renderer.domElement)
      controls.enableDamping = true
      controls.dampingFactor = 0.07
      controls.minDistance = 1.5
      controls.maxDistance = 30
      scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 2.2))
      const key = new THREE.DirectionalLight(0xffffff, 3.0); key.position.set(4,6,5); scene.add(key)
      const rim = new THREE.DirectionalLight(0x8fc4ff, 1.6); rim.position.set(-5,2,-4); scene.add(rim)
      const root = new THREE.Group(); scene.add(root)
      const helpers = new THREE.Group(); scene.add(helpers)
      const material = new THREE.MeshPhysicalMaterial({ color: geometry.presentation.color, roughness:0.28, metalness:0.04, clearcoat:0.32, side:THREE.DoubleSide })
      const selectedMaterial = new THREE.MeshBasicMaterial({ color:0xc56b2d })
      let mesh: InstanceType<typeof THREE.Mesh> | null = null

      const redrawHelpers = () => {
        helpers.clear()
        if (Boolean(values[geometry.presentation.show_axes_parameter_id] ?? true)) helpers.add(new THREE.AxesHelper(3.4))
        if (geometry.presentation.show_grid) {
          const grid = new THREE.GridHelper(7, 14, 0xb9c5d2, 0xdde3e9); grid.position.y=-2.2; helpers.add(grid)
        }
        if (geometry.presentation.show_bounding_box && geometry.kind === "implicit_surface") {
          const size = new THREE.Vector3(geometry.bounds.x[1]-geometry.bounds.x[0],geometry.bounds.y[1]-geometry.bounds.y[0],geometry.bounds.z[1]-geometry.bounds.z[0])
          const box = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3((geometry.bounds.x[0]+geometry.bounds.x[1])/2,(geometry.bounds.y[0]+geometry.bounds.y[1])/2,(geometry.bounds.z[0]+geometry.bounds.z[1])/2),size)
          helpers.add(new THREE.Box3Helper(box,0x8093a7))
        }
      }
      redrawHelpers()
      material.opacity = Number(values[geometry.presentation.opacity_parameter_id] ?? .88)
      material.transparent = material.opacity < 1
      material.wireframe = Boolean(values[geometry.presentation.wireframe_parameter_id])

      const addRegistered = async () => {
        if (geometry.kind !== "registered") return
        const binding = (name:string, fallback=1) => Number(values[geometry.parameter_bindings[name]] ?? fallback)
        let buffer: any
        if (geometry.operator === "torus") buffer = new THREE.TorusGeometry(binding("scale",1.5),binding("scale",1.5)*.34,48,128)
        else if (geometry.operator === "mobius_strip") {
          const { ParametricGeometry } = await import("three/addons/geometries/ParametricGeometry.js")
          const scale=binding("scale",1.5)
          buffer = new ParametricGeometry((u,v,target) => {
            const U=u*Math.PI*2, V=(v-.5)*.75
            target.set((1+V*Math.cos(U/2))*Math.cos(U)*scale,(1+V*Math.cos(U/2))*Math.sin(U)*scale,V*Math.sin(U/2)*scale)
          },128,24)
        } else {
          buffer = new THREE.SphereGeometry(1,96,64)
          if (geometry.operator === "prolate_spheroid") buffer.scale(binding("equatorialSemiAxis"),binding("equatorialSemiAxis"),binding("majorSemiAxis"))
          else if (geometry.operator === "ellipsoid") buffer.scale(binding("xSemiAxis"),binding("ySemiAxis"),binding("zSemiAxis"))
          else buffer.scale(binding("scale",1.5),binding("scale",1.5),binding("scale",1.5))
        }
        mesh = new THREE.Mesh(buffer,material); mesh.userData.label=geometry.operator.replaceAll("_"," "); root.add(mesh)
        if (geometry.operator === "prolate_spheroid") {
          const c=derived.c || 0
          for (const z of [-c,c]) {
            const focus=new THREE.Mesh(new THREE.SphereGeometry(.075,24,16),selectedMaterial); focus.position.z=z; focus.userData.label=`focus z=${z.toFixed(3)}`; root.add(focus)
          }
        }
        const bounds=new THREE.Box3().setFromObject(root); const sphere=bounds.getBoundingSphere(new THREE.Sphere())
        controls.target.copy(sphere.center); camera.position.set(sphere.radius*2.4,sphere.radius*1.55,sphere.radius*2.7); controls.update()
      }

      const addParametric = async () => {
        if (geometry.kind !== "parametric_surface") return
        const { ParametricGeometry } = await import("three/addons/geometries/ParametricGeometry.js")
        let invalid = 0
        const buffer = new ParametricGeometry((u,v,target) => {
          const U=geometry.u_domain[0]+u*(geometry.u_domain[1]-geometry.u_domain[0])
          const V=geometry.v_domain[0]+v*(geometry.v_domain[1]-geometry.v_domain[0])
          try {
            const environment={...values,...derived,u:U,v:V,x:0,y:0,z:0}
            target.set(evaluateExpressionProgram(geometry.x_program,environment),evaluateExpressionProgram(geometry.y_program,environment),evaluateExpressionProgram(geometry.z_program,environment))
          } catch { invalid++;target.set(0,0,0) }
        },geometry.u_segments,geometry.v_segments)
        if(invalid)setDiagnostic(`${invalid} non-finite parametric samples were collapsed; adjust the domain or expression.`)
        else setDiagnostic(`${geometry.u_segments} × ${geometry.v_segments} sampled parametric mesh · topology not inferred`)
        mesh=new THREE.Mesh(buffer,material);mesh.userData.label="parametric surface";root.add(mesh)
        const sphere=new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());controls.target.copy(sphere.center);camera.position.set(sphere.radius*2.2,sphere.radius*1.5,sphere.radius*2.5);controls.update()
      }

      const applyImplicit = (positions:Float32Array,normals:Float32Array,indices:Uint32Array) => {
        root.clear()
        const buffer=new THREE.BufferGeometry()
        buffer.setAttribute("position",new THREE.BufferAttribute(positions,3)); buffer.setAttribute("normal",new THREE.BufferAttribute(normals,3));buffer.setIndex(new THREE.BufferAttribute(indices,1)); buffer.computeBoundingSphere()
        mesh=new THREE.Mesh(buffer,material); mesh.userData.label="implicit level set"; root.add(mesh)
        if (buffer.boundingSphere) { controls.target.copy(buffer.boundingSphere.center); const r=buffer.boundingSphere.radius||2; camera.position.set(r*2.2,r*1.5,r*2.5); controls.update() }
      }

      if (geometry.kind === "registered") await addRegistered()
      if (geometry.kind === "parametric_surface") await addParametric()
      if (geometry.kind === "implicit_surface") {
        workerRef.current?.terminate()
        const worker=new Worker(new URL("./implicitSurface.worker.ts",import.meta.url),{type:"module"}); workerRef.current=worker
        const parameterHash=JSON.stringify(values)
        worker.onmessage=(event) => {
          const result=event.data
          if (result.runtimeRevision!==revision || result.parameterHash!==parameterHash) return
          if (result.error) { setDiagnostic(result.error); return }
          applyImplicit(result.positions,result.normals,result.indices)
          setDiagnostic(`${result.quality === "preview" ? "Preview" : "Refined"} ${result.diagnostics.resolution}³ · ${Number(result.diagnostics.triangleCount).toLocaleString()} triangles · ${result.diagnostics.boundaryStatus}`)
        }
        const send=(quality:"preview"|"refined"|"high",resolution:number) => worker.postMessage({jobId:crypto.randomUUID(),runtimeRevision:revision,parameterHash,quality,expression:geometry.expression,isoValue:Number(values[geometry.iso_value_parameter_id]??0),bounds:geometry.bounds,resolution})
        send("preview",geometry.resolution.preview)
        const timer=window.setTimeout(()=>send("refined",geometry.resolution.refined),320)
        const highTimer=Boolean(values.high_quality)?window.setTimeout(()=>send("high",geometry.resolution.high_quality),850):0
        cleanup.push(()=>{window.clearTimeout(timer);if(highTimer)window.clearTimeout(highTimer);worker.terminate();if(workerRef.current===worker)workerRef.current=null})
      }

      const raycaster=new THREE.Raycaster(), pointer=new THREE.Vector2()
      const click=(event:PointerEvent) => {
        const rect=renderer.domElement.getBoundingClientRect(); pointer.x=((event.clientX-rect.left)/rect.width)*2-1;pointer.y=-((event.clientY-rect.top)/rect.height)*2+1
        raycaster.setFromCamera(pointer,camera); const hit=raycaster.intersectObjects(root.children,true)[0]; if(hit)onSelect(String(hit.object.userData.label||"surface"))
      }
      renderer.domElement.addEventListener("pointerdown",click);cleanup.push(()=>renderer.domElement.removeEventListener("pointerdown",click))
      const resize=()=>{const w=Math.max(host.clientWidth,320),h=Math.max(host.clientHeight,360);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}
      resizeObserver=new ResizeObserver(resize);resizeObserver.observe(host);resize()
      const animate=()=>{if(Boolean(values.spin))root.rotation.y+=.006;controls.update();renderer.render(scene,camera);frame=requestAnimationFrame(animate)};animate()
      cleanup.push(()=>{cancelAnimationFrame(frame);resizeObserver?.disconnect();controls.dispose();scene.traverse((object)=>{if(object instanceof THREE.Mesh){object.geometry.dispose();const m=object.material;if(Array.isArray(m))m.forEach(x=>x.dispose());else m.dispose()}});renderer.dispose();renderer.domElement.remove()})
    })()
    return ()=>{disposed=true;cleanup.forEach((fn)=>fn())}
  }, [derived, geometry, onSelect, revision, values])

  return <div className="composition-three-scene"><div ref={hostRef} className="composition-three-scene__canvas"/><div className="composition-three-scene__diagnostic">{diagnostic}</div></div>
}
