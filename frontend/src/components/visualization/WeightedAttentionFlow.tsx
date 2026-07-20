interface WeightedAttentionFlowProps {
  tokens: string[]
  weights: number[]
  selectedIndex: number
}

export function WeightedAttentionFlow({ tokens, weights, selectedIndex }: WeightedAttentionFlowProps) {
  const width = 520
  const sourceX = 70
  const targetX = width - 70
  const sourceY = 48
  const gap = 42
  return (
    <figure className="attention-figure attention-flow-figure">
      <figcaption>Where “{tokens[selectedIndex]}” looks</figcaption>
      <svg aria-label={`Weighted attention paths from ${tokens[selectedIndex]}`} className="attention-flow" role="img" viewBox={`0 0 ${width} 220`}>
        <circle className="attention-flow__query" cx={sourceX} cy={110} r={35} />
        <text className="attention-flow__token" textAnchor="middle" x={sourceX} y={114}>{tokens[selectedIndex]}</text>
        {tokens.map((token, index) => {
          const y = sourceY + index * gap
          const weight = weights[index] ?? 0
          return (
            <g key={token}>
              <path d={`M ${sourceX + 35} 110 C 220 110, 280 ${y}, ${targetX - 34} ${y}`} fill="none" opacity={Math.max(0.16, weight)} stroke="#2D5B8F" strokeLinecap="round" strokeWidth={1.5 + weight * 10} />
              <circle className="attention-flow__key" cx={targetX} cy={y} r={28} />
              <text className="attention-flow__token" textAnchor="middle" x={targetX} y={y + 4}>{token}</text>
              <text className="attention-flow__weight" textAnchor="end" x={targetX - 38} y={y - 8}>{weight.toFixed(2)}</text>
            </g>
          )
        })}
      </svg>
    </figure>
  )
}
