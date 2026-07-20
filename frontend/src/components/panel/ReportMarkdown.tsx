import "katex/dist/katex.min.css"
import { splitFencedBlocks } from "../../lib/chatBlocks"
import { renderProse } from "../../lib/markdownProse"
import { MermaidBlock } from "../study-tools/MermaidBlock"
import { PlotlyBlock } from "../study-tools/PlotlyBlock"

/** Renders report/markdown text with KaTeX math + intercepted mermaid/plotly blocks. */
export function ReportMarkdown({ text }: { text: string }) {
  return (
    <>
      {splitFencedBlocks(text).map((b, i) => {
        if (b.type === "mermaid") return <MermaidBlock key={i} code={b.content} />
        if (b.type === "plotly") return <PlotlyBlock key={i} spec={b.content} />
        return <div key={i}>{renderProse(b.content)}</div>
      })}
    </>
  )
}
