import { type CSSProperties } from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"
import "katex/dist/katex.min.css"
import { MermaidBlock } from "./MermaidBlock"
import { PlotlyBlock } from "./PlotlyBlock"

const sourceCitationRe = /\[Source:\s*[^\]]*\]/gi

const rootStyle: CSSProperties = {
  color: "#1A1A2E",
  fontFamily: "'Libre Caslon Text', Georgia, serif",
  fontSize: 14,
  lineHeight: 1.65,
  overflowWrap: "anywhere",
}

const headingStyle = (level: 1 | 2 | 3 | 4 | 5 | 6): CSSProperties => ({
  color: "#1A3557",
  fontFamily: "'Libre Caslon Text', Georgia, serif",
  fontWeight: 700,
  lineHeight: 1.25,
  margin: level <= 2 ? "14px 0 8px" : "12px 0 6px",
  borderBottom: level <= 2 ? "1px solid #E8E0D5" : "none",
  paddingBottom: level <= 2 ? 3 : 0,
  fontSize: level === 1 ? 20 : level === 2 ? 18 : level === 3 ? 17 : 16,
})

const blockSpacing: CSSProperties = {
  margin: "0 0 10px",
}

const listStyle: CSSProperties = {
  margin: "0 0 10px",
  paddingLeft: 22,
  lineHeight: 1.6,
}

const tableWrapperStyle: CSSProperties = {
  overflowX: "auto",
  margin: "0 0 12px",
}

const tableStyle: CSSProperties = {
  borderCollapse: "collapse",
  width: "100%",
  fontSize: 13,
}

const cellStyle: CSSProperties = {
  border: "1px solid #E8E0D5",
  padding: "6px 10px",
  verticalAlign: "top",
}

const codeBlockStyle: CSSProperties = {
  background: "#FAF7F2",
  border: "1px solid #E8E0D5",
  borderRadius: 8,
  padding: "10px 12px",
  overflowX: "auto",
  margin: "0 0 12px",
  fontFamily: "ui-monospace, SFMono-Regular, SF Mono, Consolas, monospace",
  fontSize: 12.5,
  lineHeight: 1.55,
  color: "#1A1A2E",
}

const inlineCodeStyle: CSSProperties = {
  background: "#F3F4F6",
  border: "1px solid #E5E7EB",
  borderRadius: 4,
  padding: "0 4px",
  fontFamily: "ui-monospace, SFMono-Regular, SF Mono, Consolas, monospace",
  fontSize: "0.92em",
  color: "#374151",
}

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  p: ({ children }) => <p style={blockSpacing}>{children}</p>,
  h1: ({ children }) => <h1 style={headingStyle(1)}>{children}</h1>,
  h2: ({ children }) => <h2 style={headingStyle(2)}>{children}</h2>,
  h3: ({ children }) => <h3 style={headingStyle(3)}>{children}</h3>,
  h4: ({ children }) => <h4 style={headingStyle(4)}>{children}</h4>,
  h5: ({ children }) => <h5 style={headingStyle(5)}>{children}</h5>,
  h6: ({ children }) => <h6 style={headingStyle(6)}>{children}</h6>,
  ul: ({ children }) => <ul style={listStyle}>{children}</ul>,
  ol: ({ children }) => <ol style={listStyle}>{children}</ol>,
  li: ({ children }) => <li style={{ marginBottom: 4 }}>{children}</li>,
  blockquote: ({ children }) => (
    <blockquote style={{
      margin: "0 0 12px",
      padding: "8px 12px",
      borderLeft: "4px solid #4A7FB5",
      background: "#F7FAFC",
      color: "#374151",
      borderRadius: "0 8px 8px 0",
    }}>
      {children}
    </blockquote>
  ),
  hr: () => <hr style={{ border: 0, borderTop: "1px solid #E8E0D5", margin: "12px 0" }} />,
  a: ({ href, children }) => {
    const safeHref = href || "#"
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          color: "#3B82F6",
          textDecoration: "underline",
          fontWeight: 500,
        }}
      >
        {children}
      </a>
    )
  },
  table: ({ children }) => (
    <div style={tableWrapperStyle}>
      <table style={tableStyle}>{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => (
    <th
      style={{
        ...cellStyle,
        background: "#EEF3F8",
        color: "#1A3557",
        textAlign: "left",
        fontWeight: 700,
      }}
    >
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td
      style={{
        ...cellStyle,
        color: "#1A1A2E",
      }}
    >
      {children}
    </td>
  ),
  code: ({ inline, className, children }: any) => {
    const match = /language-([a-z0-9_-]+)/i.exec(String(className || ""))
    const code = String(children ?? "").replace(/\n$/, "")

    if (!inline && match?.[1] === "mermaid") {
      return <MermaidBlock code={code} />
    }

    if (!inline && match?.[1] === "plotly") {
      return <PlotlyBlock spec={code} />
    }

    if (!inline) {
      return (
        <pre style={codeBlockStyle}>
          <code className={className}>{children}</code>
        </pre>
      )
    }

    return <code style={inlineCodeStyle}>{children}</code>
  },
  input: ({ type, checked, ...props }) => {
    if (type !== "checkbox") {
      return <input {...props} type={type} />
    }
    return (
      <input
        {...props}
        type="checkbox"
        checked={checked}
        disabled
        style={{
          marginRight: 8,
          transform: "translateY(1px)",
        }}
      />
    )
  },
  img: ({ src, alt }) => (
    <img
      src={src}
      alt={alt || ""}
      style={{
        maxWidth: "100%",
        height: "auto",
        borderRadius: 8,
        border: "1px solid #E8E0D5",
      }}
    />
  ),
}

export function ChatMarkdown({ text }: { text: string }) {
  const cleaned = text.replace(sourceCitationRe, "")

  return (
    <div style={rootStyle}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>
        {cleaned}
      </ReactMarkdown>
    </div>
  )
}
