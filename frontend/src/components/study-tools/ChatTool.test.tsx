import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ChatTool } from "./ChatTool"
import { useProjectStore } from "../../store/projectStore"
import { useInteractionStore } from "../../store/interactionStore"
import { useContextStore } from "../../store/contextStore"
import * as speechInput from "../../hooks/useSpeechInput"
import { ttsPlayback } from "../../lib/ttsPlayback"

function userMessages(content: string) {
  return useProjectStore.getState().chatHistory.filter((m) => m.role === "user" && m.content === content)
}

const PLACEHOLDER = "Ask about the project, or type / for tools"

// jsdom does not implement scrollIntoView; ChatTool calls it in an effect on every
// chatHistory/streamingChat change to keep the message list pinned to the bottom.
Element.prototype.scrollIntoView = vi.fn()

function renderChatTool(sendEvent = vi.fn()) {
  render(<ChatTool sendEvent={sendEvent} nodeId="n1" nodeLabel="Node Label" />)
  return { sendEvent }
}

describe("ChatTool", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useProjectStore.getState().reset()
    useInteractionStore.getState().resetDocument()
    useContextStore.getState().clearSelection()
  })

  it("clicking a dropdown command fills the draft and focuses the textarea without sending", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/" } })
    const visualizeItem = screen.getByText("Visualize").closest("button")
    expect(visualizeItem).toBeTruthy()
    fireEvent.mouseDown(visualizeItem!)

    expect(textarea.value).toBe("/visualize ")
    expect(sendEvent).not.toHaveBeenCalled()
  })

  it("pressing Enter while the command menu is open fills the draft and focuses the textarea without sending", async () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/vis" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    expect(textarea.value).toBe("/visualize ")
    expect(sendEvent).not.toHaveBeenCalled()
    await waitFor(() => expect(document.activeElement).toBe(textarea))
  })

  it("/visualize with no topic falls back to attention and still sends the request", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    // Bypass the dropdown-menu Enter interception by sending directly, the way the
    // Send button does (a bare "/visualize" with no topic, no trailing space).
    fireEvent.change(textarea, { target: { value: "/visualize" } })
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).toHaveBeenCalledWith(
      "VISUALIZATION_REQUEST",
      expect.objectContaining({ prompt: "attention" })
    )
  })

  it("routes a natural-language visualization request through VISUALIZATION_REQUEST, not CHAT_TURN", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "show me a chart of momentum" } })
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).toHaveBeenCalledWith(
      "VISUALIZATION_REQUEST",
      expect.objectContaining({ prompt: "show me a chart of momentum" })
    )
    expect(sendEvent).not.toHaveBeenCalledWith("CHAT_TURN", expect.anything())
    // Regression: send() already adds the user message itself before routing into
    // runCommand("visualize", ...); runCommand must not add it a second time.
    expect(userMessages("show me a chart of momentum")).toHaveLength(1)
  })

  it("typing /visualize <topic> directly and sending adds exactly one user message", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/visualize pendulum period vs length" } })
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).toHaveBeenCalledWith(
      "VISUALIZATION_REQUEST",
      expect.objectContaining({ prompt: "pendulum period vs length" })
    )
    expect(userMessages("/visualize pendulum period vs length")).toHaveLength(1)
  })

  it("clicking the Visualize dropdown item, typing a topic, then sending adds exactly one user message", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/" } })
    const visualizeItem = screen.getByText("Visualize").closest("button")
    fireEvent.mouseDown(visualizeItem!)
    expect(textarea.value).toBe("/visualize ")

    fireEvent.change(textarea, { target: { value: "/visualize orbital mechanics" } })
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).toHaveBeenCalledWith(
      "VISUALIZATION_REQUEST",
      expect.objectContaining({ prompt: "orbital mechanics" })
    )
    expect(userMessages("/visualize orbital mechanics")).toHaveLength(1)
  })

  it("does not show a file-picker control in the chat composer", () => {
    renderChatTool()

    expect(screen.queryByTitle("Attach file or image")).toBeNull()
  })

  it("forwards the full selected context and assigns a fresh UUID to every request", () => {
    const { sendEvent } = renderChatTool()
    useContextStore.getState().setSelection(
      [{ page_number: 7, text: "QK transpose", boxes: [{ page: 7, x: 0.1, y: 0.2, w: 0.3, h: 0.1 }] }],
      "QK transpose",
      "Scaled dot-product attention surrounding paragraph",
      "image-bytes",
    )
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/visualize attention" } })
    fireEvent.click(screen.getByText("Send"))
    fireEvent.change(textarea, { target: { value: "/visualize causal attention" } })
    fireEvent.click(screen.getByText("Send"))

    const requests = sendEvent.mock.calls.filter(([type]) => type === "VISUALIZATION_REQUEST")
    expect(requests).toHaveLength(2)
    expect(requests[0][1]).toEqual(expect.objectContaining({
      selection_text: "QK transpose",
      surrounding_context: "Scaled dot-product attention surrounding paragraph",
      selection_image_base64: "image-bytes",
      selection_snippets: expect.arrayContaining([expect.objectContaining({ page_number: 7 })]),
    }))
    expect(requests[0][1].request_id).not.toBe(requests[1][1].request_id)
  })

  it("enables dictation through the reusable speech input boundary", () => {
    const toggleRecording = vi.fn()
    vi.spyOn(speechInput, "useSpeechInput").mockReturnValue({
      recording: false,
      transcribing: false,
      error: null,
      isAvailable: true,
      loading: false,
      toggleRecording,
    })

    renderChatTool()
    fireEvent.click(screen.getByTitle("Start voice dictation"))

    expect(toggleRecording).toHaveBeenCalledOnce()
  })

  it("appends dictated text to the draft without sending", () => {
    let onTranscript: (text: string) => void = () => {}
    vi.spyOn(speechInput, "useSpeechInput").mockImplementation((_sendEvent, _target, onText) => {
      onTranscript = onText
      return {
        recording: false,
        transcribing: false,
        error: null,
        isAvailable: true,
        loading: false,
        toggleRecording: vi.fn(),
      }
    })
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "Explain entropy" } })
    fireEvent.focus(textarea)
    fireEvent.keyDown(textarea, { key: "End" })

    act(() => {
      onTranscript("using a simple analogy")
    })

    expect(textarea.value).toBe("Explain entropy using a simple analogy")
    expect(sendEvent).not.toHaveBeenCalled()
  })

  it("marks a reviewed dictated message as voice-originated for auto-read", () => {
    let onTranscript: (text: string) => void = () => {}
    vi.spyOn(speechInput, "useSpeechInput").mockImplementation((_sendEvent, _target, onText) => {
      onTranscript = onText
      return {
        recording: false,
        transcribing: false,
        error: null,
        isAvailable: true,
        loading: false,
        toggleRecording: vi.fn(),
      }
    })
    const { sendEvent } = renderChatTool()

    act(() => onTranscript("Explain entropy"))
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).toHaveBeenCalledWith("CHAT_TURN", expect.objectContaining({
      input_mode: "voice",
      auto_read_reply: true,
      message_id: expect.any(String),
    }))
  })

  it("stops active speech before the microphone starts", () => {
    let beforeRecording: (() => void) | undefined
    vi.spyOn(speechInput, "useSpeechInput").mockImplementation((_sendEvent, _target, _onText, before) => {
      beforeRecording = before
      return {
        recording: false,
        transcribing: false,
        error: null,
        isAvailable: true,
        loading: false,
        toggleRecording: vi.fn(),
      }
    })
    const stop = vi.spyOn(ttsPlayback, "stop")
    renderChatTool()

    beforeRecording?.()

    expect(stop).toHaveBeenCalledOnce()
  })

  it("clicking the YouTube dropdown item inserts only the slash command, not a fake topic", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/you" } })
    const youtubeItem = screen.getByText("YouTube Deep Dive").closest("button")
    fireEvent.mouseDown(youtubeItem!)

    expect(textarea.value).toBe("/youtube ")
    expect(sendEvent).not.toHaveBeenCalled()
  })

  it("does not start a YouTube deep dive without a topic or selected context", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/youtube" } })
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).not.toHaveBeenCalledWith("WIKI_DEEPDIVE_REQUEST", expect.anything())
    expect(screen.getByText(/Tell me what to search on YouTube/i)).toBeTruthy()
  })

  it("starts YouTube deep dive inside chat when a topic is provided", () => {
    const { sendEvent } = renderChatTool()
    const textarea = screen.getByPlaceholderText(PLACEHOLDER) as HTMLTextAreaElement

    fireEvent.change(textarea, { target: { value: "/youtube transformer attention" } })
    fireEvent.click(screen.getByText("Send"))

    expect(sendEvent).toHaveBeenCalledWith(
      "WIKI_DEEPDIVE_REQUEST",
      expect.objectContaining({ selection_text: "transformer attention", target: "chat" })
    )
    expect(screen.getByText(/Finding YouTube videos/i)).toBeTruthy()
  })

  it("shows the compact-context banner once history crosses the warn threshold, not before", () => {
    renderChatTool()
    expect(screen.queryByText(/getting long/i)).toBeNull()

    act(() => {
      useProjectStore.getState().setChatHistory([
        { id: "m1", role: "user", content: "x".repeat(60000) },
      ])
    })

    expect(screen.getByText(/getting long/i)).toBeTruthy()
  })

  it("sends CHAT_COMPACT with the full history when Compact context is clicked", () => {
    const { sendEvent } = renderChatTool()
    act(() => {
      useProjectStore.getState().setChatHistory([
        { id: "m1", role: "user", content: "a".repeat(30000) },
        { id: "m2", role: "assistant", content: "b".repeat(30000) },
      ])
    })

    fireEvent.click(screen.getByText("Compact context"))

    expect(sendEvent).toHaveBeenCalledWith("CHAT_COMPACT", expect.objectContaining({
      history: [
        { role: "user", content: "a".repeat(30000) },
        { role: "assistant", content: "b".repeat(30000) },
      ],
    }))
    expect(screen.getByText(/Compacting/i)).toBeTruthy()
  })

  it("replaces the verbatim history with a single system summary once compaction completes", () => {
    renderChatTool()
    act(() => {
      useProjectStore.getState().setChatHistory([
        { id: "m1", role: "user", content: "x".repeat(60000) },
      ])
    })
    fireEvent.click(screen.getByText("Compact context"))

    act(() => {
      window.dispatchEvent(new CustomEvent("chat-compacted", { detail: { summary: "The student and assistant discussed attention." } }))
    })

    const history = useProjectStore.getState().chatHistory
    expect(history).toHaveLength(1)
    expect(history[0].role).toBe("system")
    expect(history[0].content).toContain("The student and assistant discussed attention.")
    expect(screen.queryByText(/getting long/i)).toBeNull()
  })

  it("'Not now' dismisses the banner without sending anything", () => {
    const { sendEvent } = renderChatTool()
    act(() => {
      useProjectStore.getState().setChatHistory([
        { id: "m1", role: "user", content: "x".repeat(60000) },
      ])
    })
    expect(screen.getByText(/getting long/i)).toBeTruthy()

    fireEvent.click(screen.getByText("Not now"))

    expect(screen.queryByText(/getting long/i)).toBeNull()
    expect(sendEvent).not.toHaveBeenCalledWith("CHAT_COMPACT", expect.anything())
  })

  it("renders assistant messages as GitHub-flavored markdown", () => {
    useProjectStore.getState().addChatMessage({
      role: "assistant",
      content: [
        "# Markdown Title",
        "",
        "This is *italic* and **bold**.",
        "",
        "- [x] Done",
        "- [ ] Pending",
        "",
        "| Step | Value |",
        "| --- | --- |",
        "| One | Two |",
      ].join("\n"),
    })

    renderChatTool()

    expect(screen.getByRole("heading", { name: "Markdown Title" })).toBeTruthy()
    expect(screen.getByText("italic").tagName).toBe("EM")
    expect(screen.getByText("bold").tagName).toBe("STRONG")
    expect(screen.getAllByRole("checkbox")).toHaveLength(4)
    expect(screen.getByRole("table")).toBeTruthy()
  })
})
