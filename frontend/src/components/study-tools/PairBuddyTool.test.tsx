import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { PairBuddyTool } from "./PairBuddyTool"
import { useProjectStore } from "../../store/projectStore"
import { useInteractionStore } from "../../store/interactionStore"
import { useContextStore } from "../../store/contextStore"

Element.prototype.scrollIntoView = vi.fn()

describe("PairBuddyTool", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useProjectStore.getState().reset()
    useInteractionStore.getState().resetDocument()
    useContextStore.getState().clearSelection()
    useProjectStore.getState().setProject("project-1", "Project", "learn")
    useProjectStore.getState().setStudyBuddyHistory([
      { role: "study_buddy", content: "What do you think?" },
    ])
  })

  it("reuses the pending dots immediately after submitting a follow-up turn", () => {
    const sendEvent = vi.fn()
    render(<PairBuddyTool sendEvent={sendEvent} nodeId="project" nodeLabel="Project papers" />)

    const input = screen.getByPlaceholderText("Ask for foundational, recent, similar, or bridging papers...")
    fireEvent.change(input, { target: { value: "my answer" } })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(sendEvent).toHaveBeenCalledWith(
      "STUDY_BUDDY_TURN",
      expect.objectContaining({ student_text: "my answer" }),
    )
    expect(screen.getByTestId("study-buddy-pending")).toBeTruthy()
  })
})
