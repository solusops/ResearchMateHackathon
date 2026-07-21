export type ChatCommandId = "quiz" | "flashcards" | "papers" | "visualize" | "youtube"

export function parseSlashCommand(content: string): { id: ChatCommandId; topic: string } | null {
  const match = content.trim().match(/^\/(quiz|flashcards?|papers?|recommend(?:\s+papers)?|visuali[sz]e|viz|youtube|video)\b\s*(.*)$/i)
  if (!match) return null
  const raw = match[1].toLowerCase()
  if (raw === "quiz") return { id: "quiz", topic: match[2].trim() }
  if (raw.startsWith("flashcard")) return { id: "flashcards", topic: match[2].trim() }
  if (raw === "visualize" || raw === "visualise" || raw === "viz") return { id: "visualize", topic: match[2].trim() }
  if (raw === "youtube" || raw === "video") return { id: "youtube", topic: match[2].trim() }
  return { id: "papers", topic: match[2].trim() }
}

export function isPaperRecommendationIntent(content: string): boolean {
  const text = content.toLowerCase().replace(/\s+/g, " ").trim()
  return (
    /\b(recommend|suggest|find|show|get|need|want|discover|search for|looking for)\b.*\b(research\s+)?(papers?|literature|publications?)\b/.test(text) ||
    /\b(papers?|literature|publications?)\b.*\b(recommend|suggest|find|discover|search)\b/.test(text) ||
    /\bpaper recommendations?\b/.test(text) ||
    /\b(foundational|seminal|classic|recent|latest|survey|review|hot|popular|trending|high[- ]impact)\b.*\bpapers?\b/.test(text) ||
    /\bpapers?\b.*\b(between|bridg(?:e|es|ing)|connecting|intersection|adjacent|like|similar(?: to)?|follow[- ]?ups?|by year|each year|every year)\b/.test(text)
  )
}

export function isYoutubeDeepDiveIntent(content: string): boolean {
  const text = content.toLowerCase().replace(/\s+/g, " ").trim()
  return /\b(youtube|video|deep dive|deep-dive)\b/.test(text)
}

export function isVisualizationIntent(content: string): boolean {
  const text = content.toLowerCase().replace(/\s+/g, " ").trim()
  return (
    /\b(visuali[sz]e|show me|draw|animate|simulate|render)\b.*\b(chart|diagram|graph|plot|animation|3d|model|figure)\b/.test(text) ||
    /\b(can you )?(make|create|build) (a|an) (chart|diagram|graph|animation|visualization|figure)\b/.test(text)
  )
}

export function toolNodeId(tool: "quiz" | "flashcards" | "visualize" | "youtube", topic: string): string {
  return `tool:${tool}:${topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project"}`
}
