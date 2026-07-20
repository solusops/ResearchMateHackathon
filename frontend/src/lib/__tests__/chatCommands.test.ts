import { describe, expect, it } from "vitest"

import { isPaperRecommendationIntent, isVisualizationIntent, parseSlashCommand, toolNodeId } from "../chatCommands"

describe("chatCommands", () => {
  it("parses topic-driven quiz commands", () => {
    expect(parseSlashCommand("/quiz transformers")).toEqual({ id: "quiz", topic: "transformers" })
  })

  it("parses topic-driven flashcard commands", () => {
    expect(parseSlashCommand("/flashcards attention mechanisms")).toEqual({
      id: "flashcards",
      topic: "attention mechanisms",
    })
  })

  it("keeps missing command topics empty", () => {
    expect(parseSlashCommand("/quiz")).toEqual({ id: "quiz", topic: "" })
  })

  it("does not parse feynman as a chat command", () => {
    expect(parseSlashCommand("/feynman transformers")).toBeNull()
  })

  it("parses visualization commands", () => {
    expect(parseSlashCommand("/visualize transformer attention")).toEqual({
      id: "visualize",
      topic: "transformer attention",
    })
    expect(parseSlashCommand("/viz")).toEqual({ id: "visualize", topic: "" })
  })

  it("parses youtube deep dive commands", () => {
    expect(parseSlashCommand("/youtube diffusion models")).toEqual({
      id: "youtube",
      topic: "diffusion models",
    })
    expect(parseSlashCommand("/video")).toEqual({ id: "youtube", topic: "" })
  })

  it("matches literal paper recommendation intent", () => {
    expect(isPaperRecommendationIntent("recommend research papers on retrieval")).toBe(true)
    expect(isPaperRecommendationIntent("explain retrieval")).toBe(false)
  })

  it("creates synthetic journal-compatible node ids", () => {
    expect(toolNodeId("quiz", "Transformer Attention!")).toBe("tool:quiz:transformer-attention")
  })

  it("parses topic-driven visualize commands", () => {
    expect(parseSlashCommand("/visualize the pendulum")).toEqual({ id: "visualize", topic: "the pendulum" })
    expect(parseSlashCommand("/visualise momentum")).toEqual({ id: "visualize", topic: "momentum" })
  })

  it("matches clear positive visualization intent phrasing", () => {
    expect(isVisualizationIntent("visualize the momentum vs time plot")).toBe(true)
    expect(isVisualizationIntent("draw me a diagram of the neuron")).toBe(true)
    expect(isVisualizationIntent("can you make a chart of the results")).toBe(true)
  })

  it("does not match plain questions with no chart/diagram noun", () => {
    expect(isVisualizationIntent("what is the momentum of this system")).toBe(false)
    expect(isVisualizationIntent("explain retrieval augmented generation")).toBe(false)
  })

  it("disambiguates visualize intent from paper recommendation intent", () => {
    expect(isVisualizationIntent("show me a chart")).toBe(true)
    expect(isPaperRecommendationIntent("show me a chart")).toBe(false)
    expect(isPaperRecommendationIntent("show me papers about attention")).toBe(true)
    expect(isVisualizationIntent("show me papers about attention")).toBe(false)
  })
})
