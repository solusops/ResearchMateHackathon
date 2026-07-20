import { MeshBasicMaterial } from "three"
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js"
import type { ExpressionProgram } from "../../types"

interface RequestMessage {
  jobId: string
  runtimeRevision: number
  parameterHash: string
  quality: "preview" | "refined" | "high"
  expression: ExpressionProgram
  isoValue: number
  bounds: { x:[number,number]; y:[number,number]; z:[number,number] }
  resolution: number
}

function evaluate(program: ExpressionProgram, variables: Record<string, number>) {
  const values = new Map<string, number>()
  for (const instruction of program.instructions) {
    const args = instruction.args.map((id) => values.get(id) as number)
    let value = 0
    switch (instruction.op) {
      case "constant": value = Number(instruction.value); break
      case "variable": value = instruction.name === "pi" ? Math.PI : variables[instruction.name]; break
      case "negate": value = -args[0]; break
      case "add": value = args[0] + args[1]; break
      case "subtract": value = args[0] - args[1]; break
      case "multiply": value = args[0] * args[1]; break
      case "divide": value = args[0] / args[1]; break
      case "power": value = args[0] ** args[1]; break
      case "sin": value = Math.sin(args[0]); break
      case "cos": value = Math.cos(args[0]); break
      case "tan": value = Math.tan(args[0]); break
      case "sqrt": value = Math.sqrt(args[0]); break
      case "abs": value = Math.abs(args[0]); break
      case "exp": value = Math.exp(args[0]); break
      case "log": value = Math.log(args[0]); break
      case "min": value = Math.min(...args); break
      case "max": value = Math.max(...args); break
    }
    values.set(instruction.instruction_id, value)
  }
  return values.get(program.result_id) as number
}

self.onmessage = (event: MessageEvent<RequestMessage>) => {
  const request = event.data
  try {
    const resolution = Math.max(8, Math.min(128, Math.floor(request.resolution)))
    const samples = resolution ** 3
    if (samples > 2_100_000) throw new Error("The scalar field exceeds the 2.1-million-sample budget")
    const marching = new MarchingCubes(resolution, new MeshBasicMaterial(), false, false, 750_000)
    marching.isolation = request.isoValue
    let minValue = Infinity
    let maxValue = -Infinity
    let invalidSampleCount = 0
    const [xmin,xmax] = request.bounds.x, [ymin,ymax] = request.bounds.y, [zmin,zmax] = request.bounds.z
    for (let z=0; z<resolution; z++) for (let y=0; y<resolution; y++) for (let x=0; x<resolution; x++) {
      const px = xmin + (x/(resolution-1))*(xmax-xmin)
      const py = ymin + (y/(resolution-1))*(ymax-ymin)
      const pz = zmin + (z/(resolution-1))*(zmax-zmin)
      let value = evaluate(request.expression, { x:px, y:py, z:pz, u:0, v:0, a:0, b:0, c:0, e:0, iso_value:request.isoValue })
      if (!Number.isFinite(value)) { invalidSampleCount++; value = Number.MAX_VALUE }
      minValue = Math.min(minValue, value)
      maxValue = Math.max(maxValue, value)
      marching.setCell(x,y,z,value)
    }
    if (!(minValue <= request.isoValue && request.isoValue <= maxValue)) {
      self.postMessage({ ...request, error:"No surface intersects the selected domain. Change the bounds or iso-value.", diagnostics:{samples,minValue,maxValue,invalidSampleCount} })
      return
    }
    marching.update()
    const rawPositions = marching.geometry.getAttribute("position")
    const rawNormals = marching.geometry.getAttribute("normal")
    const count = rawPositions.count
    if (count / 3 > 750_000) throw new Error("The compiled mesh exceeds the triangle budget")
    const uniquePositions:number[]=[]
    const uniqueNormals:number[]=[]
    const indexValues:number[]=[]
    const vertexMap=new Map<string,number>()
    let degenerateTriangleCount = 0
    for (let i=0; i<count; i++) {
      const px=xmin + ((rawPositions.getX(i)+1)/2)*(xmax-xmin)
      const py=ymin + ((rawPositions.getY(i)+1)/2)*(ymax-ymin)
      const pz=zmin + ((rawPositions.getZ(i)+1)/2)*(zmax-zmin)
      const nx=rawNormals.getX(i), ny=rawNormals.getY(i), nz=rawNormals.getZ(i)
      const length=Math.hypot(nx,ny,nz) || 1
      const key=`${Math.round(px*1e6)},${Math.round(py*1e6)},${Math.round(pz*1e6)}`
      let index=vertexMap.get(key)
      if(index===undefined){index=uniquePositions.length/3;vertexMap.set(key,index);uniquePositions.push(px,py,pz);uniqueNormals.push(nx/length,ny/length,nz/length)}
      indexValues.push(index)
    }
    const positions=new Float32Array(uniquePositions),normals=new Float32Array(uniqueNormals),indices=new Uint32Array(indexValues)
    for (let i=0; i<count; i+=3) {
      const ai=indices[i],bi=indices[i+1],ci=indices[i+2]
      if(ai===bi||bi===ci||ai===ci){degenerateTriangleCount++;continue}
      const ax=positions[ai*3], ay=positions[ai*3+1], az=positions[ai*3+2]
      const bx=positions[bi*3], by=positions[bi*3+1], bz=positions[bi*3+2]
      const cx=positions[ci*3], cy=positions[ci*3+1], cz=positions[ci*3+2]
      const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az
      if (Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx) < 1e-10) degenerateTriangleCount++
    }
    const edges=new Map<string,number>()
    const parent=new Uint32Array(positions.length/3);for(let i=0;i<parent.length;i++)parent[i]=i
    const find=(value:number):number=>{let root=value;while(parent[root]!==root)root=parent[root];while(parent[value]!==value){const next=parent[value];parent[value]=root;value=next}return root}
    const union=(a:number,b:number)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent[rb]=ra}
    const used=new Set<number>()
    for(let i=0;i<indices.length;i+=3){const tri=[indices[i],indices[i+1],indices[i+2]];tri.forEach(item=>used.add(item));union(tri[0],tri[1]);union(tri[1],tri[2]);for(const [a,b] of [[tri[0],tri[1]],[tri[1],tri[2]],[tri[2],tri[0]]]){const key=a<b?`${a}:${b}`:`${b}:${a}`;edges.set(key,(edges.get(key)||0)+1)}}
    const connectedComponents=new Set(Array.from(used,find)).size
    let boundaryEdgeCount=0,nonManifoldEdgeCount=0,clippingBoundaryEdges=0
    const epsilon=Math.max(xmax-xmin,ymax-ymin,zmax-zmin)/resolution*1.25
    for(const [key,uses] of edges){if(uses===1){boundaryEdgeCount++;const [a,b]=key.split(":").map(Number);const near=(i:number)=>Math.abs(positions[i*3]-xmin)<epsilon||Math.abs(positions[i*3]-xmax)<epsilon||Math.abs(positions[i*3+1]-ymin)<epsilon||Math.abs(positions[i*3+1]-ymax)<epsilon||Math.abs(positions[i*3+2]-zmin)<epsilon||Math.abs(positions[i*3+2]-zmax)<epsilon;if(near(a)&&near(b))clippingBoundaryEdges++}else if(uses>2)nonManifoldEdgeCount++}
    self.postMessage({
      jobId:request.jobId,runtimeRevision:request.runtimeRevision,parameterHash:request.parameterHash,quality:request.quality,
      positions,normals,indices,
      diagnostics:{samples,vertexCount:positions.length/3,triangleCount:indices.length/3,connectedComponents,invalidSampleCount,degenerateTriangleCount,boundaryEdgeCount,nonManifoldEdgeCount,clippingBoundaryEdges,internalBoundaryEdges:boundaryEdgeCount-clippingBoundaryEdges,minValue,maxValue,resolution,bounds:request.bounds,boundaryStatus:clippingBoundaryEdges>0?"intersects-domain":"mesh-derived"},
    }, { transfer:[positions.buffer,normals.buffer,indices.buffer] })
  } catch (error) {
    self.postMessage({ ...request, error:error instanceof Error ? error.message : "Implicit compilation failed" })
  }
}
