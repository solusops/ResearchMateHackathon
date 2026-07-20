export type PlaybackStatus = "idle" | "playing" | "paused" | "error"

export interface PlaybackSnapshot {
  status: PlaybackStatus
  generationId: string | null
  messageId: string | null
  sentenceIndex: number | null
  sentenceText: string
  speed: number
  error: string | null
}

interface AudioBufferLike {
  duration: number
  copyToChannel(data: Float32Array, channel: number): void
}

interface AudioSourceLike {
  buffer: AudioBufferLike | null
  playbackRate: { value: number }
  connect(destination: unknown): void
  start(when?: number): void
  stop(): void
  onended: (() => void) | null
}

interface GainNodeLike {
  gain: { value: number }
  connect(destination: unknown): void
}

export interface AudioContextLike {
  currentTime: number
  state: string
  destination: unknown
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike
  createBufferSource(): AudioSourceLike
  createGain?(): GainNodeLike
  suspend(): Promise<void>
  resume(): Promise<void>
}

export interface TTSStartPayload {
  generation_id: string
  message_id: string
  sample_rate: number
  channels?: number
  model_id?: string
  voice_id?: string
}

export interface TTSChunkPayload extends TTSStartPayload {
  sentence_index: number
  sentence_text: string
  sequence: number
  audio_base64: string
}

type SendEvent = (type: string, data?: Record<string, unknown>) => void

const idleSnapshot = (speed = 1): PlaybackSnapshot => ({
  status: "idle",
  generationId: null,
  messageId: null,
  sentenceIndex: null,
  sentenceText: "",
  speed,
  error: null,
})

export class TTSPlaybackController {
  private readonly contextFactory: () => AudioContextLike
  private context: AudioContextLike | null = null
  private gainNode: GainNodeLike | null = null
  private sources = new Set<AudioSourceLike>()
  private highlightTimers = new Set<number>()
  private scheduledSentences = new Set<string>()
  private listeners = new Set<() => void>()
  private nextStartTime = 0
  private playbackStartedAt = 0
  private backendDone = false
  private volumePercent = 100
  private sendEvent?: SendEvent
  snapshot: PlaybackSnapshot = idleSnapshot()

  constructor(
    contextFactory: () => AudioContextLike,
    sendEvent?: SendEvent,
  ) {
    this.contextFactory = contextFactory
    this.sendEvent = sendEvent
  }

  setSender(sendEvent: SendEvent): void {
    this.sendEvent = sendEvent
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  handleStart(payload: TTSStartPayload): void {
    this.stopLocal()
    this.context = this.contextFactory()
    this.gainNode = this.context.createGain?.() || null
    if (this.gainNode) {
      this.gainNode.gain.value = this.volumePercent / 100
      this.gainNode.connect(this.context.destination)
    }
    this.nextStartTime = this.context.currentTime
    this.playbackStartedAt = this.context.currentTime
    this.backendDone = false
    this.snapshot = {
      ...idleSnapshot(this.snapshot.speed),
      status: "playing",
      generationId: payload.generation_id,
      messageId: payload.message_id,
    }
    this.emit()
  }

  handleChunk(payload: TTSChunkPayload): void {
    if (payload.generation_id !== this.snapshot.generationId || !this.context) return
    const samples = decodePCM16(payload.audio_base64)
    if (!samples.length) return
    const channels = Math.max(1, payload.channels || 1)
    const frames = Math.floor(samples.length / channels)
    const buffer = this.context.createBuffer(channels, frames, payload.sample_rate)
    for (let channel = 0; channel < channels; channel += 1) {
      const channelSamples = new Float32Array(frames)
      for (let frame = 0; frame < frames; frame += 1) channelSamples[frame] = samples[frame * channels + channel]
      buffer.copyToChannel(channelSamples, channel)
    }
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = this.snapshot.speed
    source.connect(this.gainNode || this.context.destination)
    const startAt = Math.max(this.context.currentTime, this.nextStartTime)
    this.nextStartTime = startAt + buffer.duration / this.snapshot.speed
    source.onended = () => {
      this.sources.delete(source)
      if (this.backendDone && this.sources.size === 0) this.completeLocal()
    }
    this.sources.add(source)
    source.start(startAt)
    const sentenceKey = `${payload.generation_id}:${payload.sentence_index}`
    if (payload.sentence_index !== this.snapshot.sentenceIndex && !this.scheduledSentences.has(sentenceKey)) {
      this.scheduledSentences.add(sentenceKey)
      this.scheduleSentence(payload, startAt)
    }
  }

  handleDone(generationId: string): void {
    if (generationId !== this.snapshot.generationId) return
    this.backendDone = true
    if (this.sources.size === 0) this.completeLocal()
  }

  handleError(generationId: string, message: string): void {
    if (generationId !== this.snapshot.generationId) return
    this.stopLocal()
    this.snapshot = { ...idleSnapshot(this.snapshot.speed), status: "error", error: message }
    this.emit()
  }

  async togglePause(): Promise<void> {
    if (!this.context || !this.snapshot.generationId) return
    if (this.snapshot.status === "paused") {
      await this.context.resume()
      this.snapshot = { ...this.snapshot, status: "playing" }
    } else if (this.snapshot.status === "playing") {
      await this.context.suspend()
      this.snapshot = { ...this.snapshot, status: "paused" }
    }
    this.emit()
  }

  setSpeed(speed: number): void {
    if (![0.8, 1, 1.25, 1.5].includes(speed)) return
    this.snapshot = { ...this.snapshot, speed }
    this.emit()
  }

  setVolume(percent: number): void {
    if (!Number.isFinite(percent)) return
    this.volumePercent = Math.max(25, Math.min(400, percent))
    if (this.gainNode) this.gainNode.gain.value = this.volumePercent / 100
  }

  stop(): void {
    const generationId = this.snapshot.generationId
    if (generationId) this.sendPlaybackStatus("interrupted")
    this.stopLocal()
    if (generationId) this.sendEvent?.("TTS_CANCEL", { generation_id: generationId })
  }

  private stopLocal(): void {
    for (const timer of this.highlightTimers) window.clearTimeout(timer)
    this.highlightTimers.clear()
    this.scheduledSentences.clear()
    for (const source of this.sources) {
      source.onended = null
      try { source.stop() } catch { /* source may already be stopped */ }
    }
    this.sources.clear()
    this.gainNode = null
    this.backendDone = false
    this.snapshot = idleSnapshot(this.snapshot.speed)
    this.emit()
  }


  private completeLocal(): void {
    this.sendPlaybackStatus("completed")
    this.sources.clear()
    this.snapshot = idleSnapshot(this.snapshot.speed)
    this.emit()
  }

  private audioPlayedMs(): number {
    if (!this.context) return 0
    return Math.max(0, (this.nextStartTime - this.playbackStartedAt) * 1000)
  }

  private sendPlaybackStatus(outcome: "completed" | "interrupted"): void {
    const generationId = this.snapshot.generationId
    if (!generationId || !this.sendEvent) return
    this.sendEvent("TTS_PLAYBACK_STATUS", {
      generation_id: generationId,
      outcome,
      audio_played_ms: Math.round(this.audioPlayedMs()),
    })
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  private scheduleSentence(payload: TTSChunkPayload, startAt: number): void {
    const advance = () => {
      if (payload.generation_id !== this.snapshot.generationId || !this.context) return
      const remainingMs = Math.max(0, (startAt - this.context.currentTime) * 1000)
      if (remainingMs > 5) {
        const timer = window.setTimeout(() => {
          this.highlightTimers.delete(timer)
          advance()
        }, remainingMs)
        this.highlightTimers.add(timer)
        return
      }
      this.snapshot = {
        ...this.snapshot,
        sentenceIndex: payload.sentence_index,
        sentenceText: payload.sentence_text,
      }
      this.scheduledSentences.delete(`${payload.generation_id}:${payload.sentence_index}`)
      this.emit()
    }
    advance()
  }
}

function decodePCM16(encoded: string): Float32Array {
  const binary = window.atob(encoded)
  const values = new Float32Array(Math.floor(binary.length / 2))
  for (let index = 0; index < values.length; index += 1) {
    const low = binary.charCodeAt(index * 2)
    const high = binary.charCodeAt(index * 2 + 1)
    let sample = (high << 8) | low
    if (sample >= 0x8000) sample -= 0x10000
    values[index] = sample / 32768
  }
  return values
}

export const ttsPlayback = new TTSPlaybackController(
  () => new AudioContext() as unknown as AudioContextLike,
)
