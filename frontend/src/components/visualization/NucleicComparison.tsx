import type { CompiledNucleicForm, NucleicAcidSpec } from "../../types"

interface Props {
  forms: CompiledNucleicForm[]
  spec: NucleicAcidSpec
}

const FORM_LABELS: Record<string, string> = { a_dna: "A-DNA", b_dna: "B-DNA", z_dna: "Z-DNA", rna: "RNA" }

function MiniHelix({ form, index, total }: { form: CompiledNucleicForm; index: number; total: number }) {
  const width = 540 / total
  const x0 = index * width
  const scale = width / 58
  const project = (position: number[]) => `${x0 + width / 2 + position[0] * scale},${171 + position[2] * 6}`
  const left = form.points.map((point) => {
    return project(point.strand_a)
  }).join(" ")
  const right = form.points.filter((point) => point.strand_b.length).map((point) => project(point.strand_b)).join(" ")
  return <g>
    <polyline fill="none" points={left} stroke="#D7A642" strokeLinecap="round" strokeWidth="9" />
    {form.form !== "rna" && <polyline fill="none" points={right} stroke="#315E8A" strokeLinecap="round" strokeWidth="9" />}
    {form.form !== "rna" && form.points.map((point, i) => {
      const [x1, y1] = project(point.strand_a).split(",").map(Number)
      const [x2, y2] = project(point.strand_b).split(",").map(Number)
      return <line key={i} stroke={i % 2 ? "#59B88A" : "#E56F9A"} strokeWidth="5" x1={x1} x2={x2} y1={y1} y2={y2} />
    })}
    {form.form === "rna" && <path d={`M${x0 + width * .35} 225 Q${x0 + width * .7} 160 ${x0 + width * .48} 105 Q${x0 + width * .22} 72 ${x0 + width * .38} 48`} fill="none" stroke="#315E8A" strokeDasharray="4 6" strokeWidth="3" />}
    <text fill="#1A3557" fontFamily="ui-monospace, SFMono-Regular, monospace" fontSize="12" fontWeight="700" textAnchor="middle" x={x0 + width / 2} y="326">{FORM_LABELS[form.form]}</text>
  </g>
}

export function NucleicComparison({ forms, spec }: Props) {
  return <div className="nucleic-comparison">
    <svg aria-label="Nucleic acid structure comparison" viewBox="0 0 540 360" role="img">
      {forms.map((form, index) => <MiniHelix form={form} index={index} key={form.form} total={forms.length} />)}
      {spec.molecule === "dna_rna" && <g fontFamily="ui-monospace, SFMono-Regular, monospace" fontSize="11">
        <text fill="#1A3557" x="76" y="348">deoxyribose · T</text>
        <text fill="#1A3557" x="346" y="348">ribose · U</text>
      </g>}
      {spec.molecule === "dna_forms" && <text fill="#7B8794" fontFamily="system-ui, sans-serif" fontSize="11" textAnchor="middle" x="270" y="348">right-handed · right-handed · left-handed</text>}
    </svg>
  </div>
}
