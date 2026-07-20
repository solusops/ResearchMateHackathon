import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { MessageTTSControls } from "./MessageTTSControls"


describe("MessageTTSControls", () => {
  it("starts manual playback for an inactive assistant message", () => {
    const onStart = vi.fn()
    render(<MessageTTSControls
      active={false}
      paused={false}
      speed={1}
      onStart={onStart}
      onTogglePause={vi.fn()}
      onStop={vi.fn()}
      onSpeed={vi.fn()}
    />)

    fireEvent.click(screen.getByTitle("Read response aloud"))
    expect(onStart).toHaveBeenCalledOnce()
  })

  it("shows pause, stop and speed controls for the active message", () => {
    const onTogglePause = vi.fn()
    const onStop = vi.fn()
    const onSpeed = vi.fn()
    render(<MessageTTSControls
      active
      paused={false}
      speed={1}
      onStart={vi.fn()}
      onTogglePause={onTogglePause}
      onStop={onStop}
      onSpeed={onSpeed}
    />)

    fireEvent.click(screen.getByTitle("Pause speech"))
    fireEvent.click(screen.getByTitle("Stop speech"))
    fireEvent.change(screen.getByLabelText("Speech speed"), { target: { value: "1.25" } })

    expect(onTogglePause).toHaveBeenCalledOnce()
    expect(onStop).toHaveBeenCalledOnce()
    expect(onSpeed).toHaveBeenCalledWith(1.25)
  })
})
