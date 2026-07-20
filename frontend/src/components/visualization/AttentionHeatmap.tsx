interface AttentionHeatmapProps {
  tokens: string[]
  weights: number[][]
  selectedRow: number
  onSelectRow: (index: number) => void
}

export function AttentionHeatmap({ tokens, weights, selectedRow, onSelectRow }: AttentionHeatmapProps) {
  const cell = 48
  const offset = 78
  const width = offset + tokens.length * cell + 8
  const height = offset + tokens.length * cell + 28
  return (
    <figure className="attention-figure">
      <figcaption>Attention weights</figcaption>
      <svg aria-label="Attention weight heatmap" className="attention-heatmap" role="img" viewBox={`0 0 ${width} ${height}`}>
        {tokens.map((token, index) => (
          <text className="attention-axis-label" key={`column-${token}`} textAnchor="middle" x={offset + index * cell + cell / 2} y={offset - 12}>
            {token}
          </text>
        ))}
        {tokens.map((token, row) => (
          <g className={selectedRow === row ? "is-selected" : ""} key={`row-${token}`} onClick={() => onSelectRow(row)} role="button" tabIndex={0}>
            <text className="attention-axis-label" textAnchor="end" x={offset - 10} y={offset + row * cell + 29}>{token}</text>
            {weights[row].map((weight, column) => {
              const opacity = Math.max(0.08, Math.min(0.92, weight))
              return (
                <g key={`${row}-${column}`}>
                  <rect fill={`rgba(45, 91, 143, ${opacity})`} height={cell - 3} rx="5" width={cell - 3} x={offset + column * cell} y={offset + row * cell} />
                  <text className={weight > 0.5 ? "is-light" : ""} textAnchor="middle" x={offset + column * cell + (cell - 3) / 2} y={offset + row * cell + 28}>
                    {weight.toFixed(2)}
                  </text>
                </g>
              )
            })}
          </g>
        ))}
        <text className="attention-axis-caption" x={offset + tokens.length * cell / 2} y={height - 3} textAnchor="middle">keys</text>
        <text className="attention-axis-caption" transform={`translate(13 ${offset + tokens.length * cell / 2}) rotate(-90)`} textAnchor="middle">queries</text>
      </svg>
    </figure>
  )
}
