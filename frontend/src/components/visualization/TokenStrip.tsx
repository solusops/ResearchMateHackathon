interface TokenStripProps {
  tokens: string[]
  selectedIndex: number
  onSelect: (index: number) => void
}

export function TokenStrip({ tokens, selectedIndex, onSelect }: TokenStripProps) {
  return (
    <div className="attention-token-strip" role="list" aria-label="Attention tokens">
      {tokens.map((token, index) => (
        <button
          className={index === selectedIndex ? "is-selected" : ""}
          data-selected={index === selectedIndex}
          key={`${token}-${index}`}
          onClick={() => onSelect(index)}
          type="button"
        >
          <span>{index + 1}</span>
          {token}
        </button>
      ))}
    </div>
  )
}
