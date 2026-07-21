import type { VisualizationResolutionPayload, VisualLessonPayload } from "./visualLesson"
export type * from "./visualLesson"

export type NodeStatus = "ongoing" | "completed"
export type FamiliarityLevel = "eli5" | "high_school" | "graduate" | "expert"
export type AnimationType = "formula" | "graph" | "2d_text" | "3d" | "2d_anim"



export interface NodeData {
  // Index signature lets NodeData satisfy @xyflow/react's `Record<string, unknown>`
  // node-data constraint (React Flow v12).
  [key: string]: unknown
  id: string
  label: string
  description: string
  status: NodeStatus
  depth: number
  complexity: number
  parent_id: string | null
  children_ids: string[]
  document_ids?: string[]
  is_merged?: boolean
  merge_summary?: string
  origin?: "curriculum" | "exploration"
  memory_tag?: "new" | "review" | "scaffold"
}

export interface KnowledgeEdge {
  source: string
  target: string
  relationship: "prerequisite" | "related" | "builds-on"
}

export interface NodePatch {
  node_id: string
  status?: NodeStatus
  updated_label?: string
  updated_description?: string
  new_children?: string[]
}

export interface LessonPayload {
  anchor: string
  grounded_truth: string
  citations: string[]
  visual_suggestion: string
}

export interface FormulaStep {
  latex: string
  explanation: string
}

export interface FormulaContent {
  main_latex: string
  steps: FormulaStep[]
}

export interface TextRefContent {
  body_markdown: string
  source_label: string
  source_url: string
}

export interface HTML5VisualPayload {
  html_code: string
  animation_type: AnimationType
  explanation?: string
  formula?: FormulaContent
  text_ref?: TextRefContent
  source?: "paper" | "web" | "model_knowledge"
  trusted_template?: boolean
  template_id?: string
}

export interface Flashcard {
  front: string
  back: string
  source_location?: any
  source_chunk_text?: string
}

export interface MCQOption {
  text: string
  is_correct: boolean
}

export interface MCQ {
  question: string
  options: MCQOption[]
  explanation: string
  source_location?: any
  source_chunk_text?: string
}

export interface ChatMessage {
  id?: string
  role: "system" | "user" | "assistant"
  content: string
  selectionText?: string
  selectionImageBase64?: string
  attachments?: ChatAttachment[]
  toolBlock?: ChatToolBlock
}

export interface ChatAttachment {
  name: string
  type: string
  size: number
  imageBase64?: string
}

export interface WikipediaPagePayload {
  term: string
  title: string
  extract: string
  url: string
  image_url?: string
  thumbnail_url?: string
  sections?: string[]
  attribution?: string
}

export interface DeepDiveVideo {
  video_id: string
  title: string
  channel: string
  thumbnail?: string
  url: string
}

export type ChatToolBlock =
  | { type: "quiz"; topic: string; nodeId: string; questions: MCQ[] }
  | { type: "flashcards"; topic: string; nodeId: string; cards: Flashcard[] }
  | { type: "paper_recommendations"; papers: ScholarPaper[]; assumptions?: string[]; coverage?: PaperRecommendationCoverage }
  | { type: "paper_clarification"; clarification: PaperClarificationPayload }
  | { type: "visual"; topic: string; requestId: string; visual?: HTML5VisualPayload | null; loading?: boolean }
  | {
      type: "visualization"
      topic: string
      requestId: string
      status: "loading" | "ready" | "error"
      stage?: string
      stageMessage?: string
      resultKind?: "lesson" | "legacy" | "resolution_required" | "clarification_required"
      capability?: "attention" | "protein" | "nucleic_acid" | "thermodynamics" | "differential_equation" | "graph_algorithm" | "array_algorithm" | "composition"
      answerMarkdown?: string
      lessonId?: string
      lesson?: VisualLessonPayload | null
      legacyVisual?: HTML5VisualPayload | null
      legacyRepairCount?: number
      resolution?: VisualizationResolutionPayload | null
      warning?: string
      error?: string
    }
  | {
      type: "youtube"
      topic: string
      videos?: DeepDiveVideo[]
      activeVideoId?: string
      summary?: { video_id: string; summary: string; key_points?: string[] }
      loading?: boolean
    }

export interface ChatSession {
  id: string
  messages: ChatMessage[]
  title?: string
  documentId?: string | null
  timestamp?: number
  createdAt?: number
  updatedAt?: number
}

export interface VisualOffer {
  modality: AnimationType
  label: string
}

export interface PaperMetadataProvenance {
  provider?: string
  pdf_provider?: string
  field_providers?: Record<string, string>
  resolution_confidence?: number
  looked_up_at?: number
  error?: string
}

export interface ScholarPaper extends PaperMetadataProvenance {
  candidate_id?: string
  recommendation_id?: string
  title: string
  authors: string
  year: number | null
  cited_by: number
  url: string
  abstract?: string
  venue?: string
  doi?: string
  arxiv_id?: string
  discovery_modes?: string[]
  year_bucket?: number | null
  year_bucket_rank?: number | null
  semantic_scholar_id?: string
  openalex_id?: string
  is_open_access?: boolean
  pdf_url?: string
  why_recommended?: string
  based_on?: string
  source?: string
  can_acquire?: boolean
  discovery_intent?: string
  discovery_rank?: number
  rank_factors?: Record<string, number>
  matched_queries?: string[]
  seed_titles?: string[]
  domain_anchors?: string[]
  search_queries?: string[]
  seed_relation?: string
  seed_relative_score?: number
  anchor_hits?: string[]
  citation_verified?: boolean
  verified_citation_direction?: string
  verified_seed_openalex_id?: string
}

export interface PaperRecommendationCoverage {
  requested: number
  returned: number
  complete: boolean
  message?: string | null
}

export interface PaperClarificationPayload {
  clarification_token: string
  question: string
  choices: Array<{ id: string; label: string }>
  expires_at: string
  loading?: boolean
  submittedAnswer?: string
  error?: string
}

export type PaperRecommendationResponse =
  | {
      kind: "recommendations"
      papers: ScholarPaper[]
      assumptions: string[]
      coverage: PaperRecommendationCoverage
    }
  | {
      kind: "clarification_required"
      clarification_token: string
      question: string
      choices: Array<{ id: string; label: string }>
      expires_at: string
    }

export interface ProjectPaper {
  filename: string
  file_id: string
}

export interface ProjectDetail {
  project_id: string
  files: ProjectPaper[]
  document_id: string
}

export type PaperAcquisitionStatus = "added" | "already_present" | "unavailable" | "failed"

export interface PaperAcquisitionResponse {
  ok: boolean
  status: PaperAcquisitionStatus
  message: string
  project?: ProjectDetail
  citation_graph?: CitationGraphPayload
  partial?: boolean
  recovery_required?: boolean
}

export interface PaperAuthor {
  name: string
  openalex_id?: string
  semantic_scholar_id?: string
  orcid?: string
  profile_url?: string
}

export interface PaperDestination {
  label: string
  url: string
  provider: string
}

export interface ExternalCitationReference extends PaperMetadataProvenance {
  candidate_id: string
  title: string
  year?: number | null
  authors?: string
  venue?: string
  abstract?: string
  url?: string
  doi?: string
  arxiv_id?: string
  semantic_scholar_id?: string
  openalex_id?: string
  is_open_access?: boolean
  pdf_url?: string
  cited_by?: number
  can_acquire?: boolean
  author_details?: PaperAuthor[]
  destinations?: PaperDestination[]
  metadata_quality?: "rich" | "sparse"
  abstract_status?: "available" | "unavailable" | string
  reference_count?: number
}

export interface CitationGraphMetadata extends PaperMetadataProvenance, Record<string, unknown> {
  venue?: string
  openalex_id?: string
  references?: string[]
  cites?: string[]
  cited_by_project?: string[]
  is_open_access?: boolean
  pdf_url?: string
  metadata_provider?: string
  author_details?: PaperAuthor[]
  destinations?: PaperDestination[]
  metadata_quality?: "rich" | "sparse"
  abstract_status?: "available" | "unavailable" | string
  reference_count?: number
  external_candidate_id?: string
  verified_unmatched_references?: ExternalCitationReference[]
}

export type CitationGraphNodeType =
  | "paper"
  | "dataset"
  | "method"
  | "task"
  | "model"
  | "benchmark"
  | "metric"
  | "formula"
  | "research_question"
  | "concept"
export type CitationGraphNodeStatus = "owned" | "connector"

export interface CitationGraphNode {
  id: string
  type: CitationGraphNodeType
  label: string
  title?: string
  filename?: string
  abstract?: string
  url?: string
  year?: number | null
  authors?: string
  cited_by?: number
  status: CitationGraphNodeStatus
  source_file_ids: string[]
  confidence: number
  arxiv_id?: string
  doi?: string
  semantic_scholar_id?: string
  evidence_by_file?: Record<string, string[]>
  unmatched_references?: string[]
  metadata?: CitationGraphMetadata
}

export interface CitationGraphEdge {
  id: string
  source: string
  target: string
  relation: string
  evidence: string
  source_file_id?: string
  confidence: number
}

export interface CitationGraphPayload {
  project_id: string
  nodes: CitationGraphNode[]
  edges: CitationGraphEdge[]
  updated_at: number
  warnings: string[]
}

export interface CitationExplorationResponse {
  graph: CitationGraphPayload
  seed_id: string
  seed_candidate_id: string
  neighborhood_key: string
  exploration_kind: "paper" | "author"
  primary_state: "complete" | "degraded"
  induced_state: "pending" | "complete" | "degraded"
}

export interface CitationExplorationDelta {
  neighborhood_key: string
  nodes: CitationGraphNode[]
  edges: CitationGraphEdge[]
  induced_state: "complete" | "degraded"
  warnings: string[]
}

export interface WikiPage {
  term: string
  content: string
  streaming: boolean
  wikipedia?: WikipediaPagePayload | null
  visual?: HTML5VisualPayload | null
  visualLoading?: boolean
  visualOffer?: VisualOffer | null
  papers?: ScholarPaper[]
  imageBase64?: string
  videos?: Array<{ video_id: string; title: string; channel: string; thumbnail: string; url: string }>
  videosLoading?: boolean
  activeVideoId?: string
  videoSummary?: { video_id: string; summary: string; key_points?: string[] }
}

export interface WSMessage {
  type: string
  data: Record<string, unknown>
}

// Annotation types (mirroring backend schemas/annotation.py)
export interface AnnotationBox {
  page: number
  x: number
  y: number
  w: number
  h: number
}

export interface AnnotationSnippet {
  page_number: number
  text: string
  boxes: AnnotationBox[]
}

export interface StudentAnnotation {
  annotation_id: string
  document_id: string
  session_id: string
  target_snippets: AnnotationSnippet[]
  note_text: string | null
  image_base64?: string | null
  created_at: number
  updated_at: number
}

// Electron IPC bridge (injected by preload.js)
declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean
      saveFile: (path: string, content: string) => Promise<{ success: boolean; filePath: string }>
      getHomeDir: () => Promise<string>
      readFile: (filePath: string) => Promise<string>          // base64
      getFileUrl: (filePath: string) => Promise<string>        // file:// URL
    }
  }
}
