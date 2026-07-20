import katex from "katex"
import "katex/dist/katex.min.css"

interface AttentionEquationProps { causal: boolean }

export function AttentionEquation({ causal }: AttentionEquationProps) {
  const latex = causal
    ? String.raw`\operatorname{Attention}(Q,K,V)=\operatorname{softmax}\!\left(\frac{QK^\top+M}{\sqrt{d_k}}\right)V`
    : String.raw`\operatorname{Attention}(Q,K,V)=\operatorname{softmax}\!\left(\frac{QK^\top}{\sqrt{d_k}}\right)V`
  return (
    <div className="attention-equation" aria-label="Scaled dot-product attention equation" dangerouslySetInnerHTML={{ __html: katex.renderToString(latex, { displayMode: true, throwOnError: false }) }} />
  )
}
