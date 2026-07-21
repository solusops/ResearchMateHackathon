import { render } from "@testing-library/react"
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"
import { HighlightLayer } from "./HighlightLayer"

// PDFReader.tsx re-creates its `pageRef`/`pageEl` prop to HighlightLayer on every one
// of its own renders (it's built from a plain `pageRefs.current.get(pgNum)` lookup, not
// a stable useRef passed down). If HighlightLayer's ResizeObserver effect keys off an
// unstable wrapper object, that effect tears down and recreates the observer -- and
// synchronously calls setState -- on every single render, no matter the cause (a chat
// token streaming in, a keystroke elsewhere, etc). Enough of those in a tight burst
// trips React's "Maximum update depth exceeded" cap and unmounts the whole app (no
// ErrorBoundary catches it) to a blank page. This test pins the actual defect: the
// observer must not be torn down and rebuilt when the same underlying page element is
// still current, no matter how the parent constructs the prop each render.
let observeCount = 0
let disconnectCount = 0
class FakeResizeObserver {
  observe() {
    observeCount++
  }
  disconnect() {
    disconnectCount++
  }
  unobserve() {}
}

describe("HighlightLayer", () => {
  beforeEach(() => {
    observeCount = 0
    disconnectCount = 0
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("does not tear down and recreate its ResizeObserver on every parent re-render", () => {
    const el = document.createElement("div")
    const { rerender } = render(<HighlightLayer pageNumber={1} pageEl={el} />)

    // Simulate PDFReader re-rendering many times (e.g. once per streamed chat token).
    // PDFReader looks the element up fresh from a Map on every render
    // (`pageRefs.current.get(pgNum) ?? null`), so this only stays stable if that lookup
    // keeps returning the same DOM node -- which it does as long as the page hasn't
    // actually remounted.
    for (let i = 0; i < 20; i++) {
      rerender(<HighlightLayer pageNumber={1} pageEl={el} />)
    }

    expect(observeCount).toBe(1)
    expect(disconnectCount).toBe(0)
  })
})
