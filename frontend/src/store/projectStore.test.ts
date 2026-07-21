import { beforeEach, describe, expect, it, vi } from "vitest"
import { useProjectStore } from "./projectStore"

describe("project context preference", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    useProjectStore.getState().reset()
    useProjectStore.getState().setProject("project-1", "Project", "learn")
  })

  it("updates the visible toggle even when preference persistence fails", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is unavailable", "SecurityError")
    })

    expect(() => useProjectStore.getState().setProjectContextEnabled(false)).not.toThrow()
    expect(useProjectStore.getState().projectContextEnabled).toBe(false)
  })
})

describe("Pair Buddy pending state", () => {
  beforeEach(() => {
    useProjectStore.getState().reset()
    useProjectStore.getState().setStudyBuddyInitializing(true)
  })

  it("clears pending state when the first response token arrives", () => {
    useProjectStore.getState().appendStudyBuddyToken("Hello")

    expect(useProjectStore.getState().studyBuddyInitializing).toBe(false)
  })

  it("clears pending state when the response completes", () => {
    useProjectStore.getState().commitStudyBuddyResponse()

    expect(useProjectStore.getState().studyBuddyInitializing).toBe(false)
  })
})
