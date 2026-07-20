import { useCallback, useEffect, useRef, useState } from "react"
import { BrowserVADMonitor, type BrowserVADSnapshot } from "../lib/browserVad"

export type VoiceTarget = "chat" | "buddy" | "paper_question" | "note" | "search"
export type VoiceState = "idle" | "recording" | "transcribing" | "preview" | "error"

export interface VoicePause {
  start_ms: number
  end_ms: number
  duration_ms: number
  symbol: string
  type: string
}

export interface VoiceDraft {
  requestId: string
  transcript: string
  pauseText: string
  pauses: VoicePause[]
  audioDurationMs: number
  inferenceTimeMs: number
  totalBackendTimeMs: number
  backend: string
  model: string
  warnings: string[]
}

export interface SpeechInputState {
  state?: VoiceState
  recording: boolean
  transcribing: boolean
  error: string | null
  isAvailable: boolean
  loading: boolean
  elapsedMs?: number
  draft?: VoiceDraft | null
  canRetry?: boolean
  previewTranscript?: string
  setPreviewTranscript?: (value: string) => void
  toggleRecording: () => void
  cancel?: () => void
  finishRecording?: () => void
  retry?: () => void
  commit?: () => void
}

interface PreparedAudio {
  base64: string
  mimeType: string
  timing: Record<string, number | string | boolean | null>
}

const SILENCE_RMS_THRESHOLD = 0.018
const AUDIO_BASE64_CHUNK_CHARS = 512 * 1024
const BROWSER_VAD_ENABLED = import.meta.env.VITE_BROWSER_VAD_ENABLED !== "false"
const _API_URL = import.meta.env.VITE_API_URL as string | undefined
const API_BASE = window.location.protocol === "file:"
  ? "http://127.0.0.1:8765"
  : _API_URL ?? window.location.origin

function requestId(): string {
  return `voice_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

async function prepareAudio(blob: Blob): Promise<PreparedAudio> {
  const started = performance.now()
  return {
    base64: arrayBufferToBase64(await blob.arrayBuffer()),
    mimeType: blob.type || "application/octet-stream",
    timing: {
      browser_mime_type: blob.type || "unknown",
      original_blob_size_bytes: blob.size,
      browser_sent_original_blob: true,
      browser_destructive_trim_enabled: false,
      browser_base64_encode_time_ms: Math.round((performance.now() - started) * 100) / 100,
    },
  }
}

function emptyVad(): BrowserVADSnapshot {
  return {
    client_vad_enabled: false,
    client_vad_engine: null,
    client_vad_segments_count: 0,
    client_speech_duration_ms: null,
    client_speech_start_ms: null,
    client_speech_end_ms: null,
    client_vad_auto_stop_used: false,
    client_vad_auto_stop_reason: null,
  }
}

function microphoneError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ""
  if (name === "NotAllowedError" || name === "SecurityError") return "Microphone permission was denied. Allow microphone access and try again."
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "No microphone was found. Connect a recording device and try again."
  if (!window.MediaRecorder) return "Audio recording is not supported by this browser."
  return "Could not start the microphone. Check the selected input device and try again."
}

export function useSpeechInput(
  sendEvent: (type: string, data?: Record<string, unknown>) => void,
  target: VoiceTarget,
  onCommit: (text: string) => void,
  beforeRecording?: () => void,
): SpeechInputState {
  const [state, setState] = useState<VoiceState>("idle")
  const [error, setError] = useState<string | null>(null)
  const [available, setAvailable] = useState(false)
  const [loading, setLoading] = useState(true)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [draft, setDraft] = useState<VoiceDraft | null>(null)
  const [previewTranscript, setPreviewTranscript] = useState("")
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const retainedBlobRef = useRef<Blob | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const vadRef = useRef<BrowserVADMonitor | null>(null)
  const activeRequestRef = useRef<string | null>(null)
  const discardRecordingRef = useRef(false)
  const recordingStartedRef = useRef(0)
  const timerRef = useRef<number | null>(null)
  const onCommitRef = useRef(onCommit)
  onCommitRef.current = onCommit

  const stopResources = useCallback(() => {
    vadRef.current?.stop()
    vadRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    void audioContextRef.current?.close()
    audioContextRef.current = null
    if (timerRef.current !== null) window.clearInterval(timerRef.current)
    timerRef.current = null
  }, [])

  const sendPrepared = useCallback(async (blob: Blob, isRetry = false) => {
    if (!blob.size) {
      setError("The recording was empty. Please try again.")
      setState("error")
      return
    }
    const prepared = await prepareAudio(blob)
    const id = requestId()
    activeRequestRef.current = id
    setState("transcribing")
    setError(null)
    if (isRetry) sendEvent("VOICE_CLIENT_EVENT", { action: "retry", request_id: id, target })
    const payload = {
      audio_mime_type: prepared.mimeType,
      target,
      request_id: id,
      frontend_timing: {
        ...prepared.timing,
        recording_duration_ms: elapsedMs,
      },
    }
    if (prepared.base64.length <= AUDIO_BASE64_CHUNK_CHARS) {
      sendEvent("TRANSCRIBE_AUDIO", { ...payload, audio_base64: prepared.base64 })
      return
    }
    const count = Math.ceil(prepared.base64.length / AUDIO_BASE64_CHUNK_CHARS)
    for (let index = 0; index < count; index += 1) {
      sendEvent("TRANSCRIBE_AUDIO_CHUNK", {
        ...payload,
        upload_id: id,
        chunk_index: index,
        chunk_count: count,
        audio_base64_chunk: prepared.base64.slice(index * AUDIO_BASE64_CHUNK_CHARS, (index + 1) * AUDIO_BASE64_CHUNK_CHARS),
      })
    }
  }, [elapsedMs, sendEvent, target])

  useEffect(() => {
    let disposed = false
    const poll = async () => {
      try {
        const response = await fetch(`${API_BASE}/api/voice/status`)
        const status = response.ok ? await response.json() : {}
        if (disposed) return
        setAvailable(Boolean(status.available) && Boolean(window.MediaRecorder))
        setLoading(Boolean(status.is_loading))
        if (!status.available && !status.is_loading) setError("The voice transcription backend is unavailable.")
        if (!status.available && status.is_loading) window.setTimeout(poll, 1500)
      } catch {
        if (!disposed) {
          setAvailable(false)
          setLoading(false)
          setError("Could not connect to the voice transcription backend.")
        }
      }
    }
    void poll()
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    const onTranscribed = (event: Event) => {
      const detail = (event as CustomEvent).detail as Record<string, any>
      if (detail.target !== target || detail.request_id !== activeRequestRef.current) return
      activeRequestRef.current = null
      if (!detail.success) {
        setError(detail.error === "stt_backend_unavailable" ? "The voice transcription backend is unavailable." : "Transcription failed. Retry the recording or record again.")
        setState("error")
        return
      }
      const next: VoiceDraft = {
        requestId: String(detail.request_id),
        transcript: String(detail.transcript ?? detail.text ?? "").trim(),
        pauseText: String(detail.pause_text ?? ""),
        pauses: Array.isArray(detail.pauses) ? detail.pauses : [],
        audioDurationMs: Number(detail.audio_duration_ms ?? 0),
        inferenceTimeMs: Number(detail.inference_time_ms ?? detail.stt_inference_time_ms ?? 0),
        totalBackendTimeMs: Number(detail.total_backend_time_ms ?? 0),
        backend: String(detail.backend ?? "unknown"),
        model: String(detail.model ?? "unknown"),
        warnings: Array.isArray(detail.warnings) ? detail.warnings : [],
      }
      setDraft(next)
      setPreviewTranscript(next.transcript)
      setState("preview")
    }
    window.addEventListener("transcribed", onTranscribed)
    return () => window.removeEventListener("transcribed", onTranscribed)
  }, [target])

  useEffect(() => () => {
    activeRequestRef.current = null
    discardRecordingRef.current = true
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop()
    stopResources()
  }, [stopResources])

  const finishRecording = useCallback(() => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop()
  }, [])

  const startRecording = useCallback(async () => {
    if (!available) {
      setState("error")
      setError(loading ? "The voice model is still loading." : "The voice transcription backend is unavailable.")
      return
    }
    beforeRecording?.()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      const context = new AudioContext()
      const analyser = context.createAnalyser()
      context.createMediaStreamSource(stream).connect(analyser)
      streamRef.current = stream
      recorderRef.current = recorder
      audioContextRef.current = context
      chunksRef.current = []
      discardRecordingRef.current = false
      recordingStartedRef.current = performance.now()
      setElapsedMs(0)
      setDraft(null)
      setPreviewTranscript("")
      setError(null)
      setState("recording")
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onstop = () => {
        const vad = vadRef.current?.snapshot() ?? emptyVad()
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" })
        retainedBlobRef.current = discardRecordingRef.current ? null : blob
        stopResources()
        recorderRef.current = null
        if (discardRecordingRef.current) return
        void sendPrepared(blob).catch(() => {
          setError("Could not prepare the recording for transcription.")
          setState("error")
        })
        void vad
      }
      vadRef.current = new BrowserVADMonitor(analyser, {
        enabled: BROWSER_VAD_ENABLED,
        engine: "rms",
        rmsThreshold: SILENCE_RMS_THRESHOLD,
        autoStopSilenceMs: 0,
      }, finishRecording)
      vadRef.current.start()
      recorder.start()
      timerRef.current = window.setInterval(() => setElapsedMs(Math.round(performance.now() - recordingStartedRef.current)), 200)
    } catch (cause) {
      stopResources()
      setError(microphoneError(cause))
      setState("error")
    }
  }, [available, beforeRecording, finishRecording, loading, sendPrepared, stopResources])

  const cancel = useCallback(() => {
    if (state === "recording") {
      discardRecordingRef.current = true
      if (recorderRef.current?.state === "recording") recorderRef.current.stop()
      stopResources()
    } else if (state === "transcribing") {
      const staleRequest = activeRequestRef.current
      activeRequestRef.current = null
      sendEvent("VOICE_CLIENT_EVENT", {
        action: "cancel",
        request_id: staleRequest,
        target,
        client_cancelled: true,
        backend_cancelled: false,
        result_discarded: true,
      })
    }
    setDraft(null)
    setPreviewTranscript("")
    setError(null)
    setState("idle")
  }, [sendEvent, state, stopResources, target])

  const retry = useCallback(() => {
    if (!retainedBlobRef.current) return
    void sendPrepared(retainedBlobRef.current, true).catch(() => {
      setError("Could not retry transcription.")
      setState("error")
    })
  }, [sendPrepared])

  const commit = useCallback(() => {
    const transcript = previewTranscript.trim()
    if (transcript) onCommitRef.current(transcript)
    retainedBlobRef.current = null
    setDraft(null)
    setPreviewTranscript("")
    setState("idle")
  }, [previewTranscript])

  const toggleRecording = useCallback(() => {
    if (state === "recording") finishRecording()
    else if (state === "idle" || state === "error") void startRecording()
  }, [finishRecording, startRecording, state])

  return {
    state,
    recording: state === "recording",
    transcribing: state === "transcribing",
    error,
    isAvailable: available,
    loading,
    elapsedMs,
    draft,
    canRetry: retainedBlobRef.current !== null,
    previewTranscript,
    setPreviewTranscript,
    toggleRecording,
    cancel,
    finishRecording,
    retry,
    commit,
  }
}
