import { act, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InfiniteWiki } from "../InfiniteWiki"
import { useContextStore } from "../../../store/contextStore"
import { useInteractionStore } from "../../../store/interactionStore"

describe("InfiniteWiki", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useContextStore.getState().clearSelection()
    useInteractionStore.getState().resetDocument()
    useInteractionStore.getState().setDocumentId("doc-1")
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("searches only the latest selection chunk when prior PDF text was merged in the context store", () => {
    const sendEvent = vi.fn()
    render(<InfiniteWiki isActive={true} sendEvent={sendEvent} />)

    act(() => {
      useContextStore.getState().setSelection([], "Google Brain … DeepMind", "")
    })

    act(() => {
      vi.advanceTimersByTime(450)
    })

    expect(sendEvent).toHaveBeenCalledWith(
      "CONTEXT_CARD_REQUEST",
      expect.objectContaining({ selection_text: "DeepMind" })
    )
  })

  it("stores a wiki page in history once per completed search", () => {
    const sendEvent = vi.fn()
    render(<InfiniteWiki isActive={true} sendEvent={sendEvent} />)

    act(() => {
      window.dispatchEvent(new CustomEvent("wiki-page", {
        detail: {
          term: "DeepMind",
          title: "DeepMind",
          extract: "A research lab.",
          url: "https://example.com",
          image_url: "",
          thumbnail_url: "",
          sections: [],
          attribution: "Wikipedia contributors, DeepMind, Wikipedia, The Free Encyclopedia.",
        },
      }))
    })

    act(() => {
      window.dispatchEvent(new CustomEvent("wiki-done", {}))
    })

    expect(useInteractionStore.getState().wikiHistory["doc-1"]).toHaveLength(1)
  })

  it("uses the image region label for wiki searches instead of the image placeholder", () => {
    const sendEvent = vi.fn()
    render(<InfiniteWiki isActive={true} sendEvent={sendEvent} />)

    act(() => {
      useContextStore.getState().setSelection([], "scaled dot-product attention", "", "base64-image")
    })

    act(() => {
      vi.advanceTimersByTime(450)
    })

    expect(sendEvent).toHaveBeenCalledWith(
      "CONTEXT_CARD_REQUEST",
      expect.objectContaining({ selection_text: "scaled dot-product attention" })
    )
  })

  it("hides the YouTube deep dive button when the wiki page has no content", () => {
    const sendEvent = vi.fn()
    render(<InfiniteWiki isActive={true} sendEvent={sendEvent} />)

    act(() => {
      window.dispatchEvent(new CustomEvent("wiki-page", {
        detail: {
          term: "Selected Image",
          title: "Selected Image",
          extract: "",
          url: "",
          image_url: "",
          thumbnail_url: "",
          sections: [],
          attribution: "No matching Wikipedia page found.",
        },
      }))
      window.dispatchEvent(new CustomEvent("wiki-done", {}))
    })

    expect(sendEvent).not.toHaveBeenCalledWith("WIKI_DEEPDIVE_REQUEST", expect.anything())
    expect(screen.queryByText(/Deep Dive in Youtube/i)).not.toBeInTheDocument()
  })
})
