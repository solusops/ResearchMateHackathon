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
