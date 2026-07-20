export interface BrowserVADOptions {
  enabled: boolean
  engine: string
  rmsThreshold: number
  autoStopSilenceMs: number
}

export interface BrowserVADSnapshot {
  client_vad_enabled: boolean
  client_vad_engine: string | null
  client_vad_segments_count: number
  client_speech_duration_ms: number | null
  client_speech_start_ms: number | null
  client_speech_end_ms: number | null
  client_vad_auto_stop_used: boolean
  client_vad_auto_stop_reason: string | null
}

interface SpeechSegment {
  startMs: number
  endMs: number
}

export class BrowserVADMonitor {
  private readonly analyser: AnalyserNode
  private readonly levels: Float32Array<ArrayBuffer>
  private readonly options: BrowserVADOptions
  private readonly onAutoStop: () => void
  private startedAt = 0
  private frameId: number | null = null
  private silenceStartedAt: number | null = null
  private activeSpeechStartMs: number | null = null
  private segments: SpeechSegment[] = []
  private autoStopReason: string | null = null

  constructor(analyser: AnalyserNode, options: BrowserVADOptions, onAutoStop: () => void) {
    this.analyser = analyser
    this.levels = new Float32Array(new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT))
    this.options = options
    this.onAutoStop = onAutoStop
  }

  start(): void {
    this.startedAt = performance.now()
    if (!this.options.enabled) return
    this.frameId = requestAnimationFrame(this.tick)
  }

  stop(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId)
    this.frameId = null
    this.closeActiveSegment(performance.now())
  }

  snapshot(): BrowserVADSnapshot {
    const speechDurationMs = this.segments.reduce((total, segment) => total + Math.max(0, segment.endMs - segment.startMs), 0)
    const firstSegment = this.segments[0]
    const lastSegment = this.segments[this.segments.length - 1]
    return {
      client_vad_enabled: this.options.enabled,
      client_vad_engine: this.options.enabled ? this.options.engine : null,
      client_vad_segments_count: this.segments.length,
      client_speech_duration_ms: this.options.enabled ? Math.round(speechDurationMs * 100) / 100 : null,
      client_speech_start_ms: firstSegment ? Math.round(firstSegment.startMs * 100) / 100 : null,
      client_speech_end_ms: lastSegment ? Math.round(lastSegment.endMs * 100) / 100 : null,
      client_vad_auto_stop_used: this.autoStopReason !== null,
      client_vad_auto_stop_reason: this.autoStopReason,
    }
  }

  private tick = (): void => {
    this.analyser.getFloatTimeDomainData(this.levels)
    let sum = 0
    for (let i = 0; i < this.levels.length; i += 1) sum += this.levels[i] * this.levels[i]
    const rms = Math.sqrt(sum / this.levels.length)
    const now = performance.now()
    const elapsedMs = now - this.startedAt

    if (rms >= this.options.rmsThreshold) {
      if (this.activeSpeechStartMs === null) this.activeSpeechStartMs = elapsedMs
      this.silenceStartedAt = null
    } else if (this.activeSpeechStartMs !== null) {
      this.closeActiveSegment(now)
      if (this.silenceStartedAt === null) this.silenceStartedAt = now
      if (this.options.autoStopSilenceMs > 0 && now - this.silenceStartedAt >= this.options.autoStopSilenceMs) {
        this.autoStopReason = "post_speech_silence"
        this.onAutoStop()
        return
      }
    }

    this.frameId = requestAnimationFrame(this.tick)
  }

  private closeActiveSegment(now: number): void {
    if (this.activeSpeechStartMs === null) return
    const endMs = now - this.startedAt
    if (endMs > this.activeSpeechStartMs) {
      this.segments.push({ startMs: this.activeSpeechStartMs, endMs })
    }
    this.activeSpeechStartMs = null
  }
}
