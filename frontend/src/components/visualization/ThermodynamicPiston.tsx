import { useMemo } from "react"
import type { CSSProperties } from "react"
import type { ThermodynamicInputs, ThermodynamicSample } from "../../types"

interface Props {
  inputs: ThermodynamicInputs
  sample: ThermodynamicSample
  seed: number
}

const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value))

export function ThermodynamicPiston({ inputs, sample, seed }: Props) {
  const ratio = sample.volume_m3 / inputs.initial_volume_m3
  const pistonY = 185 - (clamp(ratio, 0.5, 1.5) - 1) * 150
  const chamberBottom = 442
  const gasHeight = chamberBottom - pistonY - 18
  const temperatureRatio = sample.temperature_k / inputs.initial_temperature_k
  const particles = useMemo(() => Array.from({ length: 30 }, (_, index) => ({
    x: 0.06 + ((Math.sin(seed * 0.013 + index * 12.9898) + 1) / 2) * 0.88,
    y: 0.08 + ((Math.sin(seed * 0.021 + index * 7.233) + 1) / 2) * 0.84,
    delay: -((index * 0.173) % 2.4),
    phase: (index % 5) - 2,
  })), [seed])
  const heatDirection = Math.abs(sample.heat_j) < 0.5 ? "none" : sample.heat_j > 0 ? "in" : "out"
  const workDirection = Math.abs(sample.work_by_j) < 0.5 ? "none" : sample.work_by_j > 0 ? "out" : "in"
  const gasColor = temperatureRatio > 1.04 ? "#d85e48" : temperatureRatio < 0.96 ? "#4386b9" : "#c9813d"
  const particleStyle = { "--particle-duration": `${clamp(2.4 / Math.sqrt(temperatureRatio), 1.05, 3.2)}s` } as CSSProperties

  return (
    <div className="thermo-piston" style={particleStyle}>
      <svg aria-label="Animated ideal-gas piston" role="img" viewBox="0 0 440 500">
        <defs>
          <linearGradient id="gas-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={gasColor} stopOpacity=".13" />
            <stop offset="1" stopColor={gasColor} stopOpacity=".28" />
          </linearGradient>
          <linearGradient id="metal-fill" x1="0" x2="1">
            <stop offset="0" stopColor="#a9b6c0" /><stop offset=".5" stopColor="#e8edf0" /><stop offset="1" stopColor="#8e9faa" />
          </linearGradient>
          <marker id="thermo-arrow" markerHeight="8" markerWidth="8" orient="auto" refX="7" refY="4"><path d="M0 0L8 4L0 8Z" fill="currentColor" /></marker>
          <clipPath id="gas-clip"><rect height={gasHeight} rx="7" width="264" x="88" y={pistonY + 16} /></clipPath>
        </defs>

        <path d="M78 48V452H362V48" fill="none" stroke="#1c3c5c" strokeLinecap="round" strokeWidth="12" />
        <rect fill="url(#gas-fill)" height={gasHeight} rx="7" stroke={gasColor} strokeOpacity=".35" width="264" x="88" y={pistonY + 16} />
        <g clipPath="url(#gas-clip)">
          {particles.map((particle, index) => (
            <circle
              className="thermo-particle"
              cx={96 + particle.x * 248}
              cy={pistonY + 22 + particle.y * Math.max(gasHeight - 20, 10)}
              fill={gasColor}
              key={index}
              r="5.5"
              style={{ animationDelay: `${particle.delay}s`, transformOrigin: `${96 + particle.x * 248}px ${pistonY + 22 + particle.y * Math.max(gasHeight - 20, 10)}px`, "--particle-x": `${particle.phase * 7}px` } as CSSProperties}
            />
          ))}
        </g>

        <g className="thermo-piston-head" style={{ transform: `translateY(${pistonY - 178}px)` }}>
          <rect fill="url(#metal-fill)" height="30" rx="5" stroke="#536b7d" strokeWidth="3" width="278" x="81" y="172" />
          <rect fill="url(#metal-fill)" height="105" rx="5" stroke="#536b7d" strokeWidth="3" width="34" x="203" y="68" />
          <rect fill="#1a3557" height="13" rx="4" width="120" x="160" y="56" />
        </g>

        <g className={`thermo-work-arrow is-${workDirection}`}>
          {workDirection !== "none" && <>
            <path d={workDirection === "in" ? "M220 18V52" : "M220 52V18"} fill="none" markerEnd="url(#thermo-arrow)" stroke="currentColor" strokeWidth="4" />
            <text textAnchor="middle" x="220" y={workDirection === "in" ? 12 : 66}>W<tspan baselineShift="sub" fontSize="10">by</tspan> {sample.work_by_j >= 0 ? "> 0" : "< 0"}</text>
          </>}
        </g>

        <g className={`thermo-heat-arrow is-${heatDirection}`}>
          {heatDirection !== "none" ? <>
            <path d={heatDirection === "in" ? "M32 310H78" : "M78 310H32"} fill="none" markerEnd="url(#thermo-arrow)" stroke="currentColor" strokeWidth="4" />
            <text x="20" y="292">Q {sample.heat_j >= 0 ? "> 0" : "< 0"}</text>
          </> : <text className="thermo-insulated" x="18" y="310">Q = 0 · insulated</text>}
        </g>

        <g className="thermo-scene-readout">
          <text x="373" y="164">P</text><text x="373" y="184">{(sample.pressure_pa / 1000).toFixed(1)} kPa</text>
          <text x="373" y="235">V</text><text x="373" y="255">{(sample.volume_m3 * 1000).toFixed(2)} L</text>
          <text x="373" y="306">T</text><text x="373" y="326">{sample.temperature_k.toFixed(1)} K</text>
        </g>
      </svg>
    </div>
  )
}
