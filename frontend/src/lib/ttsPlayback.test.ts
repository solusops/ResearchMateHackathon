import { describe, expect, it, vi } from "vitest"
import { TTSPlaybackController, type AudioContextLike } from "./ttsPlayback"


function fakeAudioContext() {
  const sources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; onended: (() => void) | null }> = []
  const context: AudioContextLike = {
    currentTime: 0,
    state: "running",
    destination: {},
    createBuffer: (_channels, length) => ({
      copyToChannel: vi.fn(),
      duration: length === 2 ? 1 : length / 24_000,
    }),
    createBufferSource: () => {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      }
      sources.push(source)
      return source
    },
    suspend: vi.fn(async () => { context.state = "suspended" }),
    resume: vi.fn(async () => { context.state = "running" }),
  }
  return { context, sources }
}


describe("TTSPlaybackController", () => {
  it("accepts chunks only for the active generation", () => {
    const { context, sources } = fakeAudioContext()
    const controller = new TTSPlaybackController(() => context)
    controller.handleStart({ generation_id: "new", message_id: "m1", sample_rate: 24_000 })

    controller.handleChunk({
      generation_id: "old", message_id: "m0", sentence_index: 0,
      sentence_text: "Old.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })
    controller.handleChunk({
      generation_id: "new", message_id: "m1", sentence_index: 0,
      sentence_text: "New.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })

    expect(sources).toHaveLength(1)
    expect(controller.snapshot.sentenceText).toBe("New.")
  })

  it("deinterleaves stereo PCM into two Web Audio channels", () => {
    const { context } = fakeAudioContext()
    const createBuffer = vi.spyOn(context, "createBuffer")
    const controller = new TTSPlaybackController(() => context)
    controller.handleStart({ generation_id: "g1", message_id: "m1", sample_rate: 48_000, channels: 2 })

    controller.handleChunk({
      generation_id: "g1", message_id: "m1", sentence_index: 0, sentence_text: "Stereo.",
      sequence: 0, sample_rate: 48_000, channels: 2, audio_base64: "AQAC AAMA BAA=".replaceAll(" ", ""),
    })

    expect(createBuffer).toHaveBeenCalledWith(2, 2, 48_000)
  })

  it("stops locally before emitting cancellation", () => {
    const { context, sources } = fakeAudioContext()
    const send = vi.fn()
    const controller = new TTSPlaybackController(() => context, send)
    controller.handleStart({ generation_id: "g1", message_id: "m1", sample_rate: 24_000 })
    controller.handleChunk({
      generation_id: "g1", message_id: "m1", sentence_index: 0,
      sentence_text: "Hello.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })

    controller.stop()

    expect(sources[0].stop).toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith("TTS_CANCEL", { generation_id: "g1" })
    expect(controller.snapshot.status).toBe("idle")
  })

  it("sends an interrupted playback-status ack when stopped mid-playback", () => {
    const { context } = fakeAudioContext()
    const send = vi.fn()
    const controller = new TTSPlaybackController(() => context, send)
    controller.handleStart({ generation_id: "g1", message_id: "m1", sample_rate: 24_000 })
    controller.handleChunk({
      generation_id: "g1", message_id: "m1", sentence_index: 0,
      sentence_text: "Hello.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })

    controller.stop()

    expect(send).toHaveBeenCalledWith("TTS_PLAYBACK_STATUS", expect.objectContaining({
      generation_id: "g1", outcome: "interrupted",
    }))
  })

  it("sends a completed playback-status ack once all scheduled audio finishes", () => {
    const { context, sources } = fakeAudioContext()
    const send = vi.fn()
    const controller = new TTSPlaybackController(() => context, send)
    controller.handleStart({ generation_id: "g1", message_id: "m1", sample_rate: 24_000 })
    controller.handleChunk({
      generation_id: "g1", message_id: "m1", sentence_index: 0,
      sentence_text: "Hello.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })
    controller.handleDone("g1")
    sources[0].onended?.()

    expect(send).toHaveBeenCalledWith("TTS_PLAYBACK_STATUS", expect.objectContaining({
      generation_id: "g1", outcome: "completed",
    }))
  })

  it("pauses and resumes the current audio context", async () => {
    const { context } = fakeAudioContext()
    const controller = new TTSPlaybackController(() => context)
    controller.handleStart({ generation_id: "g1", message_id: "m1", sample_rate: 24_000 })

    await controller.togglePause()
    expect(context.suspend).toHaveBeenCalled()
    expect(controller.snapshot.status).toBe("paused")

    await controller.togglePause()
    expect(context.resume).toHaveBeenCalled()
    expect(controller.snapshot.status).toBe("playing")
  })

  it("advances sentence highlighting when queued audio begins, not when it arrives", () => {
    vi.useFakeTimers()
    const { context } = fakeAudioContext()
    const controller = new TTSPlaybackController(() => context)
    controller.handleStart({ generation_id: "g1", message_id: "m1", sample_rate: 24_000 })
    controller.handleChunk({
      generation_id: "g1", message_id: "m1", sentence_index: 0,
      sentence_text: "First.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })
    controller.handleChunk({
      generation_id: "g1", message_id: "m1", sentence_index: 1,
      sentence_text: "Second.", sequence: 0, sample_rate: 24_000, audio_base64: "AQACAA==",
    })

    expect(controller.snapshot.sentenceText).toBe("First.")
    context.currentTime = 1
    vi.advanceTimersByTime(1000)
    expect(controller.snapshot.sentenceText).toBe("Second.")
    vi.useRealTimers()
  })
})
