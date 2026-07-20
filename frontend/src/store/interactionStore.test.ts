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
})
