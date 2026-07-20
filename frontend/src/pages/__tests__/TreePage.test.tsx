import { render, screen } from "@testing-library/react"
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import { TreePage } from "../TreePage"
import { useGraphStore } from "../../store/graphStore"
import { useInteractionStore } from "../../store/interactionStore"
import type { AppSession } from "../../App"

vi.mock("../../components/graph/CitationDetailPanel", () => ({
  CitationDetailPanel: () => <div data-testid="citation-detail-panel" />,
}))

vi.mock("../../components/graph/CitationGraphView", () => ({
  CitationGraphView: () => <div data-testid="citation-graph-view" />,
}))

vi.mock("../../components/graph/CitationPaperList", () => ({
  CitationPaperList: () => <div data-testid="citation-paper-list" />,
}))

vi.mock("../../components/graph/KnowledgeGraph", () => ({
  KnowledgeGraph: () => <div data-testid="knowledge-graph" />,
}))

vi.mock("../../components/overlay/ConfirmDialog", () => ({
  ConfirmDialog: () => <div data-testid="confirm-dialog" />,
}))

const session: AppSession = {
  projectId: "proj-1",
  topic: "Generative Pre-Training",
  intention: "learn",
  nodes: [
    {
      id: "paper-1",
      label: "Generative Pre-Training",
      description: "Paper node",
      status: "ongoing",
      depth: 0,
      complexity: 0,
      parent_id: null,
      children_ids: [],
    },
  ],
  edges: [],
  contentFiles: ["paper.pdf"],
  documentId: "doc-1",
}

describe("TreePage demo mode", () => {
  beforeEach(() => {
    useGraphStore.getState().reset()
    useInteractionStore.getState().resetDocument()
    useInteractionStore.getState().setDeploymentEnv("demo")
  })

  afterEach(() => {
    useInteractionStore.getState().setDeploymentEnv("local")
  })

  it("keeps the citation graph toggle enabled in demo mode (it doesn't touch Cognee/STT/TTS)", () => {
    render(
      <TreePage
        session={session}
        sendEvent={vi.fn()}
        onBack={vi.fn()}
        onStartStudying={vi.fn()}
        onNeedSetup={vi.fn()}
        onSessionUpdate={vi.fn()}
        active={true}
      />
    )

    const citationButton = screen.getByRole("button", { name: "Citation Graph" })

    expect(citationButton).not.toBeDisabled()
    expect(citationButton).toHaveAttribute("title", "Citation Graph")
  })
})
