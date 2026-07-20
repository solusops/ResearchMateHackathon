import type { ThermodynamicProcessBranch, ThermodynamicSample } from "../../types"

interface Props {
  branch: ThermodynamicProcessBranch
  sample: ThermodynamicSample
}

export function ThermodynamicPVPlot({ branch, sample }: Props) {
  const points = branch.samples
  const volumes = points.map((point) => point.volume_m3 * 1000)
  const pressures = points.map((point) => point.pressure_pa / 1000)
  const minV = Math.min(...volumes)
  const maxV = Math.max(...volumes)
  const minP = Math.min(...pressures)
  const maxP = Math.max(...pressures)
  const plot = { left: 54, right: 382, top: 28, bottom: 252 }
  const x = (value: number) => maxV - minV < 1e-9
    ? (plot.left + plot.right) / 2
    : plot.left + ((value - minV) / (maxV - minV)) * (plot.right - plot.left)
  const y = (value: number) => plot.bottom - ((value - minP) / Math.max(maxP - minP, 1e-9)) * (plot.bottom - plot.top)
  const path = points.map((point, index) => `${index ? "L" : "M"}${x(point.volume_m3 * 1000).toFixed(2)} ${y(point.pressure_pa / 1000).toFixed(2)}`).join(" ")
  const startIndex = Math.min(50, sample.sample_index)
  const endIndex = Math.max(50, sample.sample_index)
  const activePath = points.slice(startIndex, endIndex + 1).map((point, index) => `${index ? "L" : "M"}${x(point.volume_m3 * 1000).toFixed(2)} ${y(point.pressure_pa / 1000).toFixed(2)}`).join(" ")
  const currentX = x(sample.volume_m3 * 1000)
  const currentY = y(sample.pressure_pa / 1000)
  const initial = points[50]

  return (
    <svg aria-label={`${branch.label} pressure-volume diagram`} className="thermo-pv" role="img" viewBox="0 0 410 290">
      <g className="thermo-grid">
        {[0, .25, .5, .75, 1].map((fraction) => <g key={fraction}>
          <line x1={plot.left} x2={plot.right} y1={plot.top + fraction * (plot.bottom - plot.top)} y2={plot.top + fraction * (plot.bottom - plot.top)} />
          <line x1={plot.left + fraction * (plot.right - plot.left)} x2={plot.left + fraction * (plot.right - plot.left)} y1={plot.top} y2={plot.bottom} />
        </g>)}
      </g>
      <path d={`M${plot.left} ${plot.top}V${plot.bottom}H${plot.right}`} fill="none" stroke="#1a3557" strokeWidth="2" />
      <path d={path} fill="none" stroke="#aab9c5" strokeDasharray="5 5" strokeWidth="3" />
      <path d={activePath} fill="none" stroke="#c97835" strokeLinecap="round" strokeWidth="5" />
      <circle cx={x(initial.volume_m3 * 1000)} cy={y(initial.pressure_pa / 1000)} fill="#fffdf9" r="6" stroke="#1a3557" strokeWidth="2" />
      <circle className="thermo-current-point" cx={currentX} cy={currentY} fill="#c97835" r="7" stroke="#fffdf9" strokeWidth="3" />
      <text className="thermo-axis-label" textAnchor="middle" x={(plot.left + plot.right) / 2} y="280">Volume · L</text>
      <text className="thermo-axis-label" textAnchor="middle" transform="rotate(-90 15 140)" x="15" y="140">Pressure · kPa</text>
      <text className="thermo-tick" x={plot.left} y="270">{minV.toFixed(1)}</text>
      <text className="thermo-tick" textAnchor="end" x={plot.right} y="270">{maxV.toFixed(1)}</text>
      <text className="thermo-tick" textAnchor="end" x="48" y={plot.bottom + 4}>{minP.toFixed(0)}</text>
      <text className="thermo-tick" textAnchor="end" x="48" y={plot.top + 4}>{maxP.toFixed(0)}</text>
    </svg>
  )
}
