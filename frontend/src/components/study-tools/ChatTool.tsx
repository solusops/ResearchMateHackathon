import { Fragment, useRef, useEffect, useMemo, useState } from "react"
import type { ComponentType } from "react"
import { GrowText } from "../../lib/growWords"
import katex from "katex"
import "katex/dist/katex.min.css"
import { useProjectStore } from "../../store/projectStore"
import { useContextStore } from "../../store/contextStore"
import { useInteractionStore } from "../../store/interactionStore"
import { useTokenRate } from "../../lib/useTokenRate"
import { useSpeechInput } from "../../hooks/useSpeechInput"
import { useTTSPlayback } from "../../hooks/useTTSPlayback"
import { ttsPlayback } from "../../lib/ttsPlayback"
import {
  ArrowSquareOut as ExternalLink,
  ArrowDown,
  Brain as BrainCircuit,
  CheckCircle as CheckCircle2,
  Globe,
  ImageSquare,
  MagnifyingGlass as Search,
  Stack as Layers,
  Video,
  X,
  XCircle,
} from "@phosphor-icons/react"
import type { DeepDiveVideo, Flashcard, HTML5VisualPayload, MCQ, MCQOption, MolecularResolutionCandidate, MolecularResolutionPayload, PaperAcquisitionResponse, PaperAcquisitionStatus, PaperRecommendationCoverage, PaperRecommendationResponse, ProteinResolutionCandidate, ProteinResolutionPayload, ScholarPaper, VisualizationClarificationCandidate, VisualizationClarificationPayload, VisualizationResolutionPayload, VisualLessonPayload } from "../../types"
import { isPaperRecommendationIntent, isVisualizationIntent, isYoutubeDeepDiveIntent, parseSlashCommand, toolNodeId, type ChatCommandId } from "../../lib/chatCommands"
import { VisualDispatch } from "../panel/VisualDispatch"
import { VisualLessonCard } from "../visualization/VisualLessonCard"
import { ChatMarkdown } from "./ChatMarkdown"
import { VoiceComposer, VoiceMicButton } from "../voice/VoiceComposer"
import { MessageTTSControls } from "../voice/MessageTTSControls"
import { TTSVoicePicker, type TTSVoiceSelection } from "../voice/TTSVoicePicker"
import { PaperClarificationBlock } from "./PaperClarificationBlock"

const AUTO_READ_KEY = "researchmate_auto_read_voice_replies"

// Total character count across the active chat's messages at which we warn the student
// that the conversation is getting long. This is what feeds the growing per-turn WS
// payload (ChatTool sends the whole history on every turn) and what gets re-serialized
// into localStorage on every message (interactionStore.ts's updateChatSession) -> left
// unbounded, both eventually blow their respective ceilings (see the CHAT_COMPACT
// websocket event and MAX_PERSISTED_CHAT_SESSIONS in interactionStore.ts).
const CHAT_COMPACT_WARN_CHARS = 50000
// Once dismissed, don't nag again until the conversation grows by this much more.
const CHAT_COMPACT_SNOOZE_CHARS = 20000

function newMessageId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `msg_${Date.now()}_${Math.random().toString(16).slice(2)}`
}

// Render $$display$$, $inline$, \[display\], \(inline\) LaTeX to HTML; leave bad math as-is.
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

interface Props {
  sendEvent: (type: string, data?: Record<string, unknown>) => void
  nodeId: string
  nodeLabel: string
}

const COMMANDS: Array<{
  id: ChatCommandId
  label: string
  hint: string
  icon: ComponentType<{ size?: number }>
}> = [
  { id: "quiz", label: "Quiz", hint: "Generate inline questions from this concept", icon: BrainCircuit },
  { id: "flashcards", label: "Flashcards", hint: "Create open-recall cards in the chat", icon: Layers },
  { id: "papers", label: "Recommend papers", hint: "Run the research-paper recommendation pipeline", icon: Search },
  { id: "visualize", label: "Visualize", hint: "Generate a grounded visual from project context", icon: ImageSquare },
  { id: "youtube", label: "YouTube Deep Dive", hint: "Find videos and transcript-grounded summaries", icon: Video },
]

const SLASH_TEXT: Record<ChatCommandId, string> = {
  quiz: "/quiz ",
  flashcards: "/flashcards ",
  papers: "/papers ",
  visualize: "/visualize ",
  youtube: "/youtube ",
}

function shuffle<T>(arr: T[]): T[] {
  return [...arr].sort(() => Math.random() - 0.5)
}

function papersReplyText(papers: ScholarPaper[]): string {
  if (!papers.length) return "I couldn't find a paper that satisfies all verified constraints."
  if (papers.length > 1) return ""
  const paper = papers[0]
  const authors = paper.authors ? ` by ${paper.authors}` : ""
  const year = paper.year ? ` (${paper.year})` : ""
  return `Here's **${paper.title}**${authors}${year}.`
}

const toolButtonStyle: React.CSSProperties = {
  background: "#1A3557",
  color: "#FAF7F2",
  border: "none",
  borderRadius: 8,
  padding: "8px 14px",
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 700,
}

function InlineText({ text }: { text: string }) {
  return <span dangerouslySetInnerHTML={{ __html: renderMath(text.replace(/\[?chunk\s*\d+\]?/gi, "")) }} />
}

const UNAVAILABLE_PDF_MESSAGE = "No downloadable open-access PDF found."

type RecommendationActionState = "idle" | "adding" | "recovery_required" | PaperAcquisitionStatus

function InlinePaperRecommendations({
  papers,
  projectId,
  assumptions,
  coverage,
}: {
  papers: ScholarPaper[]
  projectId: string | null
  assumptions?: string[]
  coverage?: PaperRecommendationCoverage
}) {
  const [status, setStatus] = useState<Record<string, { state: RecommendationActionState; message?: string }>>({})

  const addPaper = async (paper: ScholarPaper) => {
    if (!projectId || !paper.recommendation_id) return
    setStatus((current) => ({ ...current, [paper.recommendation_id!]: { state: "adding" } }))
    try {
      const res = await fetch(`/chat/recommendations/${paper.recommendation_id}/add-to-project`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId }),
      })
      const body = await res.json().catch(() => null) as PaperAcquisitionResponse | null
      if (body?.project) {
        window.dispatchEvent(new CustomEvent<PaperAcquisitionResponse>("project-paper-added", { detail: body }))
      }
      if (body?.recovery_required || body?.partial) {
        setStatus((current) => ({
          ...current,
          [paper.recommendation_id!]: { state: "recovery_required", message: body.message || "Paper membership changed. Refresh the citation graph to recover." },
        }))
        return
      }
      if (body?.status === "unavailable") {
        setStatus((current) => ({
          ...current,
          [paper.recommendation_id!]: { state: "unavailable", message: UNAVAILABLE_PDF_MESSAGE },
        }))
        return
      }
      if (!res.ok || !body?.ok || body.status === "failed") {
        setStatus((current) => ({
          ...current,
          [paper.recommendation_id!]: { state: "failed", message: body?.message || "Add failed." },
        }))
        return
      }
      if (body.status === "added" || body.status === "already_present") {
        setStatus((current) => ({ ...current, [paper.recommendation_id!]: { state: body.status, message: body.message } }))
      }
    } catch (err) {
      setStatus((current) => ({ ...current, [paper.recommendation_id!]: { state: "failed", message: err instanceof Error ? err.message : "Add failed." } }))
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 280 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <strong style={{ color: "#1A3557", fontSize: 15 }}>Recommended papers</strong>
        <span style={{ color: "#64748B", fontSize: 12, fontFamily: "system-ui, sans-serif" }}>{papers.length} results</span>
      </div>
      {assumptions?.[0] ? <div style={{ color: "#64748B", fontSize: 11, borderLeft: "2px solid #1A3557", paddingLeft: 7 }}>{assumptions[0]}</div> : null}
      {coverage && !coverage.complete && coverage.message ? <div style={{ color: "#8A6519", fontSize: 11 }}>{coverage.message}</div> : null}
      {papers.map((paper, index) => {
        const id = paper.recommendation_id || paper.url || paper.title
        const paperStatus = paper.recommendation_id ? status[paper.recommendation_id] : undefined
        const downloadable = Boolean(paper.arxiv_id || paper.can_acquire || (paper.is_open_access && paper.pdf_url))
        const added = paperStatus?.state === "added" || paperStatus?.state === "already_present"
        const unavailable = paperStatus?.state === "unavailable"
        const recoveryRequired = paperStatus?.state === "recovery_required"
        const disabled = !projectId || !paper.recommendation_id || !downloadable || paperStatus?.state === "adding" || added || unavailable || recoveryRequired
        const actionLabel = paperStatus?.state === "adding"
          ? "Adding…"
          : added
            ? "Added"
            : recoveryRequired
              ? "Refresh required"
            : paperStatus?.state === "failed"
              ? "Retry"
              : "Download"
        const actionTitle = !downloadable || unavailable
          ? UNAVAILABLE_PDF_MESSAGE
          : !projectId
            ? "Select a project before adding papers."
            : undefined
        const groupedByYear = paper.discovery_modes?.includes("hot_domain") && paper.discovery_modes?.includes("hot_by_year")
        const previousYear = index > 0 ? papers[index - 1]?.year_bucket ?? papers[index - 1]?.year : null
        const year = paper.year_bucket ?? paper.year
        return (
          <Fragment key={id}>
          {groupedByYear && year && year !== previousYear ? (
            <div style={{ color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontWeight: 700, fontSize: 14, paddingTop: index ? 6 : 0 }}>{year}</div>
          ) : null}
          <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FFFFFF", padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: "#1A3557", fontWeight: 800, lineHeight: 1.25 }}>{paper.title}</div>
                <div style={{ color: "#64748B", fontSize: 12, marginTop: 3, fontFamily: "system-ui, sans-serif" }}>
                  {paper.authors || "Unknown authors"} {paper.year ? `(${paper.year})` : ""} · {paper.cited_by ?? 0} citations
                </div>
              </div>
              {paper.url ? (
                <a href={paper.url} target="_blank" rel="noopener noreferrer" title="Open source" style={{ color: "#1A3557", paddingTop: 2 }}>
                  <ExternalLink size={16} />
                </a>
              ) : null}
            </div>
            {paper.abstract ? (
              <p style={{ margin: 0, color: "#374151", fontSize: 13, lineHeight: 1.45, fontFamily: "system-ui, sans-serif" }}>
                {paper.abstract.length > 360 ? `${paper.abstract.slice(0, 360)}...` : paper.abstract}
              </p>
            ) : null}
            {paper.why_recommended ? (
              <div style={{ borderLeft: "3px solid #1A3557", paddingLeft: 9, color: "#1A3557", fontSize: 13, lineHeight: 1.4, fontFamily: "system-ui, sans-serif" }}>
                {paper.why_recommended}
              </div>
            ) : null}
            {paper.based_on ? (
              <div style={{ color: "#64748B", fontSize: 12, fontFamily: "system-ui, sans-serif" }}>
                Based on: {paper.based_on}
              </div>
            ) : null}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 2 }}>
              <button
                type="button"
                onClick={() => void addPaper(paper)}
                disabled={disabled}
                title={actionTitle}
                style={{
                  ...toolButtonStyle,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "7px 10px",
                  background: added ? "#1F7A4D" : recoveryRequired ? "#8A6519" : disabled ? "#CBD5E1" : "#1A3557",
                  cursor: disabled ? "not-allowed" : "pointer",
                }}
              >
                <ArrowDown size={14} /> {actionLabel}
              </button>
              {paperStatus ? (
                <span style={{ color: added ? "#1F7A4D" : recoveryRequired ? "#8A6519" : "#64748B", fontSize: 12, fontFamily: "system-ui, sans-serif" }}>
                  {unavailable ? UNAVAILABLE_PDF_MESSAGE : paperStatus.message}
                </span>
              ) : null}
            </div>
          </div>
          </Fragment>
        )
      })}
    </div>
  )
}

function InlineVisualBlock({
  topic,
  requestId,
  visual,
  loading,
}: {
  topic: string
  requestId: string
  visual?: HTML5VisualPayload | null
  loading?: boolean
}) {
  const [stage, setStage] = useState<string>("")

  useEffect(() => {
    if (!loading) {
      setStage("")
      return
    }
    const onProgress = (e: Event) => {
      const detail = (e as CustomEvent).detail as { request_id?: string; stage?: string }
      if (detail?.request_id === requestId && detail?.stage) {
        setStage(detail.stage)
      }
    }
    window.addEventListener("chat-visual-progress", onProgress)
    return () => window.removeEventListener("chat-visual-progress", onProgress)
  }, [loading, requestId])

  if (loading) {
    return (
      <div style={{ minWidth: 260, color: "#4A7FB5", fontFamily: "system-ui, sans-serif", fontSize: 13 }}>
        {stage ? `${stage[0].toUpperCase()}${stage.slice(1)}…` : `Generating visual for ${topic || "selected context"}...`}
      </div>
    )
  }
  if (!visual) {
    return (
      <div style={{ minWidth: 260, color: "#64748B", fontFamily: "system-ui, sans-serif", fontSize: 13 }}>
        No grounded visual was available for {topic || "this context"}.
      </div>
    )
  }
  return (
    <div style={{ minWidth: 300 }}>
      <div style={{ color: "#1A3557", fontWeight: 800, fontSize: 14, marginBottom: 8, fontFamily: "system-ui, sans-serif" }}>
        Visual: {topic}
      </div>
      <VisualDispatch visual={visual} nodeId={requestId} height={260} />
    </div>
  )
}

function InlineYouTubeBlock({
  topic,
  videos,
  activeVideoId,
  summary,
  loading,
  sendEvent,
}: {
  topic: string
  videos?: DeepDiveVideo[]
  activeVideoId?: string
  summary?: { video_id: string; summary: string; key_points?: string[] }
  loading?: boolean
  sendEvent: (type: string, data?: Record<string, unknown>) => void
}) {
  if (loading) {
    return <div style={{ minWidth: 260, color: "#4A7FB5", fontFamily: "system-ui, sans-serif", fontSize: 13 }}>Finding YouTube videos for {topic}...</div>
  }
  if (!videos) {
    return <div style={{ minWidth: 260, color: "#64748B", fontFamily: "system-ui, sans-serif", fontSize: 13 }}>YouTube deep dive is waiting for results.</div>
  }
  if (videos.length === 0) {
    return <div style={{ minWidth: 260, color: "#64748B", fontFamily: "system-ui, sans-serif", fontSize: 13 }}>No videos found for {topic}.</div>
  }
  const active = activeVideoId || videos[0]?.video_id
  return (
    <div style={{ minWidth: 320, display: "flex", flexDirection: "column", gap: 10 }}>
      <strong style={{ color: "#1A3557", fontSize: 15 }}>YouTube Deep Dive: {topic}</strong>
      {active && (
        <div style={{ position: "relative", paddingTop: "56.25%", borderRadius: 8, overflow: "hidden", border: "1px solid #E8E0D5" }}>
          <iframe
            title="chat-deep-dive-video"
            src={`https://www.youtube.com/embed/${active}`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" }}
          />
        </div>
      )}
      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
        {videos.map((video) => (
          <button
            key={video.video_id}
            type="button"
            onClick={() => sendEvent("WIKI_DEEPDIVE_SUMMARIZE", { video_id: video.video_id, term: topic, title: video.title, target: "chat" })}
            style={{ flexShrink: 0, width: 140, border: video.video_id === active ? "2px solid #1A3557" : "1px solid #E8E0D5", borderRadius: 8, padding: 0, background: "#FFFFFF", cursor: "pointer", overflow: "hidden", textAlign: "left" }}
          >
            {video.thumbnail && <img src={video.thumbnail} alt="" style={{ width: "100%", display: "block" }} />}
            <span style={{ display: "block", padding: "4px 6px", fontSize: 11, lineHeight: 1.3, color: "#1A1A2E", fontFamily: "system-ui, sans-serif" }}>
              {video.title.length > 55 ? `${video.title.slice(0, 55)}...` : video.title}
            </span>
          </button>
        ))}
      </div>
      {summary && summary.video_id === active && (
        <div style={{ background: "#F0F5FA", borderLeft: "4px solid #4A7FB5", borderRadius: "0 8px 8px 0", padding: 10, color: "#1A3557", fontSize: 13, lineHeight: 1.5, fontFamily: "'Libre Caslon Text', Georgia, serif" }}>
          <strong style={{ display: "block", marginBottom: 4 }}>Transcript-grounded summary</strong>
          {summary.summary}
          {summary.key_points?.length ? (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {summary.key_points.map((point, index) => <li key={index}>{point}</li>)}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  )
}

function InlineFlashcardBlock({
  topic,
  nodeId,
  cards,
  sendEvent,
}: {
  topic: string
  nodeId: string
  cards: Flashcard[]
  sendEvent: (type: string, data?: Record<string, unknown>) => void
}) {
  const { setBlinkTarget } = useInteractionStore()
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const card = cards[index]

  const grade = (value: number) => {
    sendEvent("FLASHCARD_GRADE", { node_id: nodeId, topic, card_index: index, grade: value })
    setFlipped(false)
    setIndex((i) => i + 1)
  }

  if (!cards.length) {
    return <div style={{ color: "#64748B", fontSize: 13 }}>No flashcards were generated for {topic}.</div>
  }

  if (index >= cards.length) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <strong style={{ color: "#1A3557" }}>Flashcards complete</strong>
        <button onClick={() => { setIndex(0); setFlipped(false) }} style={{ ...toolButtonStyle, alignSelf: "flex-start" }}>Review again</button>
      </div>
    )
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "#64748B", fontSize: 12, fontWeight: 700 }}>
        <span>Flashcards: {topic}</span>
        <span>{index + 1} / {cards.length}</span>
      </div>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        style={{
          width: "100%",
          minHeight: 132,
          background: "#FFFFFF",
          border: `1.5px solid ${flipped ? "#2D6A4F" : "#1A3557"}`,
          borderRadius: 8,
          padding: 22,
          cursor: "pointer",
          color: "#0F172A",
          textAlign: "left",
          fontSize: 16,
          lineHeight: 1.55,
          fontFamily: "var(--font-serif)",
        }}
      >
        <InlineText text={flipped ? card.back : card.front} />
      </button>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
        <span style={{ color: "#64748B", fontSize: 12 }}>{flipped ? "Grade your recall" : "Tap the card to reveal the answer"}</span>
        {flipped && card.source_location && (
          <button onClick={() => setBlinkTarget(card.source_location)} style={{ background: "none", border: "none", color: "#3B82F6", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
            View source
          </button>
        )}
      </div>
      {flipped && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {[
            { label: "Again", value: 1, color: "#ef4444" },
            { label: "Hard", value: 2, color: "#f59e0b" },
            { label: "Good", value: 3, color: "#3b82f6" },
            { label: "Easy", value: 4, color: "#22c55e" },
          ].map((g) => (
            <button key={g.value} onClick={() => grade(g.value)} style={{ ...toolButtonStyle, background: g.color }}>
              {g.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function InlineQuizBlock({
  topic,
  nodeId,
  questions,
  sendEvent,
}: {
  topic: string
  nodeId: string
  questions: MCQ[]
  sendEvent: (type: string, data?: Record<string, unknown>) => void
}) {
  const { setBlinkTarget } = useInteractionStore()
  const [qIndex, setQIndex] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const currentQ = questions[qIndex]
  const shuffledOptions = useMemo<MCQOption[]>(
    () => (currentQ ? shuffle(currentQ.options) : []),
    [qIndex, questions.length]
  )

  if (!questions.length) {
    return <div style={{ color: "#64748B", fontSize: 13 }}>No quiz questions were generated for {topic}.</div>
  }

  if (qIndex >= questions.length) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <strong style={{ color: "#1A3557" }}>Quiz complete</strong>
        <button onClick={() => { setQIndex(0); setSelected(null) }} style={{ ...toolButtonStyle, alignSelf: "flex-start" }}>Retake</button>
      </div>
    )
  }

  const choose = (i: number) => {
    if (selected !== null) return
    setSelected(i)
    const wasCorrect = shuffledOptions[i].is_correct
    const correct = shuffledOptions.find((o) => o.is_correct)?.text ?? ""
    sendEvent("QUIZ_SUBMIT", {
      node_id: nodeId,
      topic,
      question: currentQ.question,
      chosen: shuffledOptions[i].text,
      was_correct: wasCorrect,
      correct,
    })
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "#64748B", fontSize: 12, fontWeight: 700 }}>
        <span>Quiz: {topic}</span>
        <span>{qIndex + 1} / {questions.length}</span>
      </div>
      <h3 style={{ margin: 0, color: "#1A3557", fontSize: 17, lineHeight: 1.45 }}>
        <InlineText text={currentQ.question} />
      </h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {shuffledOptions.map((opt, i) => {
          const isSelected = selected === i
          const isCorrect = opt.is_correct
          let bg = "#FFFFFF"
          let border = "#E8E0D5"
          let color = "#1A1A2E"
          if (selected !== null) {
            if (isCorrect) { bg = "#E6F4ED"; border = "#2D6A4F"; color = "#2D6A4F" }
            else if (isSelected) { bg = "#FEF2E8"; border = "#92400E"; color = "#92400E" }
          }
          return (
            <button
              key={`${qIndex}-${i}`}
              onClick={() => choose(i)}
              style={{
                background: bg,
                color,
                border: `1.5px solid ${border}`,
                borderRadius: 8,
                padding: "11px 13px",
                cursor: selected === null ? "pointer" : "default",
                textAlign: "left",
                fontSize: 14,
                lineHeight: 1.4,
                fontWeight: selected !== null && (isCorrect || isSelected) ? 700 : 500,
              }}
            >
              {selected !== null && isCorrect ? <CheckCircle2 size={15} style={{ marginRight: 6, verticalAlign: "middle" }} /> : null}
              {selected !== null && isSelected && !isCorrect ? <XCircle size={15} style={{ marginRight: 6, verticalAlign: "middle" }} /> : null}
              <InlineText text={opt.text} />
            </button>
          )
        })}
      </div>
      {selected !== null && (
        <div style={{ background: "#EEF3F8", borderRadius: 8, padding: 12, color: "#1A3557", fontSize: 13, lineHeight: 1.45 }}>
          <strong>Explanation:</strong> <InlineText text={currentQ.explanation} />
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
        {currentQ.source_location ? (
          <button onClick={() => setBlinkTarget(currentQ.source_location)} style={{ background: "none", border: "none", color: "#3B82F6", cursor: "pointer", fontSize: 12, fontWeight: 700, padding: 0 }}>
            View source
          </button>
        ) : <span />}
        {selected !== null && (
          <button onClick={() => { setQIndex((q) => q + 1); setSelected(null) }} style={toolButtonStyle}>
            Next
          </button>
        )}
      </div>
    </div>
  )
}

export function ChatTool({ sendEvent, nodeId }: Props) {
  const {
    projectId,
    chatHistory,
    streamingChat,
    chatDraft,
    setChatDraft,
    addChatMessage,
    setChatHistory,
    projectContextEnabled,
    setProjectContextEnabled,
    intention,
    setFlashcards,
    setQuizQuestions,
  } = useProjectStore()
  const { selectionSnippets, selectionText, surroundingContext, selectionImageBase64, selectionDocumentId, selectionRegionId, familiarity, clearSelection } = useContextStore()
  const { chatSessions, activeChatSessionId, setActiveChatSession, addChatSession, updateChatSession, isDemoMode } = useInteractionStore()
  const bottomRef = useRef<HTMLDivElement>(null)
  const [webSearching, setWebSearching] = useState(false)
  const [papersLoading, setPapersLoading] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const voiceOriginRef = useRef(false)
  const [autoReadVoiceReplies, setAutoReadVoiceReplies] = useState(
    () => localStorage.getItem(AUTO_READ_KEY) !== "false",
  )
  const [ttsSelection, setTtsSelection] = useState<TTSVoiceSelection>({ model_id: "pocket-tts", voice_id: "anshuman-normal-custom" })
  const { controller: speech, snapshot: speechState } = useTTSPlayback(sendEvent)
  const [compacting, setCompacting] = useState(false)
  const [compactSnoozedAtChars, setCompactSnoozedAtChars] = useState(0)

  const appendDictation = (text: string) => {
    const transcript = text.trim()
    if (!transcript) return
    voiceOriginRef.current = true
    if (!chatDraft.trim()) setChatDraft(transcript)
    else if (/\s$/.test(chatDraft)) setChatDraft(`${chatDraft}${transcript}`)
    else setChatDraft(`${chatDraft} ${transcript}`)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const dictation = useSpeechInput(sendEvent, "chat", appendDictation, () => ttsPlayback.stop())
  const pendingInlineTool = useRef<{ type: "flashcards" | "quiz"; topic: string; nodeId: string } | null>(null)

  const hasContext = !!selectionText || !!selectionImageBase64
  const hasComposerContext = hasContext
  const chatRate = useTokenRate(streamingChat, !!streamingChat)
  const chatHistoryChars = useMemo(
    () => chatHistory.reduce((sum, msg) => sum + msg.content.length, 0),
    [chatHistory]
  )
  const showCompactBanner = chatHistoryChars > CHAT_COMPACT_WARN_CHARS && chatHistoryChars > compactSnoozedAtChars && !streamingChat
  const commandQuery = chatDraft.trimStart()
  const commandMenuOpen = commandQuery.startsWith("/")
  const filteredCommands = commandMenuOpen
    ? COMMANDS.filter((cmd) => cmd.label.toLowerCase().includes(commandQuery.slice(1).toLowerCase()))
    : []

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [chatHistory, streamingChat])

  useEffect(() => {
    localStorage.setItem(AUTO_READ_KEY, String(autoReadVoiceReplies))
  }, [autoReadVoiceReplies])

  useEffect(() => {
    if (!chatHistory.some((message) => !message.id)) return
    setChatHistory(chatHistory.map((message) => message.id ? message : { ...message, id: newMessageId() }))
  }, [chatHistory, setChatHistory])

  useEffect(() => {
    const highlighted = document.querySelector<HTMLElement>("[data-tts-highlight='true']")
    highlighted?.removeAttribute("data-tts-highlight")
    if (highlighted) highlighted.style.background = ""
    if (!speechState.messageId || !speechState.sentenceText) return
    const containers = Array.from(document.querySelectorAll<HTMLElement>("[data-tts-message-id]"))
    const container = containers.find((element) => element.dataset.ttsMessageId === speechState.messageId)
    if (!container) return
    const needle = speechState.sentenceText.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim()
    const candidates = Array.from(container.querySelectorAll<HTMLElement>("p,li,h1,h2,h3,h4,h5,h6"))
    const match = candidates.find((element) => {
      const haystack = (element.textContent || "").toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim()
      return needle.length > 0 && (haystack.includes(needle) || needle.includes(haystack))
    }) ?? candidates[0]
    if (match) {
      match.dataset.ttsHighlight = "true"
      match.style.background = "#FFF3CD"
    }
    return () => {
      if (match) {
        match.removeAttribute("data-tts-highlight")
        match.style.background = ""
      }
    }
  }, [speechState.messageId, speechState.sentenceIndex, speechState.sentenceText])

  useEffect(() => {
    return useProjectStore.subscribe((state) => {
      if (pendingInlineTool.current?.type === "flashcards" && state.flashcards.length > 0) {
        const pending = pendingInlineTool.current
        pendingInlineTool.current = null
        addChatMessage({
          role: "assistant",
          content: "",
          toolBlock: { type: "flashcards", topic: pending.topic, nodeId: pending.nodeId, cards: state.flashcards },
        })
      }
      if (pendingInlineTool.current?.type === "quiz" && state.quizQuestions.length > 0) {
        const pending = pendingInlineTool.current
        pendingInlineTool.current = null
        addChatMessage({
          role: "assistant",
          content: "",
          toolBlock: { type: "quiz", topic: pending.topic, nodeId: pending.nodeId, questions: state.quizQuestions },
        })
      }
    })
  }, [addChatMessage])

  // Show a transient "searching the web" indicator when the model calls the web_search tool.
  useEffect(() => {
    const onTool = () => setWebSearching(true)
    window.addEventListener("chat-tool", onTool)
    return () => window.removeEventListener("chat-tool", onTool)
  }, [])

  useEffect(() => {
    const onVisualPayload = (e: Event) => {
      const detail = (e as CustomEvent).detail as { request_id?: string; topic?: string; visual?: HTML5VisualPayload | null }
      if (!detail?.request_id) return
      const current = useProjectStore.getState().chatHistory
      setChatHistory(current.map((msg) => {
        if (msg.toolBlock?.type !== "visual" || msg.toolBlock.requestId !== detail.request_id) return msg
        return {
          ...msg,
          toolBlock: {
            type: "visual",
            topic: detail.topic || msg.toolBlock.topic,
            requestId: detail.request_id,
            visual: detail.visual ?? null,
            loading: false,
          },
        }
      }))
    }
    window.addEventListener("chat-visual-payload", onVisualPayload)
    return () => window.removeEventListener("chat-visual-payload", onVisualPayload)
  }, [setChatHistory])

  useEffect(() => {
    const updateBlock = (requestId: string, patch: Record<string, unknown>) => {
      const current = useProjectStore.getState().chatHistory
      setChatHistory(current.map((msg) => {
        if (msg.toolBlock?.type !== "visualization" || msg.toolBlock.requestId !== requestId) return msg
        return { ...msg, toolBlock: { ...msg.toolBlock, ...patch } }
      }))
    }
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent).detail as { request_id?: string; stage?: string; message?: string }
      if (detail.request_id) updateBlock(detail.request_id, { stage: detail.stage, stageMessage: detail.message || detail.stage?.replaceAll("_", " ") })
    }
    const onReady = (event: Event) => {
      const detail = (event as CustomEvent).detail as {
        request_id?: string; topic?: string; result_kind?: "lesson" | "legacy" | "resolution_required" | "clarification_required"; lesson_id?: string
        lesson?: VisualLessonPayload | null; visual?: HTML5VisualPayload | null; resolution?: VisualizationResolutionPayload | null; warning?: string; answer_markdown?: string
      }
      if (!detail.request_id) return
      updateBlock(detail.request_id, {
        status: "ready", topic: detail.topic, resultKind: detail.result_kind, lessonId: detail.lesson_id,
        lesson: detail.lesson ?? null, capability: detail.lesson?.capability, legacyVisual: detail.visual ?? null, resolution: detail.resolution ?? null,
        warning: detail.warning, answerMarkdown: detail.answer_markdown || detail.lesson?.spec.answer_markdown || "", stage: undefined, stageMessage: undefined,
      })
    }
    const onError = (event: Event) => {
      const detail = (event as CustomEvent).detail as { request_id?: string; error?: string; message?: string }
      if (detail.request_id) updateBlock(detail.request_id, { status: "error", error: detail.error || detail.message || "Visualization failed." })
    }
    window.addEventListener("visualization-progress", onProgress)
    window.addEventListener("visualization-ready", onReady)
    window.addEventListener("visualization-error", onError)
    return () => {
      window.removeEventListener("visualization-progress", onProgress)
      window.removeEventListener("visualization-ready", onReady)
      window.removeEventListener("visualization-error", onError)
    }
  }, [setChatHistory])

  const resolveProteinCandidate = (requestId: string, candidate: ProteinResolutionCandidate, resolution: ProteinResolutionPayload) => {
    const current = useProjectStore.getState().chatHistory
    setChatHistory(current.map((msg) => msg.toolBlock?.type === "visualization" && msg.toolBlock.requestId === requestId
      ? { ...msg, toolBlock: { ...msg.toolBlock, status: "loading", stage: "resolving_identity", stageMessage: `Resolving ${candidate.protein_name}`, resultKind: undefined, resolution: null } }
      : msg))
    sendEvent("VISUALIZATION_REQUEST", {
      request_id: requestId,
      prompt: resolution.prompt,
      intention,
      familiarity,
      project_context_enabled: projectContextEnabled,
      resolution_token: resolution.resolution_token,
      resolution_candidate_id: candidate.candidate_id,
    })
  }

  const resolveMolecularCandidate = (requestId: string, candidate: MolecularResolutionCandidate, resolution: MolecularResolutionPayload) => {
    const current = useProjectStore.getState().chatHistory
    setChatHistory(current.map((msg) => msg.toolBlock?.type === "visualization" && msg.toolBlock.requestId === requestId
      ? { ...msg, toolBlock: { ...msg.toolBlock, status: "loading", stage: "resolving_molecular_identity", stageMessage: `Resolving ${candidate.label}`, resultKind: undefined, resolution: null } }
      : msg))
    sendEvent("VISUALIZATION_REQUEST", {
      request_id: requestId,
      prompt: resolution.prompt,
      intention,
      familiarity,
      project_context_enabled: projectContextEnabled,
      resolution_token: resolution.resolution_token,
      resolution_candidate_id: candidate.candidate_id,
    })
  }

  const resolveVisualizationClarification = (requestId: string, candidate: VisualizationClarificationCandidate, resolution: VisualizationClarificationPayload) => {
    const current = useProjectStore.getState().chatHistory
    setChatHistory(current.map((msg) => msg.toolBlock?.type === "visualization" && msg.toolBlock.requestId === requestId
      ? { ...msg, toolBlock: { ...msg.toolBlock, status: "loading", stage: "routing", stageMessage: `Composing ${candidate.label}`, resultKind: undefined, resolution: null } }
      : msg))
    sendEvent("VISUALIZATION_REQUEST", {
      request_id: requestId,
      prompt: resolution.prompt,
      intention,
      familiarity,
      project_context_enabled: projectContextEnabled,
      resolution_token: resolution.resolution_token,
      resolution_candidate_id: candidate.candidate_id,
    })
  }

  const refineVisualizationClarification = (requestId: string, prompt: string) => {
    const current = useProjectStore.getState().chatHistory
    setChatHistory(current.map((msg) => msg.toolBlock?.type === "visualization" && msg.toolBlock.requestId === requestId
      ? { ...msg, toolBlock: { ...msg.toolBlock, status: "loading", topic: prompt, stage: "routing", stageMessage: "Following the refined visualization command", resultKind: undefined, resolution: null } }
      : msg))
    sendEvent("VISUALIZATION_REQUEST", { request_id: requestId, prompt, intention, familiarity, project_context_enabled: projectContextEnabled })
  }

  useEffect(() => {
    const onVideos = (e: Event) => {
      const detail = (e as CustomEvent).detail as { target?: string; term?: string; videos?: DeepDiveVideo[] }
      if (detail.target !== "chat" || !detail.term) return
      const current = useProjectStore.getState().chatHistory
      setChatHistory(current.map((msg) => {
        if (msg.toolBlock?.type !== "youtube" || msg.toolBlock.topic !== detail.term) return msg
        return {
          ...msg,
          toolBlock: {
            ...msg.toolBlock,
            videos: detail.videos ?? [],
            activeVideoId: detail.videos?.[0]?.video_id,
            loading: false,
          },
        }
      }))
    }
    const onSummary = (e: Event) => {
      const detail = (e as CustomEvent).detail as { target?: string; term?: string; video_id?: string; summary?: string; key_points?: string[] }
      if (detail.target !== "chat" || !detail.term || !detail.video_id) return
      const videoId = detail.video_id
      const current = useProjectStore.getState().chatHistory
      setChatHistory(current.map((msg) => {
        if (msg.toolBlock?.type !== "youtube" || msg.toolBlock.topic !== detail.term) return msg
        return {
          ...msg,
          toolBlock: {
            ...msg.toolBlock,
            activeVideoId: videoId,
            summary: { video_id: videoId, summary: detail.summary ?? "", key_points: detail.key_points ?? [] },
          },
        }
      }))
    }
    window.addEventListener("wiki-deepdive-videos", onVideos)
    window.addEventListener("wiki-deepdive-summary", onSummary)
    return () => {
      window.removeEventListener("wiki-deepdive-videos", onVideos)
      window.removeEventListener("wiki-deepdive-summary", onSummary)
    }
  }, [setChatHistory])

  // A backend hiccup (e.g. a transient web-search/LLM failure) no longer kills the
  // connection, but this tool's local "searching" indicator and any in-flight turn
  // still need to be unstuck and the student told what happened.
  useEffect(() => {
    const onError = (e: Event) => {
      const detail = (e as CustomEvent).detail as { event_type?: string; message?: string }
      if (detail?.event_type !== "CHAT_TURN") return
      setWebSearching(false)
      addChatMessage({
        role: "assistant",
        content: `_${detail.message || "Something went wrong -> please try again."}_`,
      })
    }
    window.addEventListener("ws-error", onError)
    return () => window.removeEventListener("ws-error", onError)
  }, [addChatMessage])

  // Clear the indicator once the answer starts streaming or a new message commits.
  useEffect(() => {
    if (streamingChat || chatHistory.length) setWebSearching(false)
  }, [streamingChat, chatHistory.length])

  // Sync to interactionStore when a chat finishes or user sends
  useEffect(() => {
    if (chatHistory.length > 0 && !streamingChat) {
      if (!activeChatSessionId) {
        const newId = Date.now().toString()
        setActiveChatSession(newId)
        addChatSession({
          id: newId,
          title: chatHistory[0].content.slice(0, 30) || "New Chat",
          messages: [...chatHistory],
          createdAt: Date.now(),
          updatedAt: Date.now()
        })
      } else {
        updateChatSession(activeChatSessionId, [...chatHistory])
      }
    }
  }, [chatHistory, streamingChat])

  const send = () => {
    const content = chatDraft.trim()
    if (!content && !selectionText && !selectionImageBase64) return
    const imagePayload = selectionImageBase64
    const slash = parseSlashCommand(content)
    if (slash) {
      runCommand(slash.id, slash.topic, content, false, imagePayload)
      return
    }
    const userMessage = content || `Explain: "${selectionText ? selectionText.slice(0, 120) : "this image"}"`
    const messageId = newMessageId()
    const inputMode = voiceOriginRef.current ? "voice" : "text"
    addChatMessage({
      id: newMessageId(),
      role: "user",
      content: userMessage,
      selectionText: selectionText || undefined,
      selectionImageBase64: imagePayload || undefined,
    })
    setChatDraft("")
    voiceOriginRef.current = false
    if (content && isPaperRecommendationIntent(content)) {
      void requestPapers(content)
      return
    }
    if (content && isYoutubeDeepDiveIntent(content)) {
      requestYoutube(content)
      return
    }
    if (content && isVisualizationIntent(content)) {
      runCommand("visualize", content, content, true, imagePayload)
      return
    }
    const compactHistory = chatHistory.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }))
    sendEvent("CHAT_TURN", {
      message_id: messageId,
      input_mode: inputMode,
      auto_read_reply: autoReadVoiceReplies,
      tts_model_id: ttsSelection.model_id,
      tts_voice_id: ttsSelection.voice_id,
      node_id: nodeId,
      content: content || "",
      intention,
      project_context_enabled: projectContextEnabled,
      selection_text: selectionText || undefined,
      surrounding_context: surroundingContext || undefined,
      selection_snippets: selectionSnippets,
      selection_document_id: selectionDocumentId,
      selection_region_id: selectionRegionId,
      selection_image_base64: imagePayload || undefined,
      history: compactHistory,
    })
  }

  const requestPapers = async (querySeed?: string) => {
    if (!projectId) {
      addChatMessage({
        role: "assistant",
        content: "I need an active project before I can recommend papers.",
      })
      return
    }
    setPapersLoading(true)
    try {
      const res = await fetch("/chat/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: projectId,
          query: querySeed ?? "",
          project_context_enabled: projectContextEnabled,
          selection_text: selectionText || undefined,
        }),
      })
      if (!res.ok) throw new Error("Failed to fetch paper recommendations.")
      const payload = await res.json() as PaperRecommendationResponse
      if (payload.kind === "clarification_required") {
        addChatMessage({
          role: "assistant",
          content: "",
          toolBlock: { type: "paper_clarification", clarification: payload },
        })
        return
      }
      addChatMessage({
        role: "assistant",
        content: papersReplyText(payload.papers),
        toolBlock: payload.papers.length ? {
          type: "paper_recommendations",
          papers: payload.papers,
          assumptions: payload.assumptions,
          coverage: payload.coverage,
        } : undefined,
      })
    } catch (e) {
      console.error(e)
      addChatMessage({ role: "assistant", content: e instanceof Error ? e.message : "Failed to fetch paper recommendations." })
    } finally {
      setPapersLoading(false)
    }
  }

  const answerPaperClarification = async (token: string, answer: string) => {
    if (!projectId) return
    const markClarification = (updates: { loading?: boolean; submittedAnswer?: string; error?: string }) => {
      const current = useProjectStore.getState().chatHistory
      setChatHistory(current.map((message) => message.toolBlock?.type === "paper_clarification" && message.toolBlock.clarification.clarification_token === token
        ? { ...message, toolBlock: { type: "paper_clarification", clarification: { ...message.toolBlock.clarification, ...updates } } }
        : message))
    }
    markClarification({ loading: true, submittedAnswer: answer, error: undefined })
    setPapersLoading(true)
    try {
      const response = await fetch("/chat/recommend/clarify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, clarification_token: token, answer, selection_text: selectionText || undefined }),
      })
      const body = await response.json().catch(() => null) as PaperRecommendationResponse | { detail?: string } | null
      if (!response.ok || !body || !("kind" in body) || body.kind !== "recommendations") {
        throw new Error(body && "detail" in body && body.detail ? body.detail : "Paper clarification could not be resumed.")
      }
      markClarification({ loading: false })
      addChatMessage({
        role: "assistant",
        content: papersReplyText(body.papers),
        toolBlock: body.papers.length ? { type: "paper_recommendations", papers: body.papers, assumptions: body.assumptions, coverage: body.coverage } : undefined,
      })
    } catch (error) {
      markClarification({ loading: false, error: error instanceof Error ? error.message : "Paper clarification failed." })
    } finally {
      setPapersLoading(false)
    }
  }

  const runCommand = (command: ChatCommandId, topic = "", displayContent?: string, skipUserMessage = false, imagePayload = "") => {
    const commandLabel = COMMANDS.find((cmd) => cmd.id === command)?.label ?? command
    if (!skipUserMessage) {
      addChatMessage({ role: "user", content: displayContent || `/${commandLabel}${topic ? ` ${topic}` : ""}` })
    }
    setChatDraft("")

    if (command === "papers") {
      void requestPapers(topic)
      return
    }

    if (command === "visualize") {
      const visualTopic = topic.trim() || selectionText || "attention"
      const requestId = newMessageId()
      addChatMessage({
        role: "assistant",
        content: "",
        toolBlock: { type: "visualization", topic: visualTopic, requestId, status: "loading", stage: "routing", stageMessage: "routing" },
      })
      sendEvent("VISUALIZATION_REQUEST", {
        request_id: requestId,
        prompt: visualTopic,
        intention,
        selection_text: selectionText || undefined,
        surrounding_context: surroundingContext || undefined,
        selection_snippets: selectionSnippets,
        selection_document_id: selectionDocumentId,
        selection_region_id: selectionRegionId,
        selection_image_base64: imagePayload || selectionImageBase64 || undefined,
        active_document_ids: [],
        project_context_enabled: projectContextEnabled,
        familiarity,
      })
      return
    }

    if (command === "youtube") {
      requestYoutube(topic)
      return
    }

    if (command === "flashcards") {
      if (!topic.trim()) {
        addChatMessage({ role: "assistant", content: "Tell me what to make flashcards about, like `/flashcards contrastive learning`." })
        return
      }
      const syntheticNodeId = toolNodeId("flashcards", topic)
      pendingInlineTool.current = { type: "flashcards", topic, nodeId: syntheticNodeId }
      setFlashcards([])
      addChatMessage({ role: "assistant", content: "Generating flashcards..." })
      sendEvent("FLASHCARDS_REQUEST", { node_id: syntheticNodeId, topic, intention, selection_text: selectionText, project_context_enabled: projectContextEnabled })
      return
    }

    if (command === "quiz") {
      if (!topic.trim()) {
        addChatMessage({ role: "assistant", content: "Tell me what to quiz you on, like `/quiz transformer attention`." })
        return
      }
      const syntheticNodeId = toolNodeId("quiz", topic)
      pendingInlineTool.current = { type: "quiz", topic, nodeId: syntheticNodeId }
      setQuizQuestions([])
      addChatMessage({ role: "assistant", content: "Generating a quiz..." })
      sendEvent("QUIZ_REQUEST", { node_id: syntheticNodeId, topic, intention, selection_text: selectionText, project_context_enabled: projectContextEnabled })
      return
    }

  }

  const insertCommand = (cmd: typeof COMMANDS[number]) => {
    setChatDraft(SLASH_TEXT[cmd.id])
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const requestYoutube = (topicSeed: string) => {
    const topic = topicSeed.trim() || selectionText
    if (!topic) {
      addChatMessage({ role: "assistant", content: "Tell me what to search on YouTube, or select some paper context first. Try `/youtube transformer attention`." })
      return
    }
    addChatMessage({
      role: "assistant",
      content: "",
      toolBlock: { type: "youtube", topic, loading: true },
    })
    sendEvent("WIKI_DEEPDIVE_REQUEST", { selection_text: topic, intention, target: "chat" })
  }

  const startNewChat = () => {
    setActiveChatSession(null)
    setChatHistory([])
    setCompactSnoozedAtChars(0)
  }

  const compactContext = () => {
    setCompacting(true)
    sendEvent("CHAT_COMPACT", {
      message_id: newMessageId(),
      history: chatHistory.map((msg) => ({ role: msg.role, content: msg.content })),
    })
  }

  // Backend distills the current history into a short brief, then we drop the verbatim
  // messages and start a fresh session seeded with just that brief -> going forward,
  // updateChatSession only ever re-serializes the small new session, not the original.
  useEffect(() => {
    const onCompacted = (e: Event) => {
      const detail = (e as CustomEvent).detail as { summary?: string }
      setCompacting(false)
      setActiveChatSession(null)
      setCompactSnoozedAtChars(0)
      setChatHistory(detail?.summary ? [{
        id: newMessageId(),
        role: "system",
        content: `Context compacted from the earlier conversation:\n\n${detail.summary}`,
      }] : [])
    }
    window.addEventListener("chat-compacted", onCompacted)
    return () => window.removeEventListener("chat-compacted", onCompacted)
  }, [setActiveChatSession, setChatHistory])

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 0 }}>
      {/* Top Bar for History */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", borderBottom: "1px solid #E8E0D5", flexShrink: 0, background: "#F8F9FA" }}>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={() => {
                startNewChat()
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
                cursor: "pointer",
              }}
            >
              + New Chat
            </button>
          </div>
        {chatSessions.length > 0 && (
          <button
            onClick={() => setHistoryOpen(!historyOpen)}
            style={{
              background: historyOpen ? "#1A3557" : "transparent",
              color: historyOpen ? "white" : "#4A7FB5",
              border: "1px solid",
              borderColor: historyOpen ? "#1A3557" : "#4A7FB5",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            History
          </button>
        )}
      </div>

      {/* History Drawer */}
      {historyOpen && chatSessions.length > 0 && (
        <div style={{ background: "#F8F9FA", borderBottom: "1px solid #E8E0D5", padding: "8px 12px", maxHeight: 150, overflowY: "auto", flexShrink: 0 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.5 }}>Past Chat Sessions</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {chatSessions.map((s, i) => (
              <button
                key={i}
                onClick={() => {
                  setActiveChatSession(s.id);
                  setChatHistory(s.messages);
                  setHistoryOpen(false);
                }}
                style={{
                  background: s.id === activeChatSessionId ? "#EEF3F8" : "white",
                  border: "1px solid #E2E8F0",
                  borderRadius: 4,
                  padding: "6px 10px",
                  fontSize: 13,
                  color: "#1A3557",
                  cursor: "pointer",
                  textAlign: "left",
                  fontWeight: s.id === activeChatSessionId ? 600 : 400,
                }}
              >
                {s.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Message history */}
      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, padding: "12px" }}>
        {chatHistory.length === 0 && !streamingChat && (
          <p style={{ color: "#9CA3AF", fontSize: 14, margin: 0, fontStyle: "italic", textAlign: "center", paddingTop: 24 }}>
            {hasComposerContext
              ? "Ask something about the attached context, or type / for tools."
              : "Ask anything about the project, or type / for tools."}
          </p>
        )}
        {chatHistory.map((msg, i) => {
          const messageId = msg.id ?? `legacy_${i}`
          if (msg.role === "system") {
            return (
              <div
                key={messageId}
                style={{
                  alignSelf: "center",
                  color: "#8A6519",
                  fontSize: 12.5,
                  fontStyle: "italic",
                  fontFamily: "system-ui, sans-serif",
                  textAlign: "center",
                  maxWidth: "90%",
                  padding: "6px 4px",
                }}
              >
                {msg.content}
              </div>
            )
          }
          const activeSpeech = msg.role === "assistant" && speechState.messageId === messageId && speechState.status !== "idle"
          const visualizationRequestId = msg.toolBlock?.type === "visualization" ? msg.toolBlock.requestId : ""
          return (
          <div
            key={messageId}
            data-tts-message-id={msg.role === "assistant" ? messageId : undefined}
            style={{
              alignSelf: msg.role === "user" ? "flex-end" : "flex-start",
              background: msg.role === "user" ? "#EEF3F8" : "#FFFFFF",
              color: "#1A1A2E",
              border: "1px solid #E8E0D5",
              padding: "8px 12px",
              borderRadius: 10,
              width: msg.toolBlock?.type === "visualization" ? "100%" : undefined,
              maxWidth: msg.toolBlock?.type === "visualization" ? "100%" : "85%",
              boxSizing: "border-box",
              fontSize: 14,
              lineHeight: 1.55,
              fontFamily: msg.role === "assistant" ? "'Libre Caslon Text', Georgia, serif" : "system-ui, sans-serif",
            }}
          >
            {(msg.selectionImageBase64 || msg.selectionText) && (
              <div style={{ marginBottom: 8, padding: 8, background: "#FFFFFF", borderRadius: 6, border: "1px solid #E2E8F0" }}>
                {msg.selectionImageBase64 && (
                  <img
                    src={`data:image/png;base64,${msg.selectionImageBase64}`}
                    alt="Context"
                    style={{ maxWidth: "100%", maxHeight: 200, objectFit: "contain", borderRadius: 4, display: "block", marginBottom: msg.selectionText ? 8 : 0 }}
                  />
                )}
                {msg.selectionText && (
                  <div style={{ fontSize: 12, color: "#4A7FB5", fontStyle: "italic", borderLeft: "2px solid #4A7FB5", paddingLeft: 8 }}>
                    "<GrowText text={`${msg.selectionText.slice(0, 150)}${msg.selectionText.length > 150 ? "..." : ""}`} />"
                  </div>
                )}
              </div>
            )}
            {msg.attachments?.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: msg.content ? 8 : 0 }}>
                {msg.attachments.map((attachment, ai) => (
                  <div key={`${attachment.name}-${ai}`} style={{ border: "1px solid #E2E8F0", borderRadius: 6, padding: 8, background: "#FFFFFF" }}>
                    {attachment.imageBase64 ? (
                      <img
                        src={`data:${attachment.type};base64,${attachment.imageBase64}`}
                        alt={attachment.name}
                        style={{ maxWidth: "100%", maxHeight: 180, objectFit: "contain", display: "block", marginBottom: 6, borderRadius: 4 }}
                      />
                    ) : null}
                    <div style={{ fontSize: 12, color: "#4A5568", fontFamily: "system-ui, sans-serif" }}>
                      {attachment.name}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {msg.toolBlock?.type === "flashcards" ? (
              <InlineFlashcardBlock
                topic={msg.toolBlock.topic}
                nodeId={msg.toolBlock.nodeId}
                cards={msg.toolBlock.cards}
                sendEvent={sendEvent}
              />
            ) : msg.toolBlock?.type === "quiz" ? (
              <InlineQuizBlock
                topic={msg.toolBlock.topic}
                nodeId={msg.toolBlock.nodeId}
                questions={msg.toolBlock.questions}
                sendEvent={sendEvent}
              />
            ) : msg.toolBlock?.type === "paper_recommendations" ? (
              <InlinePaperRecommendations
                papers={msg.toolBlock.papers}
                projectId={projectId}
                assumptions={msg.toolBlock.assumptions}
                coverage={msg.toolBlock.coverage}
              />
            ) : msg.toolBlock?.type === "paper_clarification" ? (
              <PaperClarificationBlock
                clarification={msg.toolBlock.clarification}
                onSubmit={(answer) => {
                  const block = msg.toolBlock
                  if (block?.type === "paper_clarification") void answerPaperClarification(block.clarification.clarification_token, answer)
                }}
              />
            ) : msg.toolBlock?.type === "visual" ? (
              <InlineVisualBlock
                topic={msg.toolBlock.topic}
                requestId={msg.toolBlock.requestId}
                visual={msg.toolBlock.visual}
                loading={msg.toolBlock.loading}
              />
            ) : msg.toolBlock?.type === "visualization" ? (
              <VisualLessonCard
                projectId={projectId}
                requestId={visualizationRequestId}
                lessonId={msg.toolBlock.lessonId}
                lesson={msg.toolBlock.lesson}
                legacyVisual={msg.toolBlock.legacyVisual}
                legacyRepairCount={msg.toolBlock.legacyRepairCount}
                resultKind={msg.toolBlock.resultKind}
                status={msg.toolBlock.status}
                stageMessage={msg.toolBlock.stageMessage}
                warning={msg.toolBlock.warning}
                answerMarkdown={msg.toolBlock.answerMarkdown}
                error={msg.toolBlock.error}
                resolution={msg.toolBlock.resolution}
                onResolveProtein={(candidate, resolution) => resolveProteinCandidate(visualizationRequestId, candidate, resolution)}
                onResolveMolecular={(candidate, resolution) => resolveMolecularCandidate(visualizationRequestId, candidate, resolution)}
                onResolveClarification={(candidate, resolution) => resolveVisualizationClarification(visualizationRequestId, candidate, resolution)}
                onRefineClarification={(text) => refineVisualizationClarification(visualizationRequestId, text)}
                onLegacyVisualChange={(visual, repairCount) => {
                  const current = useProjectStore.getState().chatHistory
                  setChatHistory(current.map((entry) => entry.toolBlock?.type === "visualization" && entry.toolBlock.requestId === visualizationRequestId
                    ? { ...entry, toolBlock: { ...entry.toolBlock, legacyVisual: visual, legacyRepairCount: repairCount } }
                    : entry))
                }}
              />
            ) : msg.toolBlock?.type === "youtube" ? (
              <InlineYouTubeBlock
                topic={msg.toolBlock.topic}
                videos={msg.toolBlock.videos}
                activeVideoId={msg.toolBlock.activeVideoId}
                summary={msg.toolBlock.summary}
                loading={msg.toolBlock.loading}
                sendEvent={sendEvent}
              />
            ) : msg.role === "assistant" ? <ChatMarkdown text={msg.content} /> : msg.content}
            {msg.role === "assistant" && msg.content.trim() ? (
              <MessageTTSControls
                active={activeSpeech}
                paused={activeSpeech && speechState.status === "paused"}
                speed={speechState.speed}
                disabled={isDemoMode}
                onStart={() => sendEvent("TTS_START", {
                  message_id: messageId,
                  text: msg.content,
                  model_id: ttsSelection.model_id,
                  voice_id: ttsSelection.voice_id,
                })}
                onTogglePause={() => { void speech.togglePause() }}
                onStop={() => speech.stop()}
                onSpeed={(speed) => speech.setSpeed(speed)}
              />
            ) : null}
          </div>
          )
        })}
        {webSearching && !streamingChat && (
          <div style={{
            alignSelf: "flex-start",
            color: "#4A7FB5",
            fontSize: 13,
            fontStyle: "italic",
            fontFamily: "system-ui, sans-serif",
            padding: "4px 6px",
          }}>
            <Globe size={14} style={{ marginRight: 6 }} /> Searching the web…
          </div>
        )}
        {streamingChat && (
          <div style={{
            alignSelf: "flex-start",
            background: "#FFFFFF",
            color: "#1A1A2E",
            border: "1px solid #E8E0D5",
            padding: "8px 12px",
            borderRadius: 10,
            maxWidth: "85%",
            fontSize: 14,
            lineHeight: 1.55,
            fontFamily: "'Libre Caslon Text', Georgia, serif",
          }}>
            <ChatMarkdown text={streamingChat} />
            <span style={{ display: "inline-block", width: 8, height: 14, background: "#1A3557", marginLeft: 2, animation: "blink 1s step-end infinite", verticalAlign: "middle" }} />
            {chatRate > 0 && <span className="ts-badge">{chatRate} t/s</span>}
          </div>
        )}
        {papersLoading && (
          <div style={{
            alignSelf: "flex-start",
            color: "#4A7FB5",
            fontSize: 13,
            fontStyle: "italic",
            fontFamily: "system-ui, sans-serif",
            padding: "4px 6px",
          }}>
            <Search size={14} style={{ marginRight: 6 }} /> Finding research papers...
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {(showCompactBanner || compacting) && (
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "8px 12px",
          borderTop: "1px solid #E8E0D5",
          background: "#FEF9F0",
          flexShrink: 0,
        }}>
          <span style={{ color: "#8A6519", fontSize: 12.5, fontFamily: "system-ui, sans-serif" }}>
            {compacting ? "Compacting the conversation…" : "This conversation is getting long."}
          </span>
          {!compacting && (
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button
                onClick={() => setCompactSnoozedAtChars(chatHistoryChars + CHAT_COMPACT_SNOOZE_CHARS)}
                style={{ background: "none", border: "none", color: "#8A6519", cursor: "pointer", fontSize: 12, padding: "4px 6px" }}
              >
                Not now
              </button>
              <button onClick={startNewChat} style={{ ...toolButtonStyle, background: "#FFFFFF", color: "#1A3557", border: "1px solid #1A3557", padding: "5px 10px" }}>
                New chat
              </button>
              <button onClick={compactContext} style={{ ...toolButtonStyle, padding: "5px 10px" }}>
                Compact context
              </button>
            </div>
          )}
        </div>
      )}

      {/* Input area -> context chip sits above the textarea, inside the input block */}
      <div style={{ borderTop: "1px solid #E8E0D5", flexShrink: 0 }}>
        {hasComposerContext && (
          <div style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            padding: "8px 12px 0",
          }}>
            <span style={{ color: "#9CA3AF", fontSize: 14, marginTop: 1, flexShrink: 0 }}>↳</span>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
              {selectionText && (
                <p style={{
                  margin: 0,
                  fontSize: 14.5,
                  color: "#4A7FB5",
                  lineHeight: 1.4,
                  fontFamily: "'Libre Caslon Text', Georgia, serif",
                  overflow: "hidden",
                  display: "-webkit-box",
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: "vertical",
                }}>
                  "{selectionText.length > 280 ? selectionText.slice(0, 280) + "…" : selectionText}"
                </p>
              )}
              {selectionImageBase64 && (
                <img
                  src={`data:image/png;base64,${selectionImageBase64}`}
                  alt="Selection context"
                  style={{ maxHeight: 300, maxWidth: "100%", objectFit: "contain", borderRadius: 4, border: "1px solid #E8E0D5" }}
                />
              )}
            </div>
            <button
              onClick={() => {
                clearSelection()
              }}
              title="Clear context"
              style={{ background: "none", border: "none", cursor: "pointer", color: "#9CA3AF", fontSize: 16, padding: 0, lineHeight: 1, flexShrink: 0 }}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <VoiceComposer voice={dictation} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 12px 0", gap: 10 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, color: "#64748B", fontSize: 11, fontFamily: "system-ui, sans-serif" }}>
            <input type="checkbox" checked={autoReadVoiceReplies} onChange={(event) => setAutoReadVoiceReplies(event.target.checked)} />
            Auto-read voice replies
          </label>
          <label title="When off, Research Mate does not search uploaded papers or project memory. Explicit text and images you attach are still included." style={{ display: "flex", alignItems: "center", gap: 6, color: "#1A3557", fontSize: 11, fontWeight: 650, fontFamily: "system-ui, sans-serif" }}>
            <input type="checkbox" checked={projectContextEnabled} onChange={(event) => setProjectContextEnabled(event.target.checked)} />
            Project context
          </label>
          {!isDemoMode && <TTSVoicePicker selection={ttsSelection} onChange={setTtsSelection} />}
        </div>
        <div style={{ padding: "8px 12px", display: "flex", gap: 8, position: "relative" }}>
          {commandMenuOpen && filteredCommands.length > 0 && (
            <div style={{
              position: "absolute",
              left: 12,
              right: 84,
              bottom: "calc(100% - 2px)",
              background: "#FFFFFF",
              border: "1px solid #E8E0D5",
              boxShadow: "0 12px 28px rgba(26, 53, 87, 0.14)",
              borderRadius: 8,
              padding: 6,
              zIndex: 20,
            }}>
              {filteredCommands.map((cmd) => {
                const Icon = cmd.icon
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      insertCommand(cmd)
                    }}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "8px 10px",
                      border: "none",
                      background: "transparent",
                      borderRadius: 6,
                      color: "#1A3557",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "#F5F0E8" }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "transparent" }}
                  >
                    <span style={{
                      width: 26,
                      height: 26,
                      borderRadius: 6,
                      background: "#EEF3F8",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}>
                      <Icon size={15} />
                    </span>
                    <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 700 }}>{cmd.label}</span>
                      <span style={{ fontSize: 12, color: "#64748B", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{cmd.hint}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          <textarea
            ref={textareaRef}
            value={chatDraft}
            onChange={(e) => {
              setChatDraft(e.target.value)
              if (!e.target.value.trim()) voiceOriginRef.current = false
            }}
            onKeyDown={(e) => {
              if (commandMenuOpen && e.key === "Escape") {
                e.preventDefault()
                setChatDraft("")
                return
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                if (commandMenuOpen && filteredCommands[0]) insertCommand(filteredCommands[0])
                else send()
              }
            }}
            placeholder={hasComposerContext ? "Ask about this context, or type / for tools" : "Ask about the project, or type / for tools"}
            rows={2}
            style={{
              flex: 1,
              background: "#FAF7F2",
              color: "#1A1A2E",
              border: "1px solid #E8E0D5",
              borderRadius: 8,
              padding: "8px 10px",
              fontSize: 14,
              resize: "none",
              outline: "none",
              fontFamily: "system-ui, sans-serif",
            }}
          />
          <VoiceMicButton voice={dictation} demoDisabledTitle={isDemoMode ? "Voice pipeline is disabled in demo" : undefined} />
          <button
            onClick={send}
            style={{
              background: "#1A3557",
              color: "#FAF7F2",
              border: "none",
              borderRadius: 8,
              padding: "0 16px",
              cursor: "pointer",
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            Send
          </button>
        </div>
      </div>
    </div>
  )
}
