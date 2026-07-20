import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { ResearchMateSettingsWindow } from "./ProjectStartWindow"

function baseControlRoom(observability?: unknown): any {
  return {
    project: {
      project_id: "p1",
      name: "Test Project",
      created_at: 0,
      updated_at: 0,
      files: [],
      intention: "",
      title: "",
      document_id: "",
    },
    brief: { text: "", updated_at: 0, source: "" },
    stats: {
      papers: 0,
      notes: 0,
      pinned_figures: 0,
      highlighted_passages: 0,
      commits: 0,
      recommendation_adds: 0,
      verified_citation_links: 0,
      unresolved_verified_references: 0,
    },
    live_log: [],
    settings_summary: { manual_profiles: 0, custom_skills: 0 },
    memory_status: { state: "cached" },
    debug_artifacts: [],
    observability,
  }
}

// The settings window fetches agent-control profile/skills data on mount;
// stub those out with harmless empty responses so the tests only exercise
// the Observability tab.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("/api/agent-control/profile")) {
        return { ok: true, json: async () => ({ student: {}, project: {} }) } as Response
      }
      if (url.includes("/api/agent-control/skills")) {
        return { ok: true, json: async () => ({ skills: [] }) } as Response
      }
      if (url.includes("/api/agent-control/preview")) {
        return { ok: true, json: async () => ({ composed_prompt: "" }) } as Response
      }
      return { ok: true, json: async () => ({}) } as Response
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function openObservabilityTab() {
  const tabButton = screen.getByRole("button", { name: "Observability" })
  fireEvent.click(tabButton)
}

describe("ResearchMateSettingsWindow Observability tab", () => {
  it("renders the nav item as Observability, not Memory", () => {
    render(
      <ResearchMateSettingsWindow
        projectId="p1"
        open
        onClose={() => {}}
        controlRoom={baseControlRoom(undefined)}
        onChanged={() => {}}
      />,
    )

    expect(screen.getByRole("button", { name: "Observability" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Memory" })).not.toBeInTheDocument()
  })

  it("renders sensibly with no crash when observability is undefined (pre-Task-5 cached data)", () => {
    render(
      <ResearchMateSettingsWindow
        projectId="p1"
        open
        onClose={() => {}}
        controlRoom={baseControlRoom(undefined)}
        onChanged={() => {}}
      />,
    )

    openObservabilityTab()

    expect(screen.getByText(/Not instrumented yet/i)).toBeInTheDocument()
    // Existing memory content must still render untouched.
    expect(screen.getByText("Cognee memory state")).toBeInTheDocument()
  })

  it("renders a not_observed message without fabricating zeroed stage data", () => {
    render(
      <ResearchMateSettingsWindow
        projectId="p1"
        open
        onClose={() => {}}
        controlRoom={baseControlRoom({
          status: "not_observed",
          latest_trace_id: null,
          pipeline_version: null,
          stages: {},
          retrieval: { success_count: 0, empty_count: 0, error_count: 0 },
          exporter: { mode: "local", suppressed_failures: 0 },
          signoz_url: null,
        })}
        onChanged={() => {}}
      />,
    )

    openObservabilityTab()

    expect(screen.getByText("Not yet observed")).toBeInTheDocument()
    expect(screen.getByText(/No operations recorded yet/i)).toBeInTheDocument()
    expect(screen.queryByText(/Stage latency/i)).not.toBeInTheDocument()
  })

  it("renders observed data: stages, retrieval counts, trace id, pipeline version", () => {
    render(
      <ResearchMateSettingsWindow
        projectId="p1"
        open
        onClose={() => {}}
        controlRoom={baseControlRoom({
          status: "observed",
          latest_trace_id: "abc123trace",
          pipeline_version: "rag-naive-v1",
          stages: {
            retrieval_ms: { p50: 12.3, p95: 45.6, count: 5 },
            vector_search_ms: { p50: 6.1, p95: 20.0, count: 5 },
          },
          retrieval: { success_count: 3, empty_count: 1, error_count: 1 },
          exporter: { mode: "local", suppressed_failures: 0 },
          signoz_url: null,
        })}
        onChanged={() => {}}
      />,
    )

    openObservabilityTab()

    expect(screen.getByText("Observed")).toBeInTheDocument()
    expect(screen.getByText("abc123trace")).toBeInTheDocument()
    expect(screen.getByText("rag-naive-v1")).toBeInTheDocument()
    expect(screen.getByText("retrieval_ms")).toBeInTheDocument()
    expect(screen.getByText("vector_search_ms")).toBeInTheDocument()
    expect(screen.getByText("3")).toBeInTheDocument()
    // No SigNoz link in local mode.
    expect(screen.queryByText(/View in SigNoz/i)).not.toBeInTheDocument()
  })

  it("shows a View in SigNoz link and degraded status when configured", () => {
    render(
      <ResearchMateSettingsWindow
        projectId="p1"
        open
        onClose={() => {}}
        controlRoom={baseControlRoom({
          status: "degraded",
          latest_trace_id: "trace-xyz",
          pipeline_version: null,
          stages: {},
          retrieval: { success_count: 0, empty_count: 0, error_count: 0 },
          exporter: { mode: "full", suppressed_failures: 2 },
          signoz_url: "http://127.0.0.1:8080",
        })}
        onChanged={() => {}}
      />,
    )

    openObservabilityTab()

    expect(screen.getByText("Degraded")).toBeInTheDocument()
    expect(screen.getByText(/View in SigNoz/i)).toBeInTheDocument()
    expect(screen.getByText("2")).toBeInTheDocument()
  })
})
