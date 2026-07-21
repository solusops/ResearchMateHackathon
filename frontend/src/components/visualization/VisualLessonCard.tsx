import { useEffect, useState } from "react"
import type { HTML5VisualPayload, MolecularResolutionCandidate, MolecularResolutionPayload, ProteinResolutionCandidate, ProteinResolutionPayload, VisualizationClarificationCandidate, VisualizationClarificationPayload, VisualizationResolutionPayload, VisualLessonPayload } from "../../types"
import { VisualDispatch } from "../panel/VisualDispatch"
import { AttentionLessonView } from "./AttentionLessonView"
import { ProteinLessonView } from "./ProteinLessonView"
import { ProteinResolutionCard } from "./ProteinResolutionCard"
import { MolecularResolutionCard } from "./MolecularResolutionCard"
import { NucleicAcidVisualization } from "./NucleicAcidVisualization"
import { ThermodynamicsVisualization } from "./ThermodynamicsVisualization"
import { DifferentialEquationVisualization } from "./DifferentialEquationVisualization"
import { GraphAlgorithmVisualization } from "./GraphAlgorithmVisualization"
import { ArrayAlgorithmVisualization } from "./ArrayAlgorithmVisualization"
import { CompositionVisualization } from "./CompositionVisualization"
import { ChatMarkdown } from "../study-tools/ChatMarkdown"
import { VisualizationClarificationCard } from "./VisualizationClarificationCard"
import { API_BASE } from "../../lib/apiBase"

interface VisualLessonCardProps {
  projectId?: string | null
  lessonId?: string
  lesson?: VisualLessonPayload | null
  legacyVisual?: HTML5VisualPayload | null
  legacyRepairCount?: number
  requestId?: string
  onLegacyVisualChange?: (visual: HTML5VisualPayload, repairCount: number) => void
  resultKind?: "lesson" | "legacy" | "resolution_required" | "clarification_required"
  resolution?: VisualizationResolutionPayload | null
  onResolveProtein?: (candidate: ProteinResolutionCandidate, resolution: ProteinResolutionPayload) => void
  onResolveMolecular?: (candidate: MolecularResolutionCandidate, resolution: MolecularResolutionPayload) => void
  onResolveClarification?: (candidate: VisualizationClarificationCandidate, resolution: VisualizationClarificationPayload) => void
  onRefineClarification?: (text: string, resolution: VisualizationClarificationPayload) => void
  status: "loading" | "ready" | "error"
  stageMessage?: string
  warning?: string
  error?: string
  answerMarkdown?: string
}

export function VisualLessonCard(props: VisualLessonCardProps) {
  const [lesson, setLesson] = useState(props.lesson ?? null)
  const [reloadError, setReloadError] = useState("")

  useEffect(() => setLesson(props.lesson ?? null), [props.lesson])
  useEffect(() => {
    if (lesson || props.resultKind !== "lesson" || !props.lessonId || !props.projectId) return
    const controller = new AbortController()
    fetch(`${API_BASE}/api/visual-lessons/${encodeURIComponent(props.projectId)}/${encodeURIComponent(props.lessonId)}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Lesson reload failed (${response.status})`)
        return response.json() as Promise<VisualLessonPayload>
      })
      .then(setLesson)
      .catch((error: unknown) => {
        if ((error as { name?: string }).name !== "AbortError") setReloadError(error instanceof Error ? error.message : "Lesson reload failed")
      })
    return () => controller.abort()
  }, [lesson, props.lessonId, props.projectId, props.resultKind])

  if (props.status === "loading") {
    return <div className="visual-lesson-state"><span className="visual-lesson-pulse" />{props.stageMessage || "Building a research-grounded visual lesson…"}</div>
  }
  if (props.status === "error" || reloadError) {
    return <div className="visual-lesson-state is-error">{props.error || reloadError || "Visualization failed."}</div>
  }
  if (props.resultKind === "resolution_required" && props.resolution) {
    if (props.resolution.candidates.length > 0 && "label" in props.resolution.candidates[0]) {
      const resolution = props.resolution as MolecularResolutionPayload
      return <MolecularResolutionCard onSelect={(candidate) => props.onResolveMolecular?.(candidate, resolution)} resolution={resolution} />
    }
    const resolution = props.resolution as ProteinResolutionPayload
    return <ProteinResolutionCard onSelect={(candidate) => props.onResolveProtein?.(candidate, resolution)} resolution={resolution} />
  }
  if (props.resultKind === "clarification_required" && props.resolution) {
    const resolution=props.resolution as VisualizationClarificationPayload
    return <VisualizationClarificationCard resolution={resolution} onSelect={candidate=>props.onResolveClarification?.(candidate,resolution)} onRefine={text=>props.onRefineClarification?.(text,resolution)}/>
  }
  if (props.resultKind === "legacy") {
    return (
      <div className="legacy-visual-card">
        {props.answerMarkdown && <div className="visual-answer"><ChatMarkdown text={props.answerMarkdown} /></div>}
        {props.warning && <p>{props.warning}</p>}
        {props.legacyVisual && (
          <VisualDispatch
            visual={props.legacyVisual}
            nodeId={props.requestId || "chat-legacy-visual"}
            initialRepairCount={props.legacyRepairCount}
            onVisualChange={props.onLegacyVisualChange}
          />
        )}
      </div>
    )
  }
  if (!lesson) return <div className="visual-lesson-state">Reloading the verified lesson…</div>
  if (lesson.capability === "protein" && (!props.projectId || !props.lessonId)) {
    return <div className="visual-lesson-state is-error">This protein lesson is missing its saved structure reference.</div>
  }
  return (
    <div className="visual-lesson-card">
      {(props.answerMarkdown || lesson.spec.answer_markdown) && <div className="visual-answer"><ChatMarkdown text={(props.answerMarkdown || lesson.spec.answer_markdown) ?? ""} /></div>}
      <div className="visual-lesson-card__actions">
        <button onClick={() => window.dispatchEvent(new CustomEvent("researchmate-expand-lesson", { detail: { lesson, projectId: props.projectId, lessonId: props.lessonId } }))} type="button">Expand visualization</button>
      </div>
      {lesson.capability === "attention" ? <AttentionLessonView payload={lesson} /> : null}
      {lesson.capability === "protein" ? <ProteinLessonView lessonId={props.lessonId!} payload={lesson} projectId={props.projectId!} /> : null}
      {lesson.capability === "nucleic_acid" ? <NucleicAcidVisualization lessonId={props.lessonId!} payload={lesson} projectId={props.projectId!} /> : null}
      {lesson.capability === "thermodynamics" ? <ThermodynamicsVisualization payload={lesson} /> : null}
      {lesson.capability === "differential_equation" ? <DifferentialEquationVisualization payload={lesson} /> : null}
      {lesson.capability === "graph_algorithm" ? <GraphAlgorithmVisualization payload={lesson} /> : null}
      {lesson.capability === "array_algorithm" ? <ArrayAlgorithmVisualization payload={lesson} /> : null}
      {lesson.capability === "composition" ? <CompositionVisualization payload={lesson} projectId={props.projectId || ""} lessonId={props.lessonId || ""} /> : null}
    </div>
  )
}
