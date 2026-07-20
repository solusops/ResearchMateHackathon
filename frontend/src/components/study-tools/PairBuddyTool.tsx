import { useRef, useEffect, useState } from "react"
import { Microphone, PaperPlaneTilt, ThumbsDown, ThumbsUp } from "@phosphor-icons/react"
import katex from "katex"
import "katex/dist/katex.min.css"
import { useProjectStore } from "../../store/projectStore"
import { useInteractionStore } from "../../store/interactionStore"
import { useContextStore } from "../../store/contextStore"
import { VoiceTool } from "./VoiceTool"
import { isPaperRecommendationIntent } from "../../lib/chatCommands"
import { PaperRecommendationCards } from "./PaperRecommendationCards"
import { PaperClarificationBlock } from "./PaperClarificationBlock"
import type { PaperRecommendationResponse } from "../../types"

function renderMath(text: string): string {
  const tex = (src: string, displayMode: boolean) => {
    try {
      return katex.renderToString(src, { displayMode, throwOnError: false })
    } catch {
      return displayMode ? `$$${src}$$` : `$${src}$`
    }
  }
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => tex(m, true))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => tex(m, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => tex(m, false))
    .replace(/\$([^$\n]+?)\$/g, (_, m) => tex(m, false))
}

function renderInline(text: string): string {
  let result = renderMath(text)
  result = result.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  result = result.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" style="color: #3b82f6; text-decoration: underline; font-weight: 500;">$1</a>')
  return result
}

interface Props {
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  nodeId: string
  nodeLabel: string
}

export function PairBuddyTool({ sendEvent, nodeId, nodeLabel: _nodeLabel }: Props) {
  const { studyBuddyHistory, streamingStudyBuddy, addStudyBuddyMessage, setStudyBuddyHistory, studyBuddyInitializing, setStudyBuddyInitializing, intention, projectId } = useProjectStore()
  const { studyBuddySessions, activeStudyBuddySessionId, setActiveStudyBuddySession, addStudyBuddySession, updateStudyBuddySession } = useInteractionStore()
  const [draft, setDraft] = useState("")
  const bottomRef = useRef<HTMLDivElement>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const initializedNodeId = useRef<string | null>(null)
  const [feynmanMode, setFeynmanMode] = useState(false)
  const [mode, setMode] = useState<"study" | "voice">("study")
  const [papersLoading, setPapersLoading] = useState(false)
  const { selectionSnippets, selectionDocumentId, selectionRegionId } = useContextStore()
  const selectionPayload = {
    selection_snippets: selectionSnippets,
    selection_document_id: selectionDocumentId,
    selection_region_id: selectionRegionId,
  }

  // Auto-init on mount if history is empty
  useEffect(() => {
    if (studyBuddyHistory.length === 0 && !streamingStudyBuddy && initializedNodeId.current !== nodeId) {
      initializedNodeId.current = nodeId
      setStudyBuddyInitializing(true)
      sendEvent("STUDY_BUDDY_INIT", { node_id: nodeId, intention, feynman_mode: feynmanMode, ...selectionPayload })
    }
  }, [studyBuddyHistory.length, streamingStudyBuddy, nodeId, intention, sendEvent])

  // Clear initializing flag when history populates
  useEffect(() => {
    if (studyBuddyHistory.length > 0 || streamingStudyBuddy) {
      setStudyBuddyInitializing(false)
    }
  }, [studyBuddyHistory.length, streamingStudyBuddy, setStudyBuddyInitializing])

  // Reset local ref if node changes to allow re-init on new nodes
  useEffect(() => {
    if (studyBuddyHistory.length === 0 && initializedNodeId.current !== nodeId) {
       initializedNodeId.current = null
    }
  }, [nodeId, studyBuddyHistory.length])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [studyBuddyHistory, streamingStudyBuddy])

  // Sync to interactionStore when a session progresses
  useEffect(() => {
    if (studyBuddyHistory.length > 0 && !streamingStudyBuddy) {
      if (!activeStudyBuddySessionId) {
        const newId = Date.now().toString()
        setActiveStudyBuddySession(newId)
        addStudyBuddySession({
          id: newId,
          title: studyBuddyHistory.find(m => m.role === "study_buddy")?.content.slice(0, 30) || "New Session",
          messages: [...studyBuddyHistory],
          createdAt: Date.now(),
          updatedAt: Date.now()
        })
      } else {
        updateStudyBuddySession(activeStudyBuddySessionId, [...studyBuddyHistory])
      }
    }
  }, [studyBuddyHistory, streamingStudyBuddy])

  const requestPapers = async (query: string) => {
    if (!projectId) {
      addStudyBuddyMessage({ role: "study_buddy", content: "Open a project first so I can anchor the search to its papers." })
      return
    }
    setPapersLoading(true)
    try {
      const response = await fetch("/chat/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, query }),
      })
      if (!response.ok) throw new Error("Paper discovery failed.")
      const payload = await response.json() as PaperRecommendationResponse
      if (payload.kind === "clarification_required") {
        addStudyBuddyMessage({ role: "study_buddy", content: "", paperClarification: payload })
        return
      }
      addStudyBuddyMessage({
        role: "study_buddy",
        content: payload.papers.length ? "I ranked these against your request and project context." : "I could not find a paper that satisfies all verified constraints.",
        papers: payload.papers,
        paperAssumptions: payload.assumptions,
        paperCoverage: payload.coverage,
      })
    } catch (error) {
      addStudyBuddyMessage({ role: "study_buddy", content: error instanceof Error ? error.message : "Paper discovery failed." })
    } finally {
      setPapersLoading(false)
    }
  }

  const answerPaperClarification = async (token: string, answer: string) => {
    if (!projectId) return
    const updateClarification = (updates: { loading?: boolean; submittedAnswer?: string; error?: string }) => {
      const current = useProjectStore.getState().studyBuddyHistory
      setStudyBuddyHistory(current.map((message) => message.paperClarification?.clarification_token === token
        ? { ...message, paperClarification: { ...message.paperClarification, ...updates } }
        : message))
    }
    updateClarification({ loading: true, submittedAnswer: answer, error: undefined })
    setPapersLoading(true)
    try {
      const response = await fetch("/chat/recommend/clarify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, clarification_token: token, answer }),
      })
      const body = await response.json().catch(() => null) as PaperRecommendationResponse | { detail?: string } | null
      if (!response.ok || !body || !("kind" in body) || body.kind !== "recommendations") {
        throw new Error(body && "detail" in body && body.detail ? body.detail : "Paper clarification could not be resumed.")
      }
      updateClarification({ loading: false })
      addStudyBuddyMessage({
        role: "study_buddy",
        content: body.papers.length ? "I ranked these against your clarified request." : "I could not find a paper that satisfies all verified constraints.",
        papers: body.papers,
        paperAssumptions: body.assumptions,
        paperCoverage: body.coverage,
      })
    } catch (error) {
      updateClarification({ loading: false, error: error instanceof Error ? error.message : "Paper clarification failed." })
    } finally {
      setPapersLoading(false)
    }
  }

  const send = () => {
    const text = draft.trim()
    if (!text) return
    addStudyBuddyMessage({ role: "student", content: text })
    setDraft("")
    if (isPaperRecommendationIntent(text)) {
      void requestPapers(text)
      return
    }
    const historyToSend = studyBuddyHistory.map(m => ({ role: m.role, content: m.content }))
    sendEvent("STUDY_BUDDY_TURN", { node_id: nodeId, student_text: text, intention, feynman_mode: feynmanMode, history: historyToSend, ...selectionPayload })
  }

  const sendFeedback = (isPositive: boolean) => {
    const feedbackText = isPositive ? "Liked this explanation style." : "Disliked this explanation style. Too complex or inappropriate."
    sendEvent("STYLE_FEEDBACK", { feedback: feedbackText })
  }

  const renderProse = (text: string, keyPrefix: string) => {
    const cleaned = text.replace(/\[?chunk\s*\d+\]?/gi, "").replace(/\[Source:\s*[^\]]*\]/gi, "")
    const lines = cleaned.split(/\r?\n/)
    const elements: React.ReactNode[] = []
    let listItems: string[] = []

    const flushList = (key: string | number) => {
      if (listItems.length > 0) {
        elements.push(
          <ul key={`${keyPrefix}-list-${key}`} style={{ margin: "0 0 10px", paddingLeft: 20, lineHeight: 1.55 }}>
            {listItems.map((item, li) => (
              <li key={li} dangerouslySetInnerHTML={{ __html: renderInline(item) }} />
            ))}
          </ul>
        )
        listItems = []
      }
    }

    const isTableSep = (s: string) => /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(s) && s.includes("-")
    const splitRow = (s: string) => s.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim())

    let i = 0
    while (i < lines.length) {
      const trimmed = lines[i].trim()
      if (!trimmed) { i++; continue }

      if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushList(i)
        const header = splitRow(trimmed)
        const rows: string[][] = []
        let j = i + 2
        while (j < lines.length && lines[j].trim().startsWith("|")) {
          rows.push(splitRow(lines[j]))
          j++
        }
        elements.push(
          <div key={`${keyPrefix}-tbl-${i}`} style={{ overflowX: "auto", margin: "0 0 12px" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
              <thead>
                <tr>{header.map((h, hi) => <th key={hi} style={{ border: "1px solid #E8E0D5", padding: "6px 10px", background: "#EEF3F8", color: "#1A3557", textAlign: "left", fontWeight: 700 }} dangerouslySetInnerHTML={{ __html: renderInline(h) }} />)}</tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci} style={{ border: "1px solid #E8E0D5", padding: "6px 10px", color: "#1A1A2E", verticalAlign: "top" }} dangerouslySetInnerHTML={{ __html: renderInline(c) }} />)}</tr>)}
              </tbody>
            </table>
          </div>
        )
        i = j
        continue
      }

      if (trimmed.startsWith("#")) {
        flushList(i)
        const headerText = trimmed.replace(/^#+\s*/, "")
        elements.push(<h4 key={`${keyPrefix}-${i}`} style={{ fontFamily: "'Libre Caslon Text', Georgia, serif", color: "#1A3557", fontSize: 16, fontWeight: 700, margin: "14px 0 6px 0", borderBottom: "1px solid #E8E0D5", paddingBottom: 2 }}>{headerText}</h4>)
        i++
        continue
      }

      if (trimmed.startsWith("* ") || trimmed.startsWith("- ")) {
        listItems.push(trimmed.replace(/^[*-]\s*/, ""))
        i++
        continue
      }

      flushList(i)
      elements.push(<p key={`${keyPrefix}-${i}`} style={{ margin: "0 0 10px", lineHeight: 1.55 }} dangerouslySetInnerHTML={{ __html: renderInline(trimmed) }} />)
      i++
    }
    flushList("trailing")
    return elements
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 0 }}>
      <div style={{ padding: "10px 12px", borderBottom: "1px solid #E8E0D5", background: "#FDFBF8", flexShrink: 0 }}>
        <div style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 4,
          background: "#EEF3F8",
          border: "1px solid #E2E8F0",
          borderRadius: 8,
          padding: 4,
        }}>
          {[
            { id: "study" as const, label: "Study Buddy", disabled: false },
            { id: "voice" as const, label: "Voice Buddy", disabled: true },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (!item.disabled) setMode(item.id)
              }}
              disabled={item.disabled}
              title={item.disabled ? "Voice Buddy is not implemented yet" : item.label}
              style={{
                border: "none",
                borderRadius: 6,
                background: mode === item.id ? "#FFFFFF" : "transparent",
                color: item.disabled ? "#A8B0BC" : mode === item.id ? "#1A3557" : "#64748B",
                padding: "7px 10px",
                fontSize: 13,
                fontWeight: 700,
                cursor: item.disabled ? "not-allowed" : "pointer",
                opacity: item.disabled ? 0.58 : 1,
                boxShadow: mode === item.id ? "0 1px 3px rgba(26,53,87,0.12)" : "none",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {mode === "voice" ? (
        <VoiceTool sendEvent={sendEvent} nodeId={nodeId} nodeLabel="Project papers" />
      ) : (
        <>
      {/* Top Bar for History */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", borderBottom: "1px solid #E8E0D5", flexShrink: 0, background: "#F8F9FA" }}>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            disabled={papersLoading}
            onClick={() => {
              setActiveStudyBuddySession(null);
              setStudyBuddyHistory([]);
              setHistoryOpen(false);
            }}
            style={{
              background: "transparent",
              color: "#1A3557",
              border: "1px solid #1A3557",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 12,
              fontWeight: 600,
              cursor: papersLoading ? "not-allowed" : "pointer",
              opacity: papersLoading ? 0.55 : 1,
            }}
          >
            + New Session
          </button>
          <button
            onClick={() => setFeynmanMode(!feynmanMode)}
            style={{
              background: feynmanMode ? "#1A3557" : "transparent",
              color: feynmanMode ? "white" : "#1A3557",
              border: "1px solid #1A3557",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
              transition: "all 0.2s",
            }}
          >
            {feynmanMode ? "Feynman Mode ON" : "Feynman Mode OFF"}
          </button>
        </div>
        {studyBuddySessions.length > 0 && (
          <button
            disabled={papersLoading}
            onClick={() => setHistoryOpen(!historyOpen)}
            style={{
              background: historyOpen ? "#1A3557" : "transparent",
              color: historyOpen ? "white" : "#4A7FB5",
              border: "1px solid",
              borderColor: historyOpen ? "#1A3557" : "#4A7FB5",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 12,
              cursor: papersLoading ? "not-allowed" : "pointer",
              opacity: papersLoading ? 0.55 : 1,
            }}
          >
            History
          </button>
        )}
      </div>

      {/* History Drawer */}
      {historyOpen && studyBuddySessions.length > 0 && (
        <div style={{ background: "#F8F9FA", borderBottom: "1px solid #E8E0D5", padding: "8px 12px", maxHeight: 150, overflowY: "auto", flexShrink: 0 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.5 }}>Past ResearchMate Sessions</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {studyBuddySessions.map((s, i) => (
              <button
                key={i}
                disabled={papersLoading}
                onClick={() => {
                  setActiveStudyBuddySession(s.id);
                  setStudyBuddyHistory(s.messages);
                  setHistoryOpen(false);
                }}
                style={{
                  background: s.id === activeStudyBuddySessionId ? "#EEF3F8" : "white",
                  border: "1px solid #E2E8F0",
                  borderRadius: 4,
                  padding: "6px 10px",
                  fontSize: 13,
                  color: "#1A3557",
                  cursor: papersLoading ? "not-allowed" : "pointer",
                  opacity: papersLoading ? 0.55 : 1,
                  textAlign: "left",
                  fontWeight: s.id === activeStudyBuddySessionId ? 600 : 400,
                }}
              >
                {s.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <h1 style={{ 
        textAlign: "center", 
        color: "#1A3557", 
        fontFamily: "var(--font-serif)", 
        fontSize: "2.2rem", 
        fontWeight: 600,
        margin: "24px 0",
      }}>
        Buddy Time!
      </h1>
      
      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16, padding: "0 24px 24px 24px" }}>
        {studyBuddyHistory.map((msg, i) => (
          <div
            key={i}
            style={{
              alignSelf: msg.role === "student" ? "flex-end" : "flex-start",
              background: msg.role === "student" ? "#EEF3F8" : "#FFFFFF",
              color: "#1A1A2E",
              border: msg.role === "student" ? "none" : "1px solid #E8E0D5",
              padding: msg.role === "student" ? "12px 18px" : "16px 20px",
              borderRadius: msg.role === "student" ? 20 : 12,
              maxWidth: "85%",
              fontSize: msg.role === "study_buddy" ? 17 : 15,
              lineHeight: 1.6,
              fontFamily: msg.role === "study_buddy" ? "var(--font-serif)" : "system-ui, sans-serif",
              boxShadow: msg.role === "study_buddy" ? "0 4px 16px rgba(0,0,0,0.06)" : "none",
            }}
          >
            {msg.role === "study_buddy" ? (
              <div>
                {renderProse(msg.content, `msg-${i}`)}
                {msg.papers?.length ? (
                  <div style={{ marginTop: 12, fontFamily: "system-ui, sans-serif" }}>
                    {msg.paperAssumptions?.[0] ? <div style={{ color: "#64748B", fontSize: 11, borderLeft: "2px solid #1A3557", paddingLeft: 7, marginBottom: 8 }}>{msg.paperAssumptions[0]}</div> : null}
                    {msg.paperCoverage && !msg.paperCoverage.complete && msg.paperCoverage.message ? <div style={{ color: "#8A6519", fontSize: 11, marginBottom: 8 }}>{msg.paperCoverage.message}</div> : null}
                    <PaperRecommendationCards papers={msg.papers} projectId={projectId} />
                  </div>
                ) : null}
                {msg.paperClarification ? (
                  <div style={{ marginTop: 12, fontFamily: "system-ui, sans-serif" }}>
                    <PaperClarificationBlock
                      clarification={msg.paperClarification}
                      onSubmit={(answer) => void answerPaperClarification(msg.paperClarification!.clarification_token, answer)}
                    />
                  </div>
                ) : null}
                {msg.type === "flag" ? (
                  <div style={{ display: "flex", gap: 10, marginTop: 12, justifyContent: "flex-end" }}>
                    <button
                      onClick={() => {
                        const historyToSend = studyBuddyHistory.map(m => ({ role: m.role, content: m.content }))
                        sendEvent("STUDY_BUDDY_TURN", { node_id: nodeId, student_text: "[Student confirmed to dig deeper]", intention, feynman_mode: feynmanMode, flag_confirmed: true, history: historyToSend, ...selectionPayload })
                      }}
                      style={{ background: "#1A3557", color: "white", border: "none", borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 13, fontWeight: 600 }}
                    >
                      Yes, dig deeper
                    </button>
                    <button
                      onClick={() => {
                        const historyToSend = studyBuddyHistory.map(m => ({ role: m.role, content: m.content }))
                        sendEvent("STUDY_BUDDY_TURN", { node_id: nodeId, student_text: "[Student declined to dig deeper]", intention, feynman_mode: feynmanMode, flag_confirmed: false, history: historyToSend, ...selectionPayload })
                      }}
                      style={{ background: "#E2E8F0", color: "#1A3557", border: "none", borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 13, fontWeight: 600 }}
                    >
                      No, continue
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 10, marginTop: 8, justifyContent: "flex-end" }}>
                    <button
                      onClick={() => sendFeedback(true)}
                      style={{ background: "none", border: "none", cursor: "pointer", color: "#64748B" }}
                      title="Like this style"
                    >
                      <ThumbsUp size={14} />
                    </button>
                    <button
                      onClick={() => sendFeedback(false)}
                      style={{ background: "none", border: "none", cursor: "pointer", color: "#64748B" }}
                      title="Dislike this style"
                    >
                      <ThumbsDown size={14} />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              msg.content
            )}
          </div>
        ))}

        {studyBuddyInitializing && !streamingStudyBuddy && studyBuddyHistory.length === 0 && (
          <div style={{
            alignSelf: "flex-start",
            background: "#FFFFFF",
            border: "1px solid #E8E0D5",
            padding: "16px 20px",
            borderRadius: 12,
            boxShadow: "0 4px 16px rgba(0,0,0,0.06)",
            display: "flex",
            gap: 6,
            alignItems: "center"
          }}>
             <span style={{ width: 8, height: 8, background: "#4A7FB5", borderRadius: "50%", animation: "bounce 1.4s infinite ease-in-out both" }} />
             <span style={{ width: 8, height: 8, background: "#4A7FB5", borderRadius: "50%", animation: "bounce 1.4s infinite ease-in-out both", animationDelay: "0.2s" }} />
             <span style={{ width: 8, height: 8, background: "#4A7FB5", borderRadius: "50%", animation: "bounce 1.4s infinite ease-in-out both", animationDelay: "0.4s" }} />
          </div>
        )}
        
        {streamingStudyBuddy && (
          <div style={{ 
            alignSelf: "flex-start", 
            background: "#FFFFFF", 
            color: "#1A1A2E", 
            border: "1px solid #E8E0D5", 
            padding: "16px 20px", 
            borderRadius: 12, 
            maxWidth: "85%", 
            fontSize: 18, 
            lineHeight: 1.6, 
            fontFamily: "var(--font-serif)",
            boxShadow: "0 4px 16px rgba(0,0,0,0.06)"
          }}>
            {renderProse(streamingStudyBuddy.replace(/^__FLAG__/, ""), "stream")}
            <span style={{ display: "inline-block", width: 8, height: 18, background: "#1A3557", marginLeft: 4, animation: "blink 1s step-end infinite", verticalAlign: "middle" }} />
          </div>
        )}
        {papersLoading && (
          <div style={{ alignSelf: "flex-start", borderLeft: "3px solid #1A3557", background: "#FFFFFF", color: "#64748B", padding: "10px 12px", fontSize: 13 }}>
            Resolving seed papers and ranking the literature…
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div style={{ 
        borderTop: "1px solid #E8E0D5", 
        padding: "12px 16px",
        background: "#FFFFFF",
        flexShrink: 0
      }}>
        <div style={{ 
          display: "flex", 
          gap: 12, 
          background: "#F8F9FA", 
          padding: "8px 12px", 
          borderRadius: 24,
          alignItems: "center",
          border: "1px solid #E8E0D5",
          boxShadow: "0 2px 8px rgba(0,0,0,0.04)"
        }}>
        <button
          type="button"
          onClick={undefined}
          disabled
          style={{
            background: "#EEF1F5",
            border: "1px solid",
            borderColor: "#D8DEE8",
            borderRadius: "50%",
            width: 44,
            height: 44,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "not-allowed",
            color: "#A8B0BC",
            opacity: 0.72,
            fontSize: 20,
            transition: "all 0.2s ease",
          }}
          title="Microphone input is not implemented yet"
        >
          <Microphone size={16} />
        </button>
        
        <textarea
          value={draft}
          disabled={studyBuddyInitializing || !!streamingStudyBuddy || papersLoading}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder={papersLoading ? "Finding papers…" : studyBuddyInitializing || !!streamingStudyBuddy ? "ResearchMate is typing..." : "Ask for foundational, recent, similar, or bridging papers..."}
          rows={1}
          style={{ 
            flex: 1, 
            background: "transparent", 
            color: "#1A1A2E", 
            border: "none", 
            fontSize: 15, 
            resize: "none", 
            outline: "none", 
            fontFamily: "system-ui, sans-serif",
            padding: "10px 0",
            margin: "0 4px"
          }}
        />
        
        <button 
          onClick={send} 
          disabled={!draft.trim() || studyBuddyInitializing || !!streamingStudyBuddy || papersLoading}
          style={{ 
            background: draft.trim() && !studyBuddyInitializing && !streamingStudyBuddy ? "#1A3557" : "#E2E8F0", 
            color: draft.trim() && !studyBuddyInitializing && !streamingStudyBuddy ? "#FAF7F2" : "#94A3B8", 
            border: "none", 
            borderRadius: "50%", 
            width: 44,
            height: 44,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: draft.trim() ? "pointer" : "not-allowed", 
            transition: "all 0.2s ease"
          }}
        >
          <PaperPlaneTilt size={20} weight="bold" />
        </button>
        </div>
      </div>
        </>
      )}
    </div>
  )
}
