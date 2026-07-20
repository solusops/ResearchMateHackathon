interface TensorMatrixProps {
  label: string
  values: number[][]
  rowLabels?: string[]
  selectedRow?: number
}

function displayNumber(value: number) {
  if (value <= -1e8) return "−∞"
  if (Math.abs(value) < 0.0005) return "0"
  return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")
}

export function TensorMatrix({ label, values, rowLabels = [], selectedRow }: TensorMatrixProps) {
  return (
    <figure className="tensor-matrix">
      <figcaption>{label}</figcaption>
      <div className="tensor-matrix__body">
        {values.map((row, rowIndex) => (
          <div className={`tensor-matrix__row ${selectedRow === rowIndex ? "is-selected" : ""}`} key={rowIndex}>
            {rowLabels[rowIndex] && <span className="tensor-matrix__row-label">{rowLabels[rowIndex]}</span>}
            {row.map((value, columnIndex) => <code key={columnIndex}>{displayNumber(value)}</code>)}
          </div>
        ))}
      </div>
    </figure>
  )
}
