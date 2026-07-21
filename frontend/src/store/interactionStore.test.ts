import { beforeEach, describe, expect, it } from "vitest"
import { useInteractionStore } from "./interactionStore"

describe("visual lesson chat persistence", () => {
  beforeEach(() => {
    localStorage.clear()
    useInteractionStore.getState().resetDocument()
  })

  it("persists the lesson id and summary metadata but strips the compiled payload", () => {
    const session = { id: "chat-1", messages: [], createdAt: Date.now() }
    useInteractionStore.getState().addChatSession(session)
    useInteractionStore.getState().updateChatSession("chat-1", [{
      role: "assistant",
      content: "",
      toolBlock: {
        type: "visualization",
        topic: "attention",
        requestId: "request-1",
        status: "ready",
        resultKind: "lesson",
        lessonId: "a".repeat(64),
        lesson: { spec: { title: "Attention" }, compiled: { branches: [] } } as never,
      },
    }])

    const stored = JSON.parse(localStorage.getItem("studybuddy_chat_sessions") || "[]")
    const block = stored[0].messages[0].toolBlock
    expect(block.lessonId).toBe("a".repeat(64))
    expect(block.topic).toBe("attention")
    expect(block.lesson).toBeUndefined()
  })

  it("caps persisted chat sessions so decades of '+ New Chat' clicks can't alone exhaust the quota", () => {
    for (let i = 0; i < 25; i++) {
      useInteractionStore.getState().addChatSession({ id: `chat-${i}`, messages: [], createdAt: i })
    }

    const sessions = useInteractionStore.getState().chatSessions
    expect(sessions).toHaveLength(20)
    // Oldest sessions are evicted first; the most recent one is always kept.
    expect(sessions[0].id).toBe("chat-5")
    expect(sessions[sessions.length - 1].id).toBe("chat-24")

    const stored = JSON.parse(localStorage.getItem("studybuddy_chat_sessions") || "[]")
    expect(stored).toHaveLength(20)
  })
})
