import { useCallback, useEffect, useRef } from "react"
import { useGraphStore } from "../store/graphStore"
import { useProjectStore } from "../store/projectStore"
import type { Flashcard, MCQ, NodeData, WSMessage } from "../types"
import { ttsPlayback } from "../lib/ttsPlayback"

// Electron prod: file:// → direct localhost. Web demo: VITE_API_URL → Railway. Dev: Vite proxy.
const _API_URL = import.meta.env.VITE_API_URL as string | undefined
const WS_BASE = window.location.protocol === "file:"
  ? "ws://127.0.0.1:8765"
  : _API_URL
    ? _API_URL.replace(/^http/, "ws")
    : `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}`

export function useWebSocket(projectId: string | null) {
  const ws = useRef<WebSocket | null>(null)
  const pending = useRef<string[]>([])
  const { addNode, addEdge, setAssessment, replaceGraphData } = useGraphStore()
  const {
    setLesson,
    setVisual,
    setFlashcards,
    setQuizQuestions,
    appendLessonToken,
    commitLesson,
    appendChatToken,
    commitChatResponse,
    appendStudyBuddyToken,
    commitStudyBuddyResponse,
  } = useProjectStore()

  const sendEvent = useCallback(
    (type: string, data: Record<string, unknown> = {}) => {
      const payload = JSON.stringify({ type, data })
      if (type === "CHAT_TURN" || type === "CONTEXT_CARD_REQUEST") {
        console.info("[ws] send", type, {
          payloadBytes: payload.length,
          selectionLength: typeof data.selection_text === "string" ? data.selection_text.length : 0,
          hasImage: Boolean(data.selection_image_base64),
          readyState: ws.current?.readyState,
        })
      }
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(payload)
      } else {
        // Socket not open yet -> buffer and flush on open (avoids dropping BUILD_GRAPH).
        pending.current.push(payload)
      }
    },
    []
  )

  useEffect(() => {
    if (!projectId) return

    let closedByCleanup = false
    let reconnectTimer: number | undefined

    const connect = () => {
      const socket = new WebSocket(`${WS_BASE}/ws/${projectId}`)
      ws.current = socket

      socket.onopen = () => {
        while (pending.current.length > 0 && socket.readyState === WebSocket.OPEN) {
          const msg = pending.current.shift()
          if (msg) socket.send(msg)
        }
      }

      socket.onerror = (event) => {
        console.error("[ws] error", event)
        window.dispatchEvent(new CustomEvent("ws-error", {
          detail: { event_type: "socket", message: "ResearchMate connection had a transient error. Reconnecting..." },
        }))
      }

      socket.onclose = (event) => {
        console.warn("[ws] closed", { code: event.code, reason: event.reason, wasClean: event.wasClean })
        if (ws.current === socket) ws.current = null
        if (closedByCleanup) return
        window.dispatchEvent(new CustomEvent("ws-error", {
          detail: { event_type: "socket", message: "ResearchMate connection closed. Reconnecting..." },
        }))
        reconnectTimer = window.setTimeout(connect, 700)
      }

      socket.onmessage = (event) => {
        let msg: WSMessage
        try {
          msg = JSON.parse(event.data)
        } catch {
          window.dispatchEvent(new CustomEvent("ws-error", {
            detail: { event_type: "socket", message: "Received an unreadable backend message." },
          }))
          return
        }

        switch (msg.type) {
        case "LESSON_TOKEN":
          appendLessonToken((msg.data as { token: string }).token)
          break
        case "LESSON_DONE": {
          const payload = msg.data as { visual_suggestion: string; web_sources?: { title: string; url: string }[] }
          commitLesson(payload.visual_suggestion ?? "canvas", payload.web_sources)
          break
        }
        case "LESSON_PAYLOAD":
          setLesson(msg.data as unknown as Parameters<typeof setLesson>[0])
          break
        case "VISUAL_PAYLOAD":
          setVisual(msg.data as unknown as Parameters<typeof setVisual>[0])
          break
        case "FLASHCARDS_READY": {
          const payload = msg.data as { cards: Flashcard[] }
          setFlashcards(payload.cards)
          break
        }
        case "QUIZ_READY": {
          const payload = msg.data as { questions: MCQ[] }
          setQuizQuestions(payload.questions)
          break
        }
        case "CHAT_TOKEN":
          appendChatToken((msg.data as { token: string }).token)
          break
        case "CHAT_TOOL":
          window.dispatchEvent(new CustomEvent("chat-tool", { detail: msg.data }))
          break
        case "CHAT_DONE":
          commitChatResponse((msg.data as { message_id?: string }).message_id)
          break
        case "TTS_START":
          ttsPlayback.handleStart(msg.data as unknown as Parameters<typeof ttsPlayback.handleStart>[0])
          break
        case "TTS_CHUNK":
          ttsPlayback.handleChunk(msg.data as unknown as Parameters<typeof ttsPlayback.handleChunk>[0])
          break
        case "TTS_DONE": {
          const payload = msg.data as { generation_id: string }
          ttsPlayback.handleDone(payload.generation_id)
          break
        }
        case "TTS_ERROR": {
          const payload = msg.data as { generation_id: string; message?: string }
          ttsPlayback.handleError(payload.generation_id, payload.message || "Speech playback failed.")
          break
        }
        case "STUDY_BUDDY_TOKEN":
          appendStudyBuddyToken((msg.data as { token: string }).token)
          break
        case "STUDY_BUDDY_DONE":
          commitStudyBuddyResponse()
          break
        case "STUDY_BUDDY_TRANSCRIBED":
          window.dispatchEvent(new CustomEvent("study-buddy-transcribed", { detail: { text: (msg.data as { text: string }).text } }))
          break
        case "TRANSCRIBED":
          window.dispatchEvent(new CustomEvent("transcribed", { detail: msg.data }))
          break
        case "GRAPH_NODE_ADDED":
          addNode(msg.data as unknown as NodeData)
          break
        case "GRAPH_EDGE_ADDED": {
          const e = msg.data as { source: string; target: string; relationship?: string }
          addEdge(e.source, e.target, e.relationship)
          break
        }
        case "GRAPH_CLEANUP_DONE": {
          const payload = msg.data as { nodes: NodeData[]; edges: { source: string; target: string; relationship?: string }[] }
          replaceGraphData(payload.nodes, payload.edges)
          break
        }
        case "GRAPH_BUILD_DONE":
          window.dispatchEvent(new CustomEvent("graph-build-done", { detail: msg.data }))
          break
        case "NODE_ASSESSMENT":
          setAssessment(msg.data as unknown as Parameters<typeof setAssessment>[0])
          window.dispatchEvent(new CustomEvent("node-assessment", { detail: msg.data }))
          break
        case "EVALUATION_DONE":
          window.dispatchEvent(new CustomEvent("evaluation-done", { detail: msg.data }))
          break
        case "CITATION_GRAPH_READY":
          window.dispatchEvent(new CustomEvent("citation-graph-ready", { detail: msg.data }))
          break
        case "QUIZ_FEEDBACK":
          // Handled inside QuizTool via projectStore
          break
        case "SESSION_COMPLETE":
          // Handled in StudyPage
          window.dispatchEvent(new CustomEvent("session-complete", { detail: msg.data }))
          break
        case "WIKI_DEEPDIVE_VIDEOS":
          window.dispatchEvent(new CustomEvent("wiki-deepdive-videos", { detail: msg.data }))
          break
        case "WIKI_DEEPDIVE_SUMMARY":
          window.dispatchEvent(new CustomEvent("wiki-deepdive-summary", { detail: msg.data }))
          break
        case "WIKI_TOKEN":
          window.dispatchEvent(new CustomEvent("wiki-token", { detail: { token: msg.data.token } }))
          break
        case "WIKI_PAGE":
          window.dispatchEvent(new CustomEvent("wiki-page", { detail: msg.data }))
          break
        case "WIKI_DONE":
          window.dispatchEvent(new CustomEvent("wiki-done", {}))
          break
        case "WIKI_FURTHER_READING":
          window.dispatchEvent(new CustomEvent("wiki-further-reading", { detail: msg.data }))
          break
        case "CHAT_VISUAL_PAYLOAD":
          window.dispatchEvent(new CustomEvent("chat-visual-payload", { detail: msg.data }))
          break
        case "CHAT_VISUAL_PROGRESS":
          window.dispatchEvent(new CustomEvent("chat-visual-progress", { detail: msg.data }))
          break
        case "VISUALIZATION_PROGRESS":
          window.dispatchEvent(new CustomEvent("visualization-progress", { detail: msg.data }))
          break
        case "VISUALIZATION_READY":
          window.dispatchEvent(new CustomEvent("visualization-ready", { detail: msg.data }))
          break
        case "VISUALIZATION_ERROR":
          window.dispatchEvent(new CustomEvent("visualization-error", { detail: msg.data }))
          break
        case "REPORT_PROGRESS":
          window.dispatchEvent(new CustomEvent("report-progress", { detail: msg.data }))
          break
        case "REPORT_TOKEN":
          window.dispatchEvent(new CustomEvent("report-token", { detail: msg.data }))
          break
        case "REPORT_DONE":
          window.dispatchEvent(new CustomEvent("report-done", { detail: msg.data }))
          break
        case "REPORT_SECTION_VISUAL":
          window.dispatchEvent(new CustomEvent("report-section-visual", { detail: msg.data }))
          break
        case "ERROR":
          window.dispatchEvent(new CustomEvent("ws-error", { detail: msg.data }))
          break
        }
      }
    }

    connect()

    return () => {
      closedByCleanup = true
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
      ws.current?.close()
      ws.current = null
    }
  }, [projectId])

  return { sendEvent }
}
