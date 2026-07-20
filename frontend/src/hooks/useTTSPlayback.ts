import { useEffect, useSyncExternalStore } from "react"
import { ttsPlayback } from "../lib/ttsPlayback"


export function useTTSPlayback(
  sendEvent: (type: string, data?: Record<string, unknown>) => void,
) {
  useEffect(() => ttsPlayback.setSender(sendEvent), [sendEvent])
  const snapshot = useSyncExternalStore(
    (listener) => ttsPlayback.subscribe(listener),
    () => ttsPlayback.snapshot,
  )
  return { controller: ttsPlayback, snapshot }
}
