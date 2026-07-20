import { renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useSpeechInput } from "./useSpeechInput"

describe("useSpeechInput", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ available: false }),
    })))
    vi.stubGlobal("alert", vi.fn())
    ;(window as any).SpeechRecognition = undefined
    ;(window as any).webkitSpeechRecognition = undefined
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("exposes an optional dictation capability boundary when STT is unavailable", async () => {
    const { result } = renderHook(() => useSpeechInput(vi.fn(), "chat", vi.fn()))

    await waitFor(() => expect(result.current.isAvailable).toBe(false))

    expect(result.current.recording).toBe(false)
    expect(result.current.transcribing).toBe(false)
    expect(result.current.error).toBeNull()
    expect(typeof result.current.toggleRecording).toBe("function")
  })

})
