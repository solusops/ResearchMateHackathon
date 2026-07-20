import type { CSSProperties } from "react"
import type { NucleobaseMolecule } from "../../types"

interface Props {
  base: string
  molecule: "dna" | "rna"
  moleculeData?: NucleobaseMolecule | null
  onBaseChange: (base: string) => void
}

const BASES = {
  A: { name: "adenine", color: "#59B88A", substituents: ["NH₂", "N"] },
  C: { name: "cytosine", color: "#7482EA", substituents: ["NH₂", "O"] },
  G: { name: "guanine", color: "#C566E5", substituents: ["O", "NH₂"] },
  T: { name: "thymine", color: "#E56F9A", substituents: ["O", "CH₃"] },
  U: { name: "uracil", color: "#E56F9A", substituents: ["O", "O"] },
} as const

function NucleobaseBondDiagram({ molecule }: { molecule: NucleobaseMolecule }) {
  const atomById = new Map(molecule.atoms.map((atom) => [atom.atom_id, atom]))
  const heavy = molecule.atoms.filter((atom) => atom.element !== "H")
  const xs = heavy.map((atom) => atom.x)
  const ys = heavy.map((atom) => atom.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const scale = Math.min(470 / Math.max(maxX - minX, 1), 300 / Math.max(maxY - minY, 1))
  const project = (atom: { x: number; y: number }) => ({
    x: 360 + (atom.x - (minX + maxX) / 2) * scale,
    y: 215 - (atom.y - (minY + maxY) / 2) * scale,
  })
  return (
    <div className="nucleobase-chemistry">
      <svg aria-label={`${molecule.name} verified molecular bond graph`} viewBox="0 0 720 430" role="img">
        <g fill="none" stroke="#6d8190" strokeLinecap="round" strokeWidth="4">
          {molecule.bonds.map((bond, index) => {
            const atomA = atomById.get(bond.atom_a)
            const atomB = atomById.get(bond.atom_b)
            if (!atomA || !atomB) return null
            const a = project(atomA)
            const b = project(atomB)
            const dx = b.x - a.x
            const dy = b.y - a.y
            const length = Math.hypot(dx, dy) || 1
            const ox = (-dy / length) * 5
            const oy = (dx / length) * 5
            const lines = bond.order === 1 ? [0] : [-1, 1]
            return lines.map((side) => <line key={`${index}-${side}`} x1={a.x + ox * side} x2={b.x + ox * side} y1={a.y + oy * side} y2={b.y + oy * side} />)
          })}
        </g>
        <g fontFamily="ui-monospace, SFMono-Regular, Consolas, monospace" fontWeight="750" textAnchor="middle">
          {molecule.atoms.map((atom) => {
            const point = project(atom)
            const isHydrogen = atom.element === "H"
            const fill = { H: "#7a8791", C: "#263d55", N: "#3d73c5", O: "#d9544d", P: "#d68b32", S: "#d3ad35" }[atom.element]
            return <g key={atom.atom_id} transform={`translate(${point.x} ${point.y})`}>
              {!isHydrogen && <circle fill="#fffdf9" r="20" stroke={fill} strokeWidth="2" />}
              <text dy=".36em" fill={fill} fontSize={isHydrogen ? 15 : 19}>{atom.element}</text>
              {!isHydrogen && <text dx="15" dy="-12" fill="#718391" fontSize="9">{atom.atom_id}</text>}
            </g>
          })}
        </g>
      </svg>
      <div className="nucleobase-chemistry__note">
        <strong>{molecule.name}</strong>
        <span>{molecule.molecular_formula}</span>
        <span>Lines show the PubChem bond graph; paired lines are double bonds.</span>
      </div>
    </div>
  )
}

export function NucleotideChemistry({ base, molecule, moleculeData, onBaseChange }: Props) {
  if (moleculeData) return <NucleobaseBondDiagram molecule={moleculeData} />
  const normalized = base in BASES ? base as keyof typeof BASES : "A"
  const data = BASES[normalized]
  const purine = normalized === "A" || normalized === "G"
  const allowed = molecule === "rna" ? ["A", "C", "G", "U"] : ["A", "C", "G", "T"]
  return (
    <div className="nucleotide-chemistry">
      <svg aria-label={`${data.name} nucleotide schematic`} className="nucleotide-chemistry__svg" viewBox="0 0 720 430" role="img">
        <defs>
          <marker id="chem-arrow" markerHeight="7" markerWidth="7" orient="auto" refX="5" refY="3.5"><path d="M0,0 L0,7 L7,3.5 z" fill="#1A3557" /></marker>
        </defs>
        <g className="chem-bonds" fill="none" stroke="#1A3557" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4">
          <path d="M90 215 L145 158 L220 175 L232 252 L165 286 Z" />
          <path d="M232 210 L312 210" />
          <path d="M312 210 L350 151 L422 151 L460 210 L422 269 L350 269 Z" fill={`${data.color}22`} />
          {purine && <path d="M422 151 L487 169 L500 235 L422 269" fill={`${data.color}18`} />}
          <path d="M90 215 L42 215 L24 177" />
          <path d="M24 177 L24 112" />
          <path d="M24 112 L72 86" />
          <path d="M24 112 L-2 74" />
        </g>
        <g className="chem-atoms" fill="#1A3557" fontFamily="ui-monospace, SFMono-Regular, Consolas, monospace" fontSize="20" fontWeight="650">
          <text x="150" y="154">O</text>
          <text x="118" y="296">{molecule === "rna" ? "2′–OH" : "2′–H"}</text>
          <text x="208" y="276">3′–OH</text>
          <text x="230" y="203">1′</text>
          <text x="9" y="119">P</text>
          <text x="-2" y="69">O⁻</text>
          <text x="66" y="84">O</text>
          <text x="14" y="238">5′</text>
          <text x="342" y="143">N</text>
          <text x="414" y="143">N</text>
          <text x="448" y="218">{data.substituents[0]}</text>
          <text x={purine ? 488 : 410} y={purine ? 166 : 292}>{data.substituents[1]}</text>
        </g>
        <g fill="#1A3557" fontFamily="system-ui, sans-serif" fontSize="14">
          <text x="72" y="346">{molecule === "rna" ? "ribose" : "deoxyribose"}</text>
          <path d="M145 324 L165 287" markerEnd="url(#chem-arrow)" stroke="#1A3557" />
          <text x="270" y="112">glycosidic bond</text>
          <path d="M330 120 L285 196" markerEnd="url(#chem-arrow)" stroke="#1A3557" />
          <text x="0" y="310">phosphate</text>
          <path d="M58 296 L35 230" markerEnd="url(#chem-arrow)" stroke="#1A3557" />
          <text x="360" y="326" fill={data.color} fontWeight="700">{data.name}</text>
        </g>
      </svg>
      <div className="nucleotide-chemistry__bases" aria-label="Choose nucleotide base">
        {allowed.map((item) => <button aria-pressed={normalized === item} key={item} onClick={() => onBaseChange(item)} style={{ "--base-color": BASES[item as keyof typeof BASES].color } as CSSProperties} type="button">{item}</button>)}
      </div>
    </div>
  )
}
