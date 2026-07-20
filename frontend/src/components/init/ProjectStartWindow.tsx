import { useCallback, useEffect, useRef, useState } from "react"
import type { CSSProperties, ReactNode } from "react"
import {
  ArrowRight,
  ArrowCounterClockwise as RotateCcw,
  ArrowsClockwise as RefreshCw,
  BookOpen,
  FileText,
  FloppyDisk as Save,
  GearSix as Settings,
  GitCommit,
  Highlighter,
  Image,
  Network,
  Pencil,
  Plus,
  Robot as Bot,
  SpinnerGap as Loader2,
  Terminal,
  Trash as Trash2,
  UploadSimple as Upload,
  X,
} from "@phosphor-icons/react"
import type { AppSession } from "../../App"
import { useInteractionStore } from "../../store/interactionStore"

interface ProjectFile {
  filename: string
  file_id: string
}

interface ProjectDetail {
  project_id: string
  name: string
  created_at: number
  updated_at: number
  files: ProjectFile[]
  intention: string
  title: string
  document_id: string
}

interface ActivityEvent {
  event_id?: string
  id?: string
  event_type: string
  message: string
  status: "running" | "ok" | "warning" | "error" | string
  created_at: number
  metadata?: Record<string, unknown>
}

interface ProjectStats {
  papers: number
  notes: number
  pinned_figures: number
  highlighted_passages: number
  commits: number
  recommendation_adds: number
  verified_citation_links: number
  unresolved_verified_references: number
}

interface ProjectBrief {
  text: string
  updated_at: number
  source: string
}

interface MemoryStatus {
  state: string
  profile_dataset?: boolean | null
  project_dataset?: boolean | null
  pending_count?: number
  inventory_ok?: boolean
  provenance_ok?: boolean
  export_ok?: boolean
  last_error?: string
  liveness?: {
    recent_operations?: Record<string, { state?: string; error?: string; updated_at?: number }>
  }
}

interface DebugArtifact {
  key: string
  label: string
  exists: boolean
  detail?: string
}

interface ObservabilityStageStat {
  p50: number
  p95: number
  count: number
}

interface ObservabilityData {
  status: "not_instrumented" | "not_observed" | "degraded" | "observed" | string
  latest_trace_id: string | null
  pipeline_version: string | null
  stages: Record<string, ObservabilityStageStat>
  retrieval: { success_count: number; empty_count: number; error_count: number }
  exporter: { mode: string; suppressed_failures: number }
  signoz_url: string | null
}

interface ControlRoomData {
  project: ProjectDetail
  brief: ProjectBrief
  stats: ProjectStats
  live_log: ActivityEvent[]
  settings_summary: { manual_profiles: number; custom_skills: number }
  memory_status: MemoryStatus
  debug_artifacts?: DebugArtifact[]
  observability?: ObservabilityData
}

interface ProjectStartCache {
  projects: ProjectDetail[]
  selectedId: string | null
  statusByProject: Record<string, ControlRoomData>
}

interface AgentProfile {
  student: { text: string; manual_text?: string; inferred_text?: string; updated_at?: number }
  project: { text: string; manual_text?: string; inferred_text?: string; updated_at?: number }
}

interface AgentSkill {
  id: string
  title: string
  agent_id: string
  procedure: string
  manual_text?: string
  inferred_text?: string
  default_text?: string
  updated_at?: number
}

interface PromptPreview {
  agent_id: string
  composed_prompt: string
  student_profile?: string
  project_profile?: string
  skill?: string
}

interface Props {
  onSessionReady: (session: AppSession) => void
  active?: boolean
}

const PROJECT_START_CACHE_KEY = "studybuddy_project_start_cache"

const panel: CSSProperties = {
  border: "1px solid #E8E0D5",
  borderRadius: 8,
  background: "#FFFFFF",
  padding: 18,
}

const primaryButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  border: "none",
  borderRadius: 7,
  background: "#1A3557",
  color: "#FAF7F2",
  padding: "9px 13px",
  fontWeight: 800,
  cursor: "pointer",
}

function formatDate(seconds: number): string {
  if (!seconds) return "Not yet"
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}

function formatTime(seconds: number): string {
  if (!seconds) return ""
  return new Date(seconds * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

async function readError(resp: Response, fallback: string): Promise<string> {
  const body = await resp.json().catch(() => null)
  return body?.detail || fallback
}

function logColor(status: string): string {
  if (status === "running") return "#A86B00"
  if (status === "warning") return "#9A5B00"
  if (status === "error") return "#A33A3A"
  return "#1F7A4D"
}

function StatTile({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  return (
    <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, padding: 12, background: "#FDFBF8", minHeight: 74 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#64748B", fontSize: 12, fontWeight: 800 }}>
        {icon}
        {label}
      </div>
      <div style={{ marginTop: 8, color: "#1A3557", fontSize: 24, fontWeight: 900, fontFamily: "'Libre Caslon Text', Georgia, serif" }}>
        {value}
      </div>
    </div>
  )
}

function observabilityStatusLabel(status: string): string {
  switch (status) {
    case "not_instrumented": return "Not instrumented"
    case "not_observed": return "Not yet observed"
    case "degraded": return "Degraded"
    case "observed": return "Observed"
    default: return status
  }
}

function observabilityStatusColor(status: string): string {
  if (status === "observed") return "#1F7A4D"
  if (status === "degraded") return "#9A5B00"
  if (status === "not_observed") return "#64748B"
  return "#94A3B8"
}

function ObservabilitySection({ data }: { data?: ObservabilityData }) {
  if (!data) {
    return (
      <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FDFBF8", padding: 14, color: "#64748B", fontSize: 13, lineHeight: 1.5 }}>
        <div style={{ color: "#1A3557", fontWeight: 900, fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 16, marginBottom: 4 }}>Observability</div>
        Not instrumented yet -- this project's status hasn't refreshed since the observability layer shipped.
      </div>
    )
  }

  const stageEntries = Object.entries(data.stages ?? {})
  const maxP50 = stageEntries.reduce((max, [, stat]) => Math.max(max, stat?.p50 ?? 0), 0)

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <h3 style={{ margin: 0, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Observability</h3>
        {data.signoz_url && (
          <button type="button" onClick={() => window.open(data.signoz_url as string, "_blank")} style={{ ...primaryButton, padding: "7px 10px", background: "#FFFFFF", color: "#1A3557", border: "1px solid #1A3557" }}>
            <ArrowRight size={14} /> View in SigNoz
          </button>
        )}
      </div>
      <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FDFBF8", padding: 14, color: "#334155", fontSize: 13, lineHeight: 1.5 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ color: "#64748B", fontWeight: 900, fontSize: 12 }}>Telemetry status</div>
            <div style={{ color: observabilityStatusColor(data.status), fontSize: 20, fontWeight: 900, fontFamily: "'Libre Caslon Text', Georgia, serif" }}>{observabilityStatusLabel(data.status)}</div>
          </div>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            <div>
              <div style={{ color: "#64748B", fontWeight: 900, fontSize: 12 }}>Exporter mode</div>
              <div style={{ color: "#1A3557", fontSize: 13, fontWeight: 800 }}>{data.exporter?.mode ?? "unknown"}</div>
            </div>
            <div>
              <div style={{ color: "#64748B", fontWeight: 900, fontSize: 12 }}>Suppressed failures</div>
              <div style={{ color: (data.exporter?.suppressed_failures ?? 0) > 0 ? "#9A5B00" : "#1A3557", fontSize: 13, fontWeight: 800 }}>{data.exporter?.suppressed_failures ?? 0}</div>
            </div>
            <div>
              <div style={{ color: "#64748B", fontWeight: 900, fontSize: 12 }}>Pipeline version</div>
              <div style={{ color: "#1A3557", fontSize: 13, fontWeight: 800 }}>{data.pipeline_version ?? "n/a"}</div>
            </div>
            <div>
              <div style={{ color: "#64748B", fontWeight: 900, fontSize: 12 }}>Latest trace</div>
              <div style={{ color: "#1A3557", fontSize: 13, fontWeight: 800, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>{data.latest_trace_id ?? "n/a"}</div>
            </div>
          </div>
        </div>
        {(data.status === "not_observed" || data.status === "not_instrumented") && (
          <div style={{ marginTop: 8, color: "#64748B" }}>
            {data.status === "not_instrumented"
              ? "Telemetry is switched off for this session -- no operations are being recorded."
              : "No operations recorded yet -- interact with the project (chat, retrieval, memory) to populate this view."}
          </div>
        )}
      </div>
      {stageEntries.length > 0 && (
        <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, overflow: "hidden" }}>
          <div style={{ padding: "9px 12px", borderBottom: "1px solid #F0E8DE", color: "#64748B", fontSize: 12, fontWeight: 900 }}>
            Stage latency, relative to the slowest stage (p50 / p95 ms)
          </div>
          {stageEntries.map(([name, stat]) => (
            <div key={name} style={{ display: "grid", gridTemplateColumns: "170px 1fr 150px", gap: 10, padding: "9px 12px", borderBottom: "1px solid #F0E8DE", fontSize: 13, alignItems: "center" }}>
              <strong style={{ color: "#1A3557" }}>{name}</strong>
              <div style={{ height: 8, background: "#F0E8DE", borderRadius: 4, overflow: "hidden" }}>
                <div style={{ height: "100%", width: `${maxP50 > 0 ? Math.max(4, ((stat?.p50 ?? 0) / maxP50) * 100) : 0}%`, background: "#1A3557" }} />
              </div>
              <span style={{ color: "#64748B" }}>{(stat?.p50 ?? 0).toFixed(1)} / {(stat?.p95 ?? 0).toFixed(1)} ({stat?.count ?? 0})</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
        <StatTile icon={<Bot size={14} />} label="Retrieval success" value={data.retrieval?.success_count ?? 0} />
        <StatTile icon={<Bot size={14} />} label="Retrieval empty" value={data.retrieval?.empty_count ?? 0} />
        <StatTile icon={<Bot size={14} />} label="Retrieval error" value={data.retrieval?.error_count ?? 0} />
      </div>
    </div>
  )
}

function prettyMemoryOp(name: string): string {
  return name
    .replace(/^flush_project_[a-f0-9-]+$/i, "Flush project memory")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
}

function loadProjectStartCache(): ProjectStartCache {
  try {
    const raw = localStorage.getItem(PROJECT_START_CACHE_KEY)
    if (!raw) {
      return { projects: [], selectedId: null, statusByProject: {} }
    }
    const parsed = JSON.parse(raw) as Partial<ProjectStartCache>
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects as ProjectDetail[] : [],
      selectedId: typeof parsed.selectedId === "string" ? parsed.selectedId : null,
      statusByProject: parsed.statusByProject && typeof parsed.statusByProject === "object"
        ? parsed.statusByProject as Record<string, ControlRoomData>
        : {},
    }
  } catch {
    return { projects: [], selectedId: null, statusByProject: {} }
  }
}

function saveProjectStartCache(cache: ProjectStartCache): void {
  try {
    localStorage.setItem(PROJECT_START_CACHE_KEY, JSON.stringify(cache))
  } catch (err) {
    console.warn("[ProjectStartWindow] Could not persist cached state.", err)
  }
}

function statusBadge(status: string): CSSProperties {
  const color = logColor(status)
  return {
    display: "inline-flex",
    alignItems: "center",
    width: "fit-content",
    border: `1px solid ${color}`,
    color,
    borderRadius: 999,
    padding: "3px 8px",
    fontSize: 12,
    fontWeight: 900,
    background: "#FFFFFF",
  }
}

function ProfileEmptyState({ scope }: { scope: "student" | "project" }) {
  return (
    <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FDFBF8", padding: 12, color: "#64748B", fontSize: 13, lineHeight: 1.45 }}>
      <strong style={{ color: "#1A3557" }}>{scope === "student" ? "No student profile memory yet." : "No project profile memory yet."}</strong>
      <div style={{ marginTop: 4 }}>
        {scope === "student"
          ? "This fills from explicit notes you save here and durable learner signals ResearchMate extracts after commits."
          : "This fills from explicit project notes you save here and stable project direction ResearchMate extracts after commits."}
      </div>
    </div>
  )
}

export function ResearchMateSettingsWindow({
  projectId,
  open,
  onClose,
  controlRoom,
  onChanged,
}: {
  projectId: string
  open: boolean
  onClose: () => void
  controlRoom: ControlRoomData | null
  onChanged: () => void
}) {
  const [tab, setTab] = useState<"student" | "project" | "skills" | "debug">("student")
  const [skills, setSkills] = useState<AgentSkill[]>([])
  const [selectedSkillId, setSelectedSkillId] = useState("tutor")
  const [studentText, setStudentText] = useState("")
  const [projectText, setProjectText] = useState("")
  const [profileState, setProfileState] = useState<AgentProfile | null>(null)
  const [skillText, setSkillText] = useState("")
  const [promptPreview, setPromptPreview] = useState<PromptPreview | null>(null)
  const [settingsStatus, setSettingsStatus] = useState<ControlRoomData | null>(null)
  const [promptLoading, setPromptLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const selectedSkill = skills.find((skill) => skill.id === selectedSkillId) ?? skills[0] ?? null
  const visibleControlRoom = settingsStatus ?? controlRoom

  const load = useCallback(async () => {
    if (!open) return
    setBusy(true)
    setError("")
    try {
      const [profileResp, skillsResp] = await Promise.all([
        fetch(`/api/agent-control/profile?project_id=${projectId}`),
        fetch(`/api/agent-control/skills?project_id=${projectId}`),
      ])
      if (!profileResp.ok) throw new Error(await readError(profileResp, "Could not load profile"))
      if (!skillsResp.ok) throw new Error(await readError(skillsResp, "Could not load skills"))
      const nextProfile = await profileResp.json() as AgentProfile
      const nextSkills = (await skillsResp.json()).skills as AgentSkill[]
      setProfileState(nextProfile)
      setSkills(nextSkills)
      setStudentText(nextProfile.student?.text ?? "")
      setProjectText(nextProfile.project?.text ?? "")
      const nextSkill = nextSkills.find((skill) => skill.id === selectedSkillId) ?? nextSkills[0] ?? null
      setSelectedSkillId(nextSkill?.id ?? "tutor")
      setSkillText(nextSkill?.procedure ?? "")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [open, projectId, selectedSkillId])

  useEffect(() => { void load() }, [load])
  useEffect(() => { if (selectedSkill) setSkillText(selectedSkill.procedure) }, [selectedSkill?.id])
  useEffect(() => {
    if (!open || !selectedSkill) return
    let cancelled = false
    setPromptLoading(true)
    setPromptPreview(null)
    fetch("/api/agent-control/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: projectId, agent_id: selectedSkill.agent_id }),
    })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(await readError(resp, "Could not load prompt preview"))
        return resp.json() as Promise<PromptPreview>
      })
      .then((body) => { if (!cancelled) setPromptPreview(body) })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!cancelled) setPromptLoading(false) })
    return () => { cancelled = true }
  }, [open, projectId, selectedSkill?.agent_id, selectedSkill?.id])

  if (!open) return null

  const saveProfile = async (scope: "student" | "project") => {
    setBusy(true)
    try {
      const resp = await fetch("/api/agent-control/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, scope, text: scope === "student" ? studentText : projectText, source: "manual" }),
      })
      if (!resp.ok) throw new Error(await readError(resp, "Could not save profile"))
      await load()
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const saveSkill = async () => {
    if (!selectedSkill) return
    setBusy(true)
    try {
      const resp = await fetch(`/api/agent-control/skills/${selectedSkill.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, procedure: skillText, source: "manual" }),
      })
      if (!resp.ok) throw new Error(await readError(resp, "Could not save skill"))
      await load()
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const reset = async (scope: string) => {
    if (!window.confirm(scope === "all" ? "Reset every ResearchMate setting to default?" : `Reset ${scope} to default?`)) return
    setBusy(true)
    try {
      const resp = await fetch("/api/agent-control/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, scope }),
      })
      if (!resp.ok) throw new Error(await readError(resp, "Could not reset settings"))
      await load()
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const inspectMemory = async () => {
    setBusy(true)
    setError("")
    try {
      const resp = await fetch(`/api/projects/${projectId}/control-room?fast=false`, { signal: AbortSignal.timeout(30000) })
      if (!resp.ok) throw new Error(await readError(resp, "Could not inspect memory"))
      setSettingsStatus(await resp.json() as ControlRoomData)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const nav = [
    ["student", "Student profile"],
    ["project", "Project profile"],
    ["skills", "Agent skills"],
    ["debug", "Observability"],
  ] as const

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 80, background: "rgba(26, 18, 10, 0.22)", display: "grid", placeItems: "center", padding: 28 }}>
      <div style={{ width: "min(1120px, 96vw)", height: "min(760px, 90vh)", background: "#FFFFFF", border: "1px solid #D7CCBE", borderRadius: 10, boxShadow: "0 24px 80px rgba(26,53,87,0.22)", display: "grid", gridTemplateColumns: "250px minmax(0, 1fr)", overflow: "hidden" }}>
        <aside style={{ background: "#F8F3EC", borderRight: "1px solid #E8E0D5", padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <h2 style={{ margin: 0, color: "#1A3557", fontSize: 23, fontFamily: "'Libre Caslon Text', Georgia, serif" }}>ResearchMate Settings</h2>
            <p style={{ margin: "6px 0 0", color: "#64748B", fontSize: 13, lineHeight: 1.4 }}>
              Edit how ResearchMate reads this project. Reset anything that stops feeling useful.
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {nav.map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)} style={{ textAlign: "left", border: tab === id ? "1.5px solid #1A3557" : "1px solid #E8E0D5", background: tab === id ? "#FFFFFF" : "#FDFBF8", color: "#1A3557", borderRadius: 7, padding: "10px 11px", fontWeight: 800, cursor: "pointer" }}>
                {label}
              </button>
            ))}
          </div>
          <button onClick={() => void reset("all")} disabled={busy} style={{ marginTop: "auto", display: "inline-flex", alignItems: "center", gap: 7, justifyContent: "center", border: "1px solid #A33A3A", background: "#FFF5F5", color: "#A33A3A", borderRadius: 7, padding: "9px 10px", fontWeight: 800, cursor: "pointer" }}>
            <RotateCcw size={15} /> Reset all to defaults
          </button>
        </aside>

        <section style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
          <header style={{ height: 58, borderBottom: "1px solid #E8E0D5", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 18px" }}>
            <div style={{ color: "#64748B", fontSize: 13 }}>{busy ? "Saving changes..." : "Changes affect future ResearchMate responses."}</div>
            <button onClick={onClose} aria-label="Close ResearchMate Settings" style={{ border: "none", background: "transparent", color: "#64748B", cursor: "pointer" }}>
              <X size={20} />
            </button>
          </header>
          <div style={{ flex: 1, overflow: "auto", padding: 20 }}>
            {error && <div style={{ marginBottom: 12, color: "#A33A3A", background: "#FFF5F5", border: "1px solid #F3B4B4", borderRadius: 7, padding: 10 }}>{error}</div>}
            {tab === "student" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {!profileState?.student?.manual_text && !profileState?.student?.inferred_text && <ProfileEmptyState scope="student" />}
                <EditorPane
                  title="Student profile"
                  description="How ResearchMate should adapt to the student across explanations, questions, and recommendations."
                  value={studentText}
                  onChange={setStudentText}
                  onSave={() => void saveProfile("student")}
                  onReset={() => void reset("profiles")}
                  busy={busy}
                />
              </div>
            )}
            {tab === "project" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {!profileState?.project?.manual_text && !profileState?.project?.inferred_text && <ProfileEmptyState scope="project" />}
                <EditorPane
                  title="Project profile"
                  description="What ResearchMate should remember about this project: scope, priorities, preferred framing, and research direction."
                  value={projectText}
                  onChange={setProjectText}
                  onSave={() => void saveProfile("project")}
                  onReset={() => void reset("profiles")}
                  busy={busy}
                />
              </div>
            )}
            {tab === "skills" && (
              <div style={{ display: "grid", gridTemplateColumns: "220px minmax(0, 1fr)", gap: 14 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  {skills.map((skill) => (
                    <button key={skill.id} onClick={() => setSelectedSkillId(skill.id)} style={{ textAlign: "left", border: selectedSkill?.id === skill.id ? "1.5px solid #1A3557" : "1px solid #E8E0D5", background: selectedSkill?.id === skill.id ? "#EEF3F8" : "#FFFFFF", color: "#1A3557", borderRadius: 7, padding: 10, fontWeight: 800, cursor: "pointer" }}>
                      {skill.title}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
                  <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FDFBF8", overflow: "hidden" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", borderBottom: "1px solid #EEE4D8", color: "#1A3557", fontWeight: 900 }}>
                      <span>Effective prompt</span>
                      <span style={{ color: "#64748B", fontSize: 12, fontWeight: 700 }}>{promptLoading ? "Loading..." : selectedSkill?.agent_id ?? "agent"}</span>
                    </div>
                    <pre style={{ margin: 0, padding: 12, maxHeight: 210, overflow: "auto", whiteSpace: "pre-wrap", color: "#25364A", fontSize: 12, lineHeight: 1.45, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>
                      {promptPreview?.composed_prompt || "Open a skill to inspect the prompt ResearchMate will use."}
                    </pre>
                  </div>
                  <EditorPane
                    title={selectedSkill?.title ?? "Agent skill"}
                    description="Internal instruction used by this agent. Keep it short, operational, and grounded in project material."
                    value={skillText}
                    onChange={setSkillText}
                    onSave={() => void saveSkill()}
                    onReset={() => void reset("skills")}
                    busy={busy || !selectedSkill}
                    monospace
                  />
                </div>
              </div>
            )}
            {tab === "debug" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <ObservabilitySection data={visibleControlRoom?.observability} />
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <h3 style={{ margin: 0, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Memory</h3>
                  <button onClick={() => void inspectMemory()} disabled={busy} style={{ display: "inline-flex", alignItems: "center", gap: 7, border: "1px solid #1A3557", background: "#FFFFFF", color: "#1A3557", borderRadius: 7, padding: "7px 10px", fontWeight: 800, cursor: busy ? "not-allowed" : "pointer" }}>
                    {busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Inspect memory
                  </button>
                </div>
                <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FDFBF8", padding: 14, color: "#334155", fontSize: 13, lineHeight: 1.5 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <div style={{ color: "#64748B", fontWeight: 900, fontSize: 12 }}>Cognee memory state</div>
                      <div style={{ color: "#1A3557", fontSize: 20, fontWeight: 900, fontFamily: "'Libre Caslon Text', Georgia, serif" }}>{visibleControlRoom?.memory_status?.state ?? "unknown"}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button type="button" onClick={() => window.open(`/api/memory/graph?scope=project&project_id=${encodeURIComponent(projectId)}`, "_blank")} style={{ ...primaryButton, padding: "7px 10px", background: "#FFFFFF", color: "#1A3557", border: "1px solid #1A3557" }}>
                        <Network size={14} /> Open graph
                      </button>
                      <button type="button" onClick={() => window.open(`/api/memory/provenance?project_id=${encodeURIComponent(projectId)}`, "_blank")} style={{ ...primaryButton, padding: "7px 10px", background: "#FFFFFF", color: "#1A3557", border: "1px solid #1A3557" }}>
                        <FileText size={14} /> Provenance
                      </button>
                      <button type="button" onClick={() => window.open(`/api/memory/export?project_id=${encodeURIComponent(projectId)}`, "_blank")} style={{ ...primaryButton, padding: "7px 10px", background: "#FFFFFF", color: "#1A3557", border: "1px solid #1A3557" }}>
                        <Terminal size={14} /> Export
                      </button>
                    </div>
                  </div>
                  {visibleControlRoom?.memory_status?.last_error && <div style={{ marginTop: 8, color: "#8A5A16" }}>{visibleControlRoom.memory_status.last_error}</div>}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                  <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FFFFFF", padding: 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#64748B", fontSize: 12, fontWeight: 900 }}><Bot size={14} /> Stored datasets</div>
                    <div style={{ marginTop: 10, display: "grid", gap: 8, color: "#1A3557", fontSize: 13 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Student profile memory</span><strong>{visibleControlRoom?.memory_status?.profile_dataset ? "present" : "empty"}</strong></div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Project memory</span><strong>{visibleControlRoom?.memory_status?.project_dataset ? "present" : "empty"}</strong></div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Pending review</span><strong>{visibleControlRoom?.memory_status?.pending_count ?? 0}</strong></div>
                    </div>
                  </div>
                  <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, background: "#FFFFFF", padding: 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#64748B", fontSize: 12, fontWeight: 900 }}><Terminal size={14} /> Native inspection</div>
                    <div style={{ marginTop: 10, display: "grid", gap: 8, color: "#1A3557", fontSize: 13 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Schema inventory</span><strong>{visibleControlRoom?.memory_status?.inventory_ok ? "available" : "not yet"}</strong></div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Provenance graph</span><strong>{visibleControlRoom?.memory_status?.provenance_ok ? "available" : "not yet"}</strong></div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Memory export</span><strong>{visibleControlRoom?.memory_status?.export_ok ? "available" : "not yet"}</strong></div>
                    </div>
                  </div>
                </div>
                {visibleControlRoom?.memory_status?.liveness?.recent_operations && (
                  <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, overflow: "hidden" }}>
                    <div style={{ padding: "9px 12px", borderBottom: "1px solid #F0E8DE", color: "#64748B", fontSize: 12, fontWeight: 900 }}>Recent memory operations</div>
                    {Object.entries(visibleControlRoom.memory_status.liveness.recent_operations).map(([name, op]) => (
                      <div key={name} style={{ display: "grid", gridTemplateColumns: "minmax(170px, 1fr) 100px minmax(0, 1.5fr)", gap: 10, padding: "9px 12px", borderBottom: "1px solid #F0E8DE", fontSize: 13, alignItems: "center" }}>
                        <strong style={{ color: "#1A3557" }}>{prettyMemoryOp(name)}</strong>
                        <span style={statusBadge(op.state === "error" ? "error" : op.state === "running" ? "running" : "ok")}>{op.state ?? "unknown"}</span>
                        <span style={{ color: "#64748B" }}>{op.error ?? ""}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ border: "1px solid #E8E0D5", borderRadius: 8, overflow: "hidden" }}>
                  <div style={{ padding: "9px 12px", borderBottom: "1px solid #F0E8DE", color: "#64748B", fontSize: 12, fontWeight: 900 }}>Recent memory activity</div>
                  {(visibleControlRoom?.live_log ?? []).filter((item) => /memory|cognee|commit|citation|persona/i.test(`${item.event_type} ${item.message}`)).slice(0, 8).map((item) => (
                    <div key={item.event_id ?? `${item.event_type}-${item.created_at}`} style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: 10, padding: "9px 12px", borderBottom: "1px solid #F0E8DE", fontSize: 13 }}>
                      <strong style={{ color: logColor(item.status) }}>{item.status}</strong>
                      <span style={{ color: "#1A3557" }}>{item.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function EditorPane({
  title,
  description,
  value,
  onChange,
  onSave,
  onReset,
  busy,
  monospace = false,
}: {
  title: string
  description: string
  value: string
  onChange: (value: string) => void
  onSave: () => void
  onReset: () => void
  busy: boolean
  monospace?: boolean
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div>
        <h3 style={{ margin: 0, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 22 }}>{title}</h3>
        <p style={{ margin: "5px 0 0", color: "#64748B", lineHeight: 1.45, fontSize: 13 }}>{description}</p>
      </div>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={16}
        style={{ width: "100%", boxSizing: "border-box", border: "1px solid #D7CCBE", borderRadius: 8, padding: 12, resize: "vertical", fontSize: 13, lineHeight: 1.5, fontFamily: monospace ? "ui-monospace, SFMono-Regular, Consolas, monospace" : "system-ui, sans-serif" }}
      />
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={onSave} disabled={busy} style={primaryButton}>
          <Save size={15} /> Save changes
        </button>
        <button onClick={onReset} disabled={busy} style={{ border: "1px solid #D7CCBE", background: "#FFFFFF", color: "#1A3557", borderRadius: 7, padding: "8px 11px", fontWeight: 800, cursor: "pointer" }}>
          Reset section
        </button>
      </div>
    </div>
  )
}

export function ProjectStartWindow({ onSessionReady, active = true }: Props) {
  const setDeploymentEnv = useInteractionStore((s) => s.setDeploymentEnv)
  const isDemoMode = useInteractionStore((s) => s.isDemoMode)
  const [cachedStartState] = useState(() => loadProjectStartCache())
  const [backendReady, setBackendReady] = useState(false)
  const [projects, setProjects] = useState<ProjectDetail[]>(() => cachedStartState.projects)
  const [selectedId, setSelectedId] = useState<string | null>(() => cachedStartState.selectedId)
  const [newName, setNewName] = useState("")
  const [creating, setCreating] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [removingFileId, setRemovingFileId] = useState<string | null>(null)
  const [editingProject, setEditingProject] = useState(false)
  const [projectNameDraft, setProjectNameDraft] = useState("")
  const [updatingProject, setUpdatingProject] = useState(false)
  const [deletingProject, setDeletingProject] = useState(false)
  const [error, setError] = useState("")
  const [narration, setNarration] = useState(() => cachedStartState.projects.length > 0 ? "Updating..." : "Checking local backend")
  const [statusByProject, setStatusByProject] = useState<Record<string, ControlRoomData>>(() => cachedStartState.statusByProject)
  const [statusLoading, setStatusLoading] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const selectedProject = projects.find((project) => project.project_id === selectedId) ?? projects[0] ?? null
  const status = selectedProject ? statusByProject[selectedProject.project_id] ?? null : null

  useEffect(() => {
    saveProjectStartCache({ projects, selectedId, statusByProject })
  }, [projects, selectedId, statusByProject])

  useEffect(() => {
    setProjectNameDraft(selectedProject?.name ?? "")
    setEditingProject(false)
  }, [selectedProject?.project_id, selectedProject?.name])

  const refreshProjects = useCallback(async () => {
    const resp = await fetch("/projects")
    if (!resp.ok) throw new Error(await readError(resp, "Failed to load projects"))
    const body = await resp.json()
    const items = (body.items ?? []) as ProjectDetail[]
    setProjects(items)
    setSelectedId((current) => current && items.some((project) => project.project_id === current) ? current : items[0]?.project_id ?? null)
  }, [])

  const refreshStatus = useCallback(async (projectId: string) => {
    setStatusLoading(true)
    try {
      const resp = await fetch(`/api/projects/${projectId}/control-room`)
      if (!resp.ok) throw new Error(await readError(resp, "Failed to load project status"))
      const nextStatus = await resp.json() as ControlRoomData
      setStatusByProject((current) => ({ ...current, [projectId]: nextStatus }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!active) return
    let alive = true
    const poll = async () => {
      try {
        const resp = await fetch("/api/health", { signal: AbortSignal.timeout(2000) })
        if (!alive) return
        if (resp.ok) {
          const data = await resp.json().catch(() => null)
          if (data?.deployment_env) setDeploymentEnv(data.deployment_env)
          setBackendReady(true)
          setNarration("Updating...")
          let refreshed = true
          void refreshProjects()
            .catch((err) => {
              refreshed = false
              if (alive) {
                setError(err instanceof Error ? err.message : String(err))
              }
            })
            .finally(() => {
              if (alive && refreshed) setNarration("Ready")
            })
          return
        }
      } catch {
        // Keep polling while the Python backend starts.
      }
      if (alive) setTimeout(poll, 1000)
    }
    poll()
    return () => { alive = false }
  }, [active, refreshProjects, setDeploymentEnv])

  useEffect(() => {
    if (!active) return
    if (!backendReady || !selectedProject) return
    void refreshStatus(selectedProject.project_id)
    if (isDemoMode) return
    const timer = window.setInterval(() => void refreshStatus(selectedProject.project_id), 5000)
    return () => window.clearInterval(timer)
  }, [active, backendReady, isDemoMode, refreshStatus, selectedProject])

  const createProject = async () => {
    if (!backendReady || creating) return
    setCreating(true)
    setError("")
    setNarration("Creating project")
    try {
      const resp = await fetch("/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim() || "Untitled Project", intention: "learn" }),
      })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to create project"))
      const project = await resp.json() as ProjectDetail
      setProjects((current) => [project, ...current])
      setSelectedId(project.project_id)
      setNewName("")
      setNarration("Project created")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setNarration("Project creation failed")
    } finally {
      setCreating(false)
    }
  }

  const pollIngest = async (projectId: string) => {
    for (let i = 0; i < 30; i += 1) {
      const resp = await fetch(`/session/ingest-status/${projectId}`).catch(() => null)
      const ingest = resp?.ok ? ((await resp.json().catch(() => null))?.status as string | undefined) : undefined
      if (ingest === "ready") {
        setNarration("Material ready")
        await refreshStatus(projectId)
        return
      }
      if (ingest === "error") {
        setNarration("Material processing needs attention")
        await refreshStatus(projectId)
        return
      }
      setNarration(ingest === "chunking" ? "Chunking material" : "Preparing material")
      await new Promise((resolve) => setTimeout(resolve, 900))
    }
    setNarration("Material is still processing")
    await refreshStatus(projectId)
  }

  const addFiles = async (incoming: FileList | null) => {
    if (!selectedProject || !incoming?.length || uploading) return
    setUploading(true)
    setError("")
    setNarration("Uploading papers")
    try {
      const form = new FormData()
      Array.from(incoming).forEach((file) => form.append("files", file))
      const resp = await fetch(`/projects/${selectedProject.project_id}/files`, { method: "POST", body: form })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to add papers"))
      const project = await resp.json() as ProjectDetail
      setProjects((current) => current.map((item) => item.project_id === project.project_id ? project : item))
      await pollIngest(project.project_id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setNarration("Upload failed")
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const removeFile = async (fileId: string) => {
    if (!selectedProject || removingFileId) return
    setRemovingFileId(fileId)
    setError("")
    setNarration("Removing paper")
    try {
      const resp = await fetch(`/projects/${selectedProject.project_id}/files/${fileId}`, { method: "DELETE" })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to remove paper"))
      const project = await resp.json() as ProjectDetail
      setProjects((current) => current.map((item) => item.project_id === project.project_id ? project : item))
      setNarration(project.files.length ? "Material pool updated" : "Project is empty")
      await refreshStatus(project.project_id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setNarration("Remove failed")
    } finally {
      setRemovingFileId(null)
    }
  }

  const saveProjectDetails = async () => {
    if (!selectedProject || updatingProject) return
    setUpdatingProject(true)
    setError("")
    setNarration("Saving project details")
    try {
      const resp = await fetch(`/projects/${selectedProject.project_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: projectNameDraft.trim() || "Untitled Project" }),
      })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to update project"))
      const project = await resp.json() as ProjectDetail
      setProjects((current) => current.map((item) => item.project_id === project.project_id ? project : item))
      setProjectNameDraft(project.name)
      setEditingProject(false)
      setNarration("Project details saved")
      await refreshStatus(project.project_id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setNarration("Project update failed")
    } finally {
      setUpdatingProject(false)
    }
  }

  const deleteSelectedProject = async () => {
    if (!selectedProject || deletingProject) return
    const confirmed = window.confirm(`Delete "${selectedProject.name}"? This removes the project and its uploaded material. Cached shared artifacts may remain on disk.`)
    if (!confirmed) return
    setDeletingProject(true)
    setError("")
    setNarration("Deleting project")
    try {
      const deletedId = selectedProject.project_id
      const resp = await fetch(`/projects/${deletedId}`, { method: "DELETE" })
      if (!resp.ok) throw new Error(await readError(resp, "Failed to delete project"))
      setProjects((current) => {
        const remaining = current.filter((project) => project.project_id !== deletedId)
        setSelectedId(remaining[0]?.project_id ?? null)
        return remaining
      })
      setStatusByProject((current) => {
        const next = { ...current }
        delete next[deletedId]
        return next
      })
      setNarration("Project deleted")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setNarration("Project deletion failed")
    } finally {
      setDeletingProject(false)
    }
  }

  const openProject = () => {
    if (!selectedProject || selectedProject.files.length === 0) return
    onSessionReady({
      projectId: selectedProject.project_id,
      topic: selectedProject.name || selectedProject.title || "Untitled Project",
      intention: selectedProject.intention || "learn",
      nodes: [],
      edges: [],
      contentFiles: selectedProject.files.map((file) => file.filename),
      papers: selectedProject.files,
      documentId: selectedProject.document_id || "",
    })
  }

  const stats = status?.stats ?? {
    papers: selectedProject?.files.length ?? 0,
    notes: 0,
    pinned_figures: 0,
    highlighted_passages: 0,
    commits: 0,
    recommendation_adds: 0,
    verified_citation_links: 0,
    unresolved_verified_references: 0,
  }
  const liveLog = status?.live_log ?? []

  return (
    <div style={{ minHeight: "100vh", background: "#FAF7F2", color: "#1A1A2E", display: "flex", flexDirection: "column" }}>
      <header style={{ height: 72, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 28px", borderBottom: "1px solid #E8E0D5", background: "#FFFFFF" }}>
        <div>
          <div style={{ fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 26, fontWeight: 700, color: "#1A3557" }}>ResearchMate</div>
          <div style={{ fontSize: 13, color: "#6B7280", marginTop: 2 }}>Your agentic research partner.</div>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8, color: backendReady ? "#1F7A4D" : "#9CA3AF", fontSize: 13, fontWeight: 700 }}>
          {backendReady ? <RefreshCw size={14} /> : <Loader2 size={14} className="spin" />}
          {narration}
        </div>
      </header>

      <main style={{ flex: 1, display: "grid", gridTemplateColumns: "320px minmax(0, 1fr)", minHeight: 0 }}>
        <aside style={{ borderRight: "1px solid #E8E0D5", background: "#FFFFFF", padding: 18, display: "flex", flexDirection: "column", gap: 16, minHeight: 0 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <input value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void createProject() }} placeholder="New project name" disabled={!backendReady || creating} style={{ flex: 1, minWidth: 0, border: "1px solid #E8E0D5", borderRadius: 6, padding: "8px 10px", fontSize: 14, background: "#FAF7F2" }} />
            <button onClick={createProject} disabled={!backendReady || creating} title="Create project" style={{ width: 38, height: 38, borderRadius: 6, border: "none", background: backendReady ? "#1A3557" : "#E8E0D5", color: "#FAF7F2", display: "grid", placeItems: "center", cursor: backendReady ? "pointer" : "not-allowed" }}>
              {creating ? <Loader2 size={16} className="spin" /> : <Plus size={17} />}
            </button>
          </div>

          <div style={{ flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
            {!backendReady && <p style={{ color: "#9CA3AF", margin: 0, fontSize: 14 }}>Starting local services...</p>}
            {backendReady && projects.length === 0 && <p style={{ color: "#9CA3AF", margin: 0, fontSize: 14 }}>No projects yet. Name one above to begin.</p>}
            {projects.map((project) => (
              <button key={project.project_id} onClick={() => setSelectedId(project.project_id)} style={{ textAlign: "left", border: selectedProject?.project_id === project.project_id ? "1.5px solid #1A3557" : "1px solid #E8E0D5", background: selectedProject?.project_id === project.project_id ? "#EEF3F8" : "#FFFFFF", borderRadius: 7, padding: 12, cursor: "pointer" }}>
                <div style={{ color: "#1A3557", fontWeight: 800, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{project.name}</div>
                <div style={{ color: "#6B7280", fontSize: 12, marginTop: 4 }}>{project.files.length} paper{project.files.length === 1 ? "" : "s"} - {formatDate(project.updated_at)}</div>
              </button>
            ))}
          </div>
        </aside>

        <section style={{ padding: 28, display: "flex", flexDirection: "column", gap: 18, minWidth: 0, overflow: "auto" }}>
          {error && (
            <div style={{ border: "1px solid #F3B4B4", background: "#FFF5F5", color: "#A33A3A", borderRadius: 7, padding: "10px 12px", fontSize: 14, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span>{error}</span>
              <button onClick={() => setError("")} style={{ border: "none", background: "transparent", color: "#A33A3A", cursor: "pointer", padding: 0 }} aria-label="Dismiss error"><X size={16} /></button>
            </div>
          )}

          {selectedProject ? (
            <>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {editingProject ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, maxWidth: 720 }}>
                      <input
                        value={projectNameDraft}
                        onChange={(event) => setProjectNameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void saveProjectDetails()
                          if (event.key === "Escape") {
                            setProjectNameDraft(selectedProject.name)
                            setEditingProject(false)
                          }
                        }}
                        autoFocus
                        style={{ flex: 1, minWidth: 0, border: "1px solid #D7CCBE", borderRadius: 7, background: "#FFFFFF", color: "#1A3557", padding: "8px 10px", fontSize: 24, fontWeight: 800, fontFamily: "'Libre Caslon Text', Georgia, serif" }}
                      />
                      <button onClick={() => void saveProjectDetails()} disabled={updatingProject} title="Save project name" style={{ ...primaryButton, padding: "9px 11px" }}>
                        {updatingProject ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
                      </button>
                      <button onClick={() => { setProjectNameDraft(selectedProject.name); setEditingProject(false) }} title="Cancel edit" style={{ border: "1px solid #D7CCBE", background: "#FFFFFF", color: "#64748B", borderRadius: 7, padding: 9, display: "grid", placeItems: "center", cursor: "pointer" }}>
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      <h1 style={{ margin: 0, fontFamily: "'Libre Caslon Text', Georgia, serif", fontSize: 34, color: "#1A3557", letterSpacing: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{selectedProject.name}</h1>
                      <button onClick={() => setEditingProject(true)} title="Edit project name" style={{ border: "1px solid #D7CCBE", background: "#FFFFFF", color: "#1A3557", borderRadius: 7, padding: 7, display: "grid", placeItems: "center", cursor: "pointer", flexShrink: 0 }}>
                        <Pencil size={15} />
                      </button>
                    </div>
                  )}
                  <p style={{ color: "#6B7280", margin: "6px 0 0", fontSize: 15 }}>Resume from what you studied, marked, connected, and changed.</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  <button onClick={() => void deleteSelectedProject()} disabled={deletingProject} title="Delete project" style={{ border: "1px solid #F3B4B4", background: "#FFF5F5", color: "#A33A3A", borderRadius: 7, padding: "9px 11px", display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 800, cursor: deletingProject ? "wait" : "pointer" }}>
                    {deletingProject ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                    Delete
                  </button>
                  <button onClick={openProject} disabled={selectedProject.files.length === 0} style={{ ...primaryButton, background: selectedProject.files.length ? "#1A3557" : "#E8E0D5", color: selectedProject.files.length ? "#FAF7F2" : "#9CA3AF", cursor: selectedProject.files.length ? "pointer" : "not-allowed" }}>
                    Open Project <ArrowRight size={16} />
                  </button>
                </div>
              </div>

              <div style={panel}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 18, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Material Pool</h2>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "#6B7280" }}>These are the papers ResearchMate is allowed to use.</p>
                  </div>
                  <input ref={fileInputRef} type="file" multiple accept=".pdf,.docx,.txt" onChange={(event) => void addFiles(event.target.files)} style={{ display: "none" }} />
                  <button onClick={() => fileInputRef.current?.click()} disabled={uploading} style={{ display: "inline-flex", alignItems: "center", gap: 8, border: "1px solid #1A3557", borderRadius: 7, background: uploading ? "#EEF3F8" : "#FFFFFF", color: "#1A3557", padding: "8px 12px", cursor: uploading ? "wait" : "pointer", fontWeight: 800 }}>
                    {uploading ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} Add Papers
                  </button>
                </div>
                {selectedProject.files.length === 0 ? (
                  <div style={{ border: "1px dashed #D7CCBE", borderRadius: 8, padding: 24, color: "#6B7280", background: "#FDFBF8", display: "flex", alignItems: "center", gap: 12 }}>
                    <FileText size={22} color="#1A3557" />
                    <span>No material yet. Add at least one paper to unlock the graph and study mode.</span>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {selectedProject.files.map((file) => (
                      <div key={file.file_id} style={{ display: "flex", alignItems: "center", gap: 10, border: "1px solid #E8E0D5", borderRadius: 7, padding: "10px 12px" }}>
                        <FileText size={17} color="#1A3557" />
                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#1A1A2E", fontWeight: 700 }}>{file.filename}</span>
                        <button onClick={() => void removeFile(file.file_id)} disabled={removingFileId === file.file_id} title="Remove paper" style={{ border: "none", background: "transparent", color: "#9CA3AF", cursor: "pointer", padding: 4 }}>
                          {removingFileId === file.file_id ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.1fr) minmax(340px, 0.9fr)", gap: 14, alignItems: "stretch" }}>
                <div style={panel}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <BookOpen size={18} color="#1A3557" />
                    <h2 style={{ margin: 0, fontSize: 20, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Project Brief</h2>
                    {statusLoading && <Loader2 size={14} className="spin" color="#64748B" />}
                  </div>
                  <p style={{ margin: 0, color: "#1A1A2E", fontSize: 15, lineHeight: 1.65, maxWidth: 920 }}>
                    {status?.brief?.text || "Add papers to let ResearchMate understand this project. Commit after studying to write a deeper project brief."}
                  </p>
                  <div style={{ marginTop: 12, color: "#64748B", fontSize: 12, fontWeight: 700 }}>
                    Source: {status?.brief?.source ?? "empty"} - Updated {formatDate(status?.brief?.updated_at ?? 0)}
                  </div>
                </div>

                <div style={{ ...panel, background: "#FDFBF8" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <Settings size={18} color="#1A3557" />
                    <h2 style={{ margin: 0, fontSize: 20, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>ResearchMate Settings</h2>
                  </div>
                  <p style={{ margin: "0 0 14px", color: "#64748B", fontSize: 13, lineHeight: 1.45 }}>
                    Edit behavior, prompts, internal skills, and project preferences. Reset defaults if an edit makes ResearchMate less useful.
                  </p>
                  <button onClick={() => setSettingsOpen(true)} style={{ ...primaryButton, width: "100%" }}>
                    Open ResearchMate Settings
                  </button>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(360px, 0.85fr)", gap: 14, alignItems: "start" }}>
                <div style={panel}>
                  <h2 style={{ margin: "0 0 12px", fontSize: 20, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Study Activity</h2>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
                    <StatTile icon={<FileText size={14} />} label="Papers" value={stats.papers} />
                    <StatTile icon={<Highlighter size={14} />} label="Notes" value={stats.notes} />
                    <StatTile icon={<Image size={14} />} label="Pinned figures" value={stats.pinned_figures} />
                    <StatTile icon={<Highlighter size={14} />} label="Highlights" value={stats.highlighted_passages} />
                    <StatTile icon={<GitCommit size={14} />} label="Commits" value={stats.commits} />
                    <StatTile icon={<Network size={14} />} label="Citation links" value={stats.verified_citation_links} />
                    <StatTile icon={<Bot size={14} />} label="Added recs" value={stats.recommendation_adds} />
                  </div>
                </div>

                <div style={panel}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Terminal size={18} color="#1A3557" />
                      <h2 style={{ margin: 0, fontSize: 20, color: "#1A3557", fontFamily: "'Libre Caslon Text', Georgia, serif" }}>Live Log Feed</h2>
                    </div>
                    <button onClick={() => selectedProject && void refreshStatus(selectedProject.project_id)} style={{ border: "1px solid #D7CCBE", background: "#FFFFFF", borderRadius: 6, color: "#1A3557", padding: 6, display: "grid", placeItems: "center", cursor: "pointer" }}>
                      <RefreshCw size={14} className={statusLoading ? "spin" : ""} />
                    </button>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 330, overflow: "auto" }}>
                    {liveLog.length === 0 ? (
                      <div style={{ color: "#64748B", fontSize: 13, lineHeight: 1.5 }}>Activity appears here as ResearchMate uploads, chunks, commits, syncs citations, updates memory, and saves settings.</div>
                    ) : liveLog.slice(0, 12).map((event) => (
                      <div key={event.event_id ?? event.id ?? `${event.created_at}-${event.message}`} style={{ borderLeft: `3px solid ${logColor(event.status)}`, padding: "5px 0 5px 9px" }}>
                        <div style={{ color: "#1A1A2E", fontSize: 13, fontWeight: 700 }}>{event.message}</div>
                        <div style={{ color: "#64748B", fontSize: 11, marginTop: 2 }}>{formatTime(event.created_at)} - {event.event_type}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <ResearchMateSettingsWindow
                projectId={selectedProject.project_id}
                open={settingsOpen}
                onClose={() => setSettingsOpen(false)}
                controlRoom={status}
                onChanged={() => void refreshStatus(selectedProject.project_id)}
              />
            </>
          ) : (
            <div style={{ margin: "auto", maxWidth: 520, textAlign: "center", color: "#6B7280" }}>
              <h1 style={{ margin: "0 0 8px", fontFamily: "'Libre Caslon Text', Georgia, serif", color: "#1A3557", fontSize: 34 }}>Start with a project</h1>
              <p style={{ margin: 0, fontSize: 15 }}>Name a project, then add the papers ResearchMate should use. The app will not study from empty space.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
