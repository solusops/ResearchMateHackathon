import { create } from "zustand"
import type { Flashcard, MCQ, LessonPayload, HTML5VisualPayload, ChatMessage, PaperClarificationPayload, PaperRecommendationCoverage, ScholarPaper } from "../types"

interface StudyBuddyMessage {
  role: "student" | "study_buddy"
  content: string
  type?: "flag" | "normal"
  papers?: ScholarPaper[]
  paperClarification?: PaperClarificationPayload
  paperAssumptions?: string[]
  paperCoverage?: PaperRecommendationCoverage
}

interface ProjectStore {
  // Session identity
  projectId: string | null
  topic: string
  intention: string
  projectContextEnabled: boolean

  // Navigation
  activeNodeId: string | null
  activeNodeLabel: string

  // Study tool data (reset when switching nodes)
  lesson: LessonPayload | null
  visual: HTML5VisualPayload | null
  flashcards: Flashcard[]
  quizQuestions: MCQ[]
  chatHistory: ChatMessage[]
  studyBuddyHistory: StudyBuddyMessage[]
  chatDraft: string

  // Streaming state
  streamingChat: string
  streamingStudyBuddy: string
  streamingLesson: string
  lessonStreaming: boolean
  studyBuddyInitializing: boolean

  // Lesson cache -> keyed by nodeId, avoids re-fetching already-loaded lessons
  lessonCache: Record<string, string>
  // Web sources (title + url) the current lesson drew on, when Net Support fetched them
  lessonWebSources: { title: string; url: string }[]

  // Actions
  setProject: (id: string, topic: string, intention: string) => void
  setProjectContextEnabled: (enabled: boolean) => void
  setActiveNode: (id: string, label: string) => void
  setLesson: (lesson: LessonPayload) => void
  setVisual: (visual: HTML5VisualPayload) => void
  setFlashcards: (cards: Flashcard[]) => void
  setQuizQuestions: (qs: MCQ[]) => void
  appendLessonToken: (token: string) => void
  commitLesson: (visualSuggestion: string, webSources?: { title: string; url: string }[]) => void
  appendChatToken: (token: string) => void
  commitChatResponse: (messageId?: string) => void
  appendStudyBuddyToken: (token: string) => void
  commitStudyBuddyResponse: () => void
  addChatMessage: (msg: ChatMessage) => void
  addStudyBuddyMessage: (msg: StudyBuddyMessage) => void
  setStudyBuddyHistory: (history: StudyBuddyMessage[]) => void
  setChatDraft: (draft: string) => void
  setChatHistory: (history: ChatMessage[]) => void
  setLessonCache: (cache: Record<string, string>) => void
  setStudyBuddyInitializing: (initializing: boolean) => void
  resetNodeData: () => void
  reset: () => void
}

export const useProjectStore = create<ProjectStore>((set, get) => ({
  projectId: null,
  topic: "",
  intention: "learn",
  projectContextEnabled: true,
  activeNodeId: null,
  activeNodeLabel: "",
  lesson: null,
  visual: null,
  flashcards: [],
  quizQuestions: [],
  chatHistory: [],
  studyBuddyHistory: [],
  chatDraft: "",
  streamingChat: "",
  streamingStudyBuddy: "",
  streamingLesson: "",
  lessonStreaming: false,
  studyBuddyInitializing: false,
  lessonCache: {},
  lessonWebSources: [],

  setProject: (id, topic, intention) =>
    set((state) => ({
      projectId: id,
      topic,
      intention,
      projectContextEnabled: typeof localStorage === "undefined"
        ? state.projectContextEnabled
        : localStorage.getItem(`researchmate_project_context_${id}`) !== "false",
    })),

  setProjectContextEnabled: (enabled) => {
    // The preference must remain usable even when browser storage is blocked or
    // full. Persist only after updating the controlled checkbox state.
    set({ projectContextEnabled: enabled })
    const projectId = get().projectId
    if (projectId && typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(`researchmate_project_context_${projectId}`, String(enabled))
      } catch {
        // This setting still applies for the current app lifetime.
      }
    }
  },

  // Switching nodes must drop all previously-generated tool output -> otherwise Study
  // Buddy/Flashcards/Quiz keep showing the prior node's content (lessonCache is the
  // one exception: it's intentionally keyed by nodeId so revisits don't re-fetch).
  setActiveNode: (id, label) =>
    set({
      activeNodeId: id,
      activeNodeLabel: label,
      lesson: null,
      visual: null,
      flashcards: [],
      quizQuestions: [],
      chatHistory: [],
      studyBuddyHistory: [],
      chatDraft: "",
      streamingChat: "",
      streamingStudyBuddy: "",
      streamingLesson: "",
      lessonStreaming: false,
      studyBuddyInitializing: false,
      lessonWebSources: [],
    }),

  setLesson: (lesson) => set({ lesson }),
  setVisual: (visual) => set({ visual }),
  setFlashcards: (cards) => set({ flashcards: cards }),
  setQuizQuestions: (qs) => set({ quizQuestions: qs }),

  appendLessonToken: (token) =>
    set((s) => ({ streamingLesson: s.streamingLesson + token, lessonStreaming: true })),

  commitLesson: (visualSuggestion, webSources) =>
    set((s) => ({
      lesson: {
        anchor: "",
        grounded_truth: s.streamingLesson,
        citations: [],
        visual_suggestion: visualSuggestion,
      },
      // Cache the completed lesson text keyed by active node so we never re-fetch
      lessonCache: s.activeNodeId
        ? { ...s.lessonCache, [s.activeNodeId]: s.streamingLesson }
        : s.lessonCache,
      streamingLesson: "",
      lessonStreaming: false,
      lessonWebSources: webSources ?? [],
    })),

  appendChatToken: (token) =>
    set((s) => ({ streamingChat: s.streamingChat + token })),

  commitChatResponse: (messageId) =>
    set((s) => ({
      chatHistory: [
        ...s.chatHistory,
        { id: messageId, role: "assistant" as const, content: s.streamingChat },
      ],
      streamingChat: "",
    })),

  appendStudyBuddyToken: (token) =>
    set((s) => ({
      streamingStudyBuddy: s.streamingStudyBuddy + token,
      studyBuddyInitializing: false,
    })),

  commitStudyBuddyResponse: () =>
    set((s) => {
      let type: "flag" | "normal" = "normal"
      let content = s.streamingStudyBuddy
      if (content.startsWith("__FLAG__")) {
        type = "flag"
        content = content.replace(/^__FLAG__/, "").trim()
      }
      return {
        studyBuddyHistory: [
          ...s.studyBuddyHistory,
          { role: "study_buddy" as const, content, type },
        ],
        streamingStudyBuddy: "",
        studyBuddyInitializing: false,
      }
    }),

  addChatMessage: (msg) =>
    set((s) => ({ chatHistory: [...s.chatHistory, msg] })),

  addStudyBuddyMessage: (msg) =>
    set((s) => ({ studyBuddyHistory: [...s.studyBuddyHistory, msg] })),
  setStudyBuddyHistory: (history) => set({ studyBuddyHistory: history }),

  setChatDraft: (draft) => set({ chatDraft: draft }),
  setChatHistory: (history) => set({ chatHistory: history }),

  setLessonCache: (cache) => set({ lessonCache: cache }),
  setStudyBuddyInitializing: (initializing) => set({ studyBuddyInitializing: initializing }),

  resetNodeData: () =>
    set({
      lesson: null,
      visual: null,
      flashcards: [],
      quizQuestions: [],
      chatHistory: [],
      studyBuddyHistory: [],
      chatDraft: "",
      streamingChat: "",
      streamingStudyBuddy: "",
      streamingLesson: "",
      lessonStreaming: false,
      studyBuddyInitializing: false,
      lessonWebSources: [],
    }),

  reset: () =>
    set({
      projectId: null,
      topic: "",
      intention: "learn",
      activeNodeId: null,
      activeNodeLabel: "",
      lesson: null,
      visual: null,
      flashcards: [],
      quizQuestions: [],
      chatHistory: [],
      studyBuddyHistory: [],
      chatDraft: "",
      streamingChat: "",
      streamingStudyBuddy: "",
      streamingLesson: "",
      lessonStreaming: false,
      studyBuddyInitializing: false,
      lessonCache: {},
      lessonWebSources: [],
    }),
}))
