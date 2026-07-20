# AGENTS.md

This file provides guidance to Codex (Codex.ai/code) when working with code in this repository.

## What This Is

Study Buddy is an agentic study partner. Gemma 4 on Cerebras acts as a Cognitive Translator: it organises and rephrases student-provided content. Material normally enters through upload; the Citation Graph and paper-recommendation surfaces may also download a provider-verified open-access PDF after an explicit student action, then pass it through the normal project ingestion path. The app ships as a native desktop executable; Python FastAPI runs as a child process spawned by Electron.

---

## Redesign in progress → Research Buddy (read before large changes)

This codebase is being evolved from **StudyBuddy** (a per-session document tutor) into **Research Buddy** (a long-horizon, project-based research companion where Cognee memory is load-bearing, not decorative). The full plan — decided with the user over a long design session — lives in **`docs/notes/2026-07-02-research-buddy-vision.md`**; read its **"Start here" section first**, plus the companion **`docs/notes/2026-07-05-ui-design-surfaces.md`**.

**Most of this AGENTS.md still describes the *current* app** (accurate for what's built today). The redesign changes major pillars — sessions→**projects**, monotone scoring **removed**, per-node evaluation → **idea-observer**, one graph → **per-paper graphs + a dynamic project-cross graph**, Push→**Commit**, etc. **Before making large changes, check the plan** so you don't build against a superseded design (the plan has a `DEAD SPEC` section listing reversed branches).

**Working rules from that session (apply them):** ask the user rather than assume/interpolate on underspecified design; build frontend **bare-minimum in the existing style** (cream `#FAF7F2` / navy `#1A3557` / `Libre Caslon Text` serif / reuse `TabBar`); build **foundation-first, per-piece, incrementally**; **lean on Cognee + Cerebras native features** rather than reinventing. Already shipped from the redesign: the STT swap (Canary→whisper.cpp) and the `LLM_INSTRUCTOR_MODE=json_schema_mode` Cognee fix (both documented below).

### 2026-07-07 implementation corrections — read before touching memory/graphs

### 2026-07-19 structured evidence and memory-scope correction

- Product RAG no longer uses fixed-width flat chunks. `AcademicDocumentParser` creates page-, bbox-, section-, table-, figure-, formula-, caption-, section-card-, and local-window evidence. SQLite/FTS5 is canonical; Chroma collection `paper_evidence` is the dense index.
- `PaperEvidenceService` is the only product source-retrieval boundary. It combines lexical and dense candidates, stable selection/graph anchors, structural relations, diversity limits, budgeted packing, and page/bbox citations.
- Project memory is Chroma collection `project_memory`. It stores attributed research/interaction observations and annotation notes with evidence IDs. Do not create `project_{project_id}` or `visual_memory_*` Cognee datasets.
- Cognee owns only the cross-project `research_profile`: durable name, style, preference, recurring-confusion, and cross-project learner signals. Paper facts, snapshots, regions, project summaries, and one-off project difficulties do not belong there.
- Commit supplies the idea-observer with canonical paper evidence IDs. Full snapshot JSON remains Project History and is not semantic memory.
- Reader selections carry document/page/normalized boxes into Chat and Infinite Wiki. Regions and manual snips refresh canonical evidence after their descriptions are saved.
- Clean rebuild is available through `EvidenceRebuildService` / `POST /projects/{project_id}/rebuild-evidence`; it preserves source PDFs, annotations, and region caches while replacing derived SQLite/Chroma evidence and stale graph caches.

- **Cognee memory integrity was repaired as a hard correctness pass.** Existing stale project memory is allowed to be discarded; do not build migration/compat layers for old project-memory blobs. From the next Commit onward, correctness matters more than preserving old Cognee state.
- **Paper removal deletes canonical evidence and document-linked Chroma project memory.** A project file hash / Chroma `document_id` is a 64-char SHA-256; it is never a Cognee identifier and paper removal must not mutate `research_profile`.
- **Style feedback is not native Cognee retrieval feedback.** `STYLE_FEEDBACK` is a learner preference/profile signal. Do not send app graph ids like `n_1` to `cognee.session.add_frequency_weights()`. Native Cognee feedback is only valid when `qa_id`, `node_ids`, and `edge_ids` came from a Cognee recall/search response.
- **Temporal memory has an app-level fallback ledger.** Native `SearchType.TEMPORAL` may be used when available, but the app must not pretend temporal Cognee is alive without runtime proof. Temporal Commit/session events should remain queryable through the local fallback even when native temporal graph support drifts.
- **Cognee failures must be visible, not fatal and not silent.** Study flow stays best-effort, but memory write/flush/recall/forget/skill failures should be recorded into project activity/status (`memory_liveness`, recent operation state) so the UI can show degraded/unavailable memory instead of quietly becoming plain RAG.
- **Skills are explicit and proposal-only.** `COGNEE_SKILL_SOURCE_ROOTS` may expose `backend/app/memory_skills`, but project-memory Cognee skills are disabled under the Chroma project-memory architecture. Any future profile skill evolution remains proposal-only (`apply=False`).
- **Profile memory is durable learner signal only.** Do not dump full project/session summaries into `research_profile`; project observations belong in Chroma `project_memory`, snapshots belong in Project History, and paper facts belong in canonical evidence.
- **Citation Graph semantics were narrowed.** The student-facing citation graph should show uploaded project papers as the main nodes and verified paper-to-paper citation edges only. External/recommended papers stay outside until added to the project; concept/dataset/repo connector nodes are not part of the current graph direction.
- **Citation Graph and paper workflow architecture:** read **`docs/architecture.md`** and its authoritative subsystem document **`docs/citation-graph-and-paper-workflow-architecture.md`** before changing paper metadata, citation topology, external exploration, recommendations, clarification, download/acquisition, or the Citation Graph window. They document the shipped durable/transient boundary, evidence rules, two-pass edge enrichment, caches, ranking, and ingestion contract.

## Running the App

```bash
# Prerequisites: Python 3.11+, Node.js 20+, uv (https://docs.astral.sh/uv/)

# First time
npm install                        # root + frontend Node deps, then uv sync for backend

# Dev (starts Electron + Vite + Python together)
npm run dev
```

Backend only: `cd backend && uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8765`
Frontend only: `cd frontend && npm run dev`

## Running Tests

```bash
# Backend
cd backend && uv run pytest tests/ -v
cd backend && uv run pytest tests/test_cerebras_errors.py -v   # single file

# Frontend
cd frontend && npx vitest run
cd frontend && npx vitest run src/store/__tests__/       # single dir
```

---

## Architecture

Three processes at runtime:

- **Electron main** (`electron/main.js`) -> spawns Python on port 8765, owns the BrowserWindow, exposes file-system IPC via `contextBridge`
- **Vite/React renderer** -> `http://localhost:5173` in dev, `dist/index.html` in prod. Connects to backend at hardcoded `http://127.0.0.1:8765` / `ws://127.0.0.1:8765` (no env var in prod)
- **FastAPI backend** -> all agents, RAG, WebSocket dispatch

### Two Memory Layers -> the most important design decision

| Layer | Tool | Scope | Location |
|---|---|---|---|
| Academic evidence | SQLite/FTS5 + ChromaDB | Per-project, persistent | `~/.studybuddy/evidence/` + `~/.studybuddy/chroma/` |
| Project memory | ChromaDB | Per-project, persistent | `project_memory` collection |
| Student memory | Cognee (via `StudentMemoryService`) | Cross-project, persistent | `~/.studybuddy/cognee/` (LanceDB + SQLite) |

ChromaDB holds **what the uploaded material says**. Cognee holds **how this student learns** -> quiz accuracy, flashcard ease, Feynman attempts, per-node mastery classification -> and accumulates across sessions on disk. The Brain Agent queries Cognee (`query_prior_knowledge`) before building any curriculum tree; the Evaluator's session summary gets pushed to Cognee at `END_SESSION` (see **Cognee Architecture** below for the exact remember/flush mechanics -> it is NOT a simple fire-and-forget write).

**Do not confuse this with `backend/app/services/memory_service.py`'s `MemoryService`** -> that is an unrelated, disk-only (no `cognee` package involved) JSON store for two different things: (1) an ephemeral per-PDF "report cluster" used only by the Report Canvas feature while a report is being compiled, flushed when the report closes, and (2) an append-only per-PDF evaluation `trajectory` history (`GET /session/trajectory/{document_id}`). It happens to also live under `~/.studybuddy/cognee/` (subfolders `clusters/` and `trajectory/`, sitting alongside cognee's own `system/` directory and LanceDB files) but is a completely separate system -> the module's own docstring calls this "the cognee *role*", not an integration with the library.

### Cognee Architecture

Bootstrap happens once, in `app/main.py`'s FastAPI `lifespan`, before any request is served:

1. Cerebras is aliased as an OpenAI-compatible provider for Cognee's LiteLLM backend (`OPENAI_API_KEY`/`OPENAI_API_BASE` set to the Cerebras key/URL; `LLM_MODEL=openai/gemma-4-31b`).
2. **Embeddings are forced local** (`EMBEDDING_PROVIDER=fastembed`, `sentence-transformers/all-MiniLM-L6-v2`, 384-dim) -> Cerebras has no embeddings endpoint, so Cognee's OpenAI-shaped default would otherwise get routed through the Cerebras base URL and 404. This is also what keeps the "Cognee never writes to cloud" guarantee true for embeddings, not just for graph extraction.
3. `cognee.config.data_root_directory(...)` / `system_root_directory(...)` are pointed at `~/.studybuddy/cognee`, then `create_db_and_tables()` initializes the relational (SQLite) side.
4. **Dataset bootstrap**: `main.py` bootstraps the single global `research_profile` dataset. Do not bootstrap project datasets; project memory is Chroma-backed.
5. **Skill roots**: `main.py` must expose `backend/app/memory_skills` through `COGNEE_SKILL_SOURCE_ROOTS` so Cognee can ingest/run local SKILL.md files. Do not rely on arbitrary absolute skill paths silently working.

**Structured-output mode — FIXED (July 2026): `main.py` now sets `os.environ["LLM_INSTRUCTOR_MODE"] = "json_schema_mode"` in the lifespan (beside the other Cognee env). Keep it — don't remove it.** Context for why it's there: without that env, *all* Cognee extraction (cognify / memify / temporal / entity extraction — the whole graph build) runs in instructor's default **TOOLS (function-calling) mode**, not native strict `json_schema`. Cause: Cognee's OpenAI adapter (`infrastructure/llm/structured_output_framework/litellm_instructor/llm/openai/adapter.py`) only auto-enables `json_schema_mode` when the model name contains `"gpt-5"` **or** `llm_instructor_mode` is explicitly set; our model is `openai/gemma-4-31b`, so it silently falls through. TOOLS mode gives weaker schema adherence — **verified**: Cognee's temporal extraction *fails* in TOOLS mode (Gemma emits `time_from:"2017"` vs the required nested object) but *succeeds* with `json_schema_mode`. This is NOT a Gemma weakness — the app's own `CerebrasClient.structured_complete()` uses native strict `json_schema` everywhere, which is why format is reliable outside Cognee. Cerebras's OpenAI-compat endpoint accepts `json_schema_mode` via LiteLLM (confirmed end-to-end). The applied fix improves extraction fidelity across the entire memory layer, not just temporal.

Runtime read/write pattern, all in `StudentMemoryService` (`backend/app/services/student_memory.py`):

- **Write** -> Commit upserts attributed, evidence-linked observations into Chroma `project_memory`. Only durable learner signals such as names, style preferences, recurring confusions, or cross-project interests are written to Cognee `research_profile`.
- **Flush** -> `flush_project()` runs `cognee.improve(dataset=..., session_ids=[project_id])` for both project and profile datasets. `distill_session()` may run first when using the optional `distill_then_improve` strategy.
- **Read** -> `query_prior_knowledge()` uses graph-aware recall with `only_context=True` and defensive signature fallbacks. Temporal mode should fall back to the app's local temporal ledger when native Cognee temporal recall is unavailable or empty.
- **Feedback** -> `record_style_feedback()` writes learner preference memory. `record_feedback()` is reserved for Cognee-native recall/search ids only; app graph ids are not Cognee node/edge ids.
- **Delete/forget** -> removing a paper deletes its SQLite evidence, dense index rows, and document-linked Chroma project memory. It does not call Cognee forget.
- A `DatabaseNotCreatedError` / "No data found in the system" on `recall()` is expected on a fresh install, but long-lived memory failures must be visible through memory liveness/status rather than silently making Cognee decorative.

### Cognee API surface — verified beyond current usage (`cognee==1.2.2`)

The installed package exposes considerably more than basic `remember()`/`recall()`/`improve()`/`forget()` — verified by direct inspection of the installed package plus `docs.cognee.ai`, not assumed from training data. Some of this is now wired through `StudentMemoryService`; check the service before assuming a primitive is unused.

- **`recall()`/`search()` params:** `only_context=True` is now part of memory recall. `feedback_influence` should only matter when native Cognee feedback has real Cognee ids behind it. `auto_route`, `neighborhood_depth`/`neighborhood_seed_top_k`, `scope`, and `context_profile` remain candidates to evaluate deliberately.
- **`cognee.session.*` namespace:** `distill_session(session_id, dataset)` is wrapped as an optional flush strategy. `add_feedback()` / `add_frequency_weights()` are valid only for Cognee-issued `qa_id` and graph node/edge ids; never pass app graph ids.
- **`cognee.agent_memory`** — piloted behind `StudentMemoryService`, not a full agent migration. Most agents still use the service boundary manually.
- **`cognee.get_memory_provenance_graph(include_memory=True)`** — wrapped for inspection/debug grounding.
- **`cognee.memify(extraction_tasks=..., enrichment_tasks=..., node_type=NodeSet, ...)`** — wrapped for project ontology extraction.
- **`cognee.get_schema_inventory()`**, **`cognee.visualize()`/`visualize_graph()`**, **`cognee.export()`**, **`cognee.datasets.*`** — inventory/export/provenance/visualization are exposed as inspection/debug surfaces where available; dataset CRUD/status should be preferred over assumptions when checking existence/state.
- **`SearchType.AGENTIC_COMPLETION`** via `cognee.search(skills=[...], tools=[...], max_iter=N)` — a real ReAct-style tool-calling loop (`AgenticRetriever`, source: `cognee/modules/retrieval/agentic_retriever.py`). Skills are authored as **SKILL.md markdown**, ingested per-dataset, with a `procedure` body loaded on-demand (progressive disclosure) and a `declared_tools` whitelist; tools are `Tool` DataPoints (name/description/JSON-schema args/`handler_ref` dotted-path to an async handler/permission verb/dataset scope), built-in or graph-persisted. Every run produces a `SkillRun` (task text, result, `success_score`, full `tool_trace`); `SkillImprovementProposal` is a reviewable (`status="proposed"`, never auto-applied), evidence-cited proposal to revise a skill's procedure. **Documentation status (verified July 2026):** NOT undocumented — it's covered in blog/tutorial form ([Skills tutorial](https://www.cognee.ai/blog/tutorials/structure-your-skills-with-cognee), [Memory as a Decorator](https://www.cognee.ai/blog/deep-dives/memory-as-a-decorator) for `agent_memory`, [Building Self-Improving Skills](https://www.cognee.ai/blog/deep-dives/building-self-improving-skills-for-agents)) plus the `core-concepts/sessions-and-caching` docs page — but absent from the main Python API reference, with **public-vs-source name drift** (the self-improvement fn is presented publicly as `.amendify()` vs. `SkillImprovementProposal`/`improve()` in the installed source) and the self-improving-skills piece presented as **preview/evolving**. The code is present in the installed `1.2.2` (verified via source). Before depending on it: confirm the exact public API + stability against our pinned version — a verify-against-version task, not a from-scratch spike.
- **Temporal cognification** (unused) — `temporal_cognify=True` (on `cognify()`/`remember()`) builds an event-based graph with `before`/`after`/`during` relations instead of flat entity edges; `SearchType.TEMPORAL` supports natural time-constrained queries. Documented at `docs.cognee.ai/guides/time-awareness`. Would let a query be genuinely time-shaped ("how has this student's grasp of X changed over the last 3 sessions") instead of treating all prior context as one undifferentiated bag of chunks.
- **`ENABLE_BACKEND_ACCESS_CONTROL`** (multi-tenant permissions/ACL system) is **off by default** — nothing to strip out for this single-desktop-user app; just never set this env var.
- **Explicitly avoid:** `cognee.push()` is Cognee **Cloud** sync (uploads a local dataset to a remote Cognee instance) — name-collides with this app's own unrelated `push_session()` (`student_memory.py`) but does the opposite of the local-first, no-cloud-write guarantee this file documents. Never call it.

### Per-Session File & History Architecture

**There is no folder-wide/shared upload state.** Each session gets its own isolated upload folder; nothing is scanned or reused across sessions except by explicit, content-addressed cache hit.

- `backend/app/services/session_files.py` -> `session_upload_dir(session_id)` returns (and creates) `~/.studybuddy/session_uploads/{session_id}/`. `list_session_files(session_id)` is the *only* source of truth for "what documents does this session have" -> never a global directory scan.
- Two distinct identifiers, both content hashes (`ChromaDBClient.file_hash`, full 64-char SHA-256, never truncated):
  - **`file_id`** -> hash of one uploaded file's bytes.
  - **`document_id`** -> order-independent combined hash of the whole file *set* in a session (sorted per-file hashes, joined, re-hashed). Same set of files uploaded in any order -> same `document_id` -> same cached curriculum graph (`~/.studybuddy/graphs/doc_{document_id}.json`) is replayed instead of regenerated.
- **Session History** (`GET /library/history`, `POST /library/history/resume`) is backed by JSON files at `~/.studybuddy/sessions/{session_id}.json` (+ `doc_{document_id}.json` for dedup, + `latest.json`), written by `session_commit.py`'s `commit_session_snapshot()`. A resumed session restores every file into a **new** session-scoped folder (copied from the per-file PDF cache) and reuses the existing ChromaDB-indexed chunks under the original `session_id` -> it never re-chunks or re-indexes.
- **Duplication across sessions is an accepted tradeoff** for isolation -> uploading the same PDF in two sessions stores it twice on disk. This was an explicit architectural decision, not an oversight; do not "optimize" it back into a shared directory.
- Titles: `BrainAgent.generate_session_title()` derives a human title once per `document_id` (reused on every subsequent Push, not regenerated); `_fallback_topic_name()` guards the curriculum's root node label the same way, falling back to a second Cerebras attempt via `generate_session_title()` before ever falling back to filename munging (arXiv-style filenames like `1706.03762v7.pdf` carry no real title information).

### Agent Roster

All agents call `CerebrasClient.structured_complete()` with `strict=True` Pydantic schemas, or `stream_complete()` for token-by-token output. Independent calls run in parallel via `asyncio` wherever the data doesn't depend on itself (per-section curriculum expansion, per-entity web research, per-note report processing).

| Agent | Role |
|---|---|
| **Brain Agent** (`brain_agent.py`) | Derives curriculum tree (`derive_root_and_sections` → `expand_section` → `cleanup_curriculum`, multi-document aware, cross-paper merge detection), builds RAG queries, generates session titles, incorporates Cognee prior knowledge |
| **Tutor Agent** (`tutor_agent.py`) | 3-part grounded lessons (Anchor + cited Grounded Truth + lazy HTML5 visual), flashcard/quiz generation, server-side syntax pre-flight before sending visuals, sandbox repair |
| **Evaluator Agent** (`evaluator_agent.py`) | Reads full session journal on `END_SESSION`; the model classifies each node's demonstrated understanding against a fixed rubric (`building_basics`/`foundational`/`comfortable`/`sophisticated`) from the *sophistication* of questions/quiz answers/Feynman explanations -> it never invents numeric scores. A deterministic rubric map converts the classification to the 4-axis score patch; `GraphStateManager` enforces the monotone clamp downstream |
| **Study Buddy Agent** (`study_buddy_agent.py`) | Powers the Feynman-method tab: Socratic-method persona (named "Clara") that asks the student to teach a concept, adapts age/tone to familiarity level, asks follow-ups grounded in the node's chunks. Aware of `is_merged` nodes -> asks cross-document questions instead of treating a merge as one paper |
| **Net Research Agent** (`net_research_agent.py`) | Decomposes a Net Support chat question into independent research sub-agents so 2+ distinct entities/topics never get conflated in one search -> see **Query Decomposition** below |
| **Report Agent** (`report_agent.py`) | Powers the Report Canvas: processes each margin annotation/highlight statelessly into a `NoteInsight`, pools them (persisted to a per-PDF ephemeral cluster via `MemoryService`), then synthesizes a textbook-style streamed report; can incorporate web context in Net Support mode and attaches a grounded visual at the end via `ModalityRouter` |
| **Infinity Wiki Agent** (`infinity_wiki_agent.py`) | YouTube search + transcript selection -> only fires on explicit "Deep Dive" button click |
| **Wiki Agent** (`wiki_agent.py`) | Streams grounded 3-section Markdown cards for Infinite Wiki tab -> auto-fires on text selection, recursive drill-down |
| **Senses Agent** (`senses_agent.py`) | Multimodal ingestion (images, audio) via Gemma 4 vision (base64 data URIs only). Vision model MUST be `gemma-4-31b` -> not `llama-4-scout` |
| **Modality Router** (`modality_router.py`) | Classifies a concept/report into which visual type (if any) best fits it -> feeds both `TutorAgent.generate_visual`/`generate_plot` and the Report Canvas's auto-attached visual |

### Query Decomposition (Net Support Chat)

`CHAT_TURN` in `net_support` mode no longer uses OpenAI-style `tools=[...]` function calling. Instead, `NetResearchAgent.plan()` runs *before* the final synthesis call: it decides `needs_web` and, if the question involves 2+ distinct people/entities/topics that could be confused with each other (e.g. two people sharing a name), produces one `SubQuery` per entity. Each sub-agent then runs `research_subquery()` in isolation via `asyncio.gather` -> its own Tavily search, its own grounded summary, blind to the other sub-agents' results -> and only the final synthesis call ever sees all the labeled findings together, folded in as an extra `system` message. **The final `stream_complete()` call has no `tools=` parameter at all** -> the system prompt must never instruct the model to "call" a tool itself (it has no mechanism to), only to use the pre-fetched WEB RESEARCH section if present.

### Familiarity Profiles

Student-selected level changes prompt vocabulary throughout the session:

- `eli5` -> sensory analogies, zero math, ≤2-syllable vocabulary
- `high_school` -> standard terminology defined inline, real-world examples
- `graduate` -> assume domain competence, focus on edge cases
- `expert` -> pure synthesis, proofs, no analogies

### Knowledge Graph

React Flow canvas. 6–25 concept nodes derived from uploaded content. Nodes: typed edges, sized by average mastery score, coloured by status (`LOCKED` grey / `ACTIVE` blue / `MASTERED` green). Four scores per node: **Memory, Comprehension, Structure, Application** (0–100).

**Node score invariant -> monotone non-decreasing.** Scores can only increase. Enforced in two places -> both must stay correct or student progress is permanently corrupted:

- `backend/app/services/graph_state.py` → `GraphStateManager.apply_node_patch()`
- `frontend/src/store/graphStore.ts` → `applyNodePatch()`

### Study Panel -> Flat Tab Layout

The right-side panel (`ScientificFigurePanel.tsx`) uses a flat single-row `TabBar` component. Tabs: **Chat · Infinite Wiki · Flashcards · Quiz · Feynman**. No nested tab groups.

### Margin-Gutter Annotations

When in Read mode, each PDF page is wrapped in `display:flex` with a 272px `MarginGutter` column beside it. Notes are positioned with `position:absolute; top: anchorYNorm * pageHeightPx` inside the gutter -> they scroll with the page and never drift.

- Draft note state: `"idle" | "draft" | "saving" | "error"`. Retry button shown on error.
- Saves locally (in-memory via `interactionStore`) when `documentId`/`sessionId` are missing; otherwise POSTs to `POST /annotations`.
- Annotations persist to disk at `~/.studybuddy/annotations/{document_id}.json` via `AnnotationService`.

### Context Broker (`contextStore.ts`)

A Zustand store shared between `ChatTool` and `InfiniteWiki`:

```typescript
{ selectionSnippets, selectionText, surroundingContext, familiarity }
setSelection(snippets, text, surrounding) / clearSelection()
```

- `PDFReader` pushes to contextStore on text selection in DEFAULT (Read) mode.
- `clearSelection()` is called when the browser selection collapses in Read mode -> prevents ghost chips.
- `ChatTool` shows a `↳ "quoted text" ×` chip inline above the textarea when context is present.
- `InfiniteWiki` auto-fires on `selectionText` change (400ms debounce) when its tab is active.

### Infinite Wiki

Page stack (`WikiPage[]`) with `currentIdx`. **Off-by-one fix** -> when stack is empty, new page lands at index 0:

```typescript
setCurrentIdx(stack.length === 0 ? 0 : currentIdx + 1)
```

`WIKI_TOKEN` / `WIKI_DONE` WebSocket events are dispatched as `CustomEvent` on `window` (since the WS hook lives at App level). `InfiniteWiki` listens via `window.addEventListener("wiki-token", ...)`.

### Study Tools (4 tabs per node)

- **Chat** (`ChatTool.tsx`) -> multi-turn, RAG-grounded, citations inline, streamed via `CHAT_TOKEN` WS events. Accepts `selection_text` + `surrounding_context` from contextStore. Net Support mode uses the Net Research Agent's query-decomposition pattern (see above). The mic button is **dictation only**: it uses `useSpeechInput` / `TRANSCRIBE_AUDIO`, appends the transcript into the draft, and never auto-sends or interprets commands.
- **Flashcards** (`FlashcardTool.tsx`) -> open-recall, self-graded (Again / Hard / Good / Easy), preferentially sourced from question chunks
- **Quiz** (`QuizTool.tsx`) -> forced-choice MCQ (1 correct + 3 distractors), generated from question chunks
- **Feynman** (`StudyBuddyTool.tsx`, backed by `StudyBuddyAgent`) -> agent plays curious persona "Clara"; student teaches, agent asks follow-ups. Driven by `STUDY_BUDDY_INIT` / `STUDY_BUDDY_TURN` / `STUDY_BUDDY_AUDIO` WS events, not a `FEYNMAN_*` namespace despite the tab label. Keep `STUDY_BUDDY_AUDIO` separate from dictation: it is the future voice-turn path, while `TRANSCRIBE_AUDIO` is pure transcription.

### STT Dictation, VAD, and Voice Benchmarks

Current voice work is a modular **transcription-only slice** of the future voice pipeline. Chat depends on the small dictation boundary in `frontend/src/hooks/useSpeechInput.ts`; Chat should not know about `MediaRecorder`, WAV encoding, whisper.cpp, VAD internals, or backend model files. If STT is unavailable, the mic is disabled/falls back cleanly and normal typing must continue unchanged.

Backend STT lives behind `backend/app/services/transcription_service.py`:

- `TranscriptionService.transcribe(wav_path) -> STTResult` returns STT facts only: transcript, segments, language fields when exposed, inference time, model config, success/error.
- Current default model config is `backend="whisper.cpp"`, `wrapper="pywhispercpp"`, `model="base.en"`, `model_file="ggml-base.en-q5_1.bin"`, `quantization="q5_1"`, `language="en"`, `task="transcribe"`, `translate=False`.
- The model is loaded by explicit file path, not pywhispercpp shorthand. Default path is `%LOCALAPPDATA%/pywhispercpp/pywhispercpp/models/ggml-base.en-q5_1.bin`; override with `STT_MODEL_PATH` for benchmark comparisons.
- Do not put logging assembly inside `TranscriptionService`; the websocket/orchestration layer owns audio metadata, request metadata, frontend timing, and JSONL row construction.

VAD is split into two layers:

- **Browser VAD** (`frontend/src/lib/browserVad.ts`) is online but non-destructive. It can drive UX auto-stop and logs `client_vad_*` fields, but it must not trim audio, suppress upload, or declare a clip invalid. Browser still uploads the full recorded audio after decode/resample/WAV encoding.
- **Backend VAD** (`backend/app/services/voice_activity_service.py`) is authoritative preprocessing. Live dictation defaults to `STT_VAD_ENGINE=none`; `ten` and `silero` are opt-in. Guardrails are mandatory: fall back to original audio on unsafe trim ratio, too-short speech, no-speech short clips, or VAD errors.

Voice benchmark logging is schema-versioned JSONL under `logs/voice/`:

| File | Purpose |
|---|---|
| `browser_pipeline.jsonl` | Real app dictation rows (`benchmark_type: "browser_pipeline"`) including browser timing, websocket roundtrip, backend VAD, STT result |
| `offline_model_benchmark.jsonl` | Fixed WAV rows (`benchmark_type: "offline_model"`) for model/VAD comparisons |
| `vad_benchmark.jsonl` | Reserved for VAD-only benchmark rows |
| `errors.jsonl` | Voice telemetry/errors |
| `archive/` | Legacy and old benchmark logs |

Offline benchmarks use `backend/app/benchmarks/stt_offline_benchmark.py`. It scans every `*.wav` under `benchmarks/audio/raw/`, normalizes each file into `benchmarks/audio/normalized/` as 16 kHz mono signed 16-bit PCM WAV, then runs VAD into `benchmarks/audio/processed/` before STT. Default offline comparison is `none,silero`; TEN remains available by passing `--vad none,ten`.

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.benchmarks.stt_offline_benchmark --vad none,silero
```

Benchmark manifest rows live in `benchmarks/stt_clips.json`. Keep `recording_instruction` separate from `expected_text`; WER must score only what was actually spoken, not prompts like "Stay silent for two seconds, then say...".

Hard-won STT/VAD pitfalls from implementation:

- Browser audio originally reached the backend as WebM/Opus and later WAVs with the wrong format; whisper.cpp needs canonical WAV. Browser dictation now encodes 16 kHz mono WAV, and offline benchmarks normalize raw clips before both VAD and STT.
- whisper.cpp/pywhispercpp failed with `file does not start with RIFF id` and `WAV file must be 16000 Hz` when the input path was not a real 16 kHz WAV. Do not bypass the WAV prep/normalization path.
- Do not use model shorthand like `Model("base.en-q5_1")`; load explicit model files and log `model`, `model_file`, and `quantization` separately.
- Quantization is inferred from filenames like `ggml-base.en-q5_1.bin -> q5_1`; unquantized `ggml-base.en.bin` should log `quantization: "none"` and `compute_type: "unknown"`.
- A frontend silence-trim attempt once trimmed about 96% of a clip and caused blank/failing STT. Keep browser VAD non-destructive; backend VAD has guardrails and fallback fields (`server_vad_fallback_used`, `server_vad_fallback_reason`, `server_trim_ratio`).
- TEN VAD initially appeared to fail across stereo clips because the offline benchmark passed stereo WAVs into VAD. Normalize raw clips to 16 kHz mono s16 before every engine, including `none`, for fair comparison with browser dictation.
- Some WER looked artificially bad because manifest `expected_text` included recording instructions. Separate instructions from expected speech.
- Whisper can fall into repetition loops on noisy/silent/unclear clips; rows include `possible_repetition_loop`, `repeated_phrase_count`, and `repeated_phrase` from `transcript_diagnostics.py`.
- Full transcripts can be sensitive. `VOICE_LOG_TRANSCRIPTS=false` should log transcript length while omitting transcript text for app usage/demo runs.

### Report Canvas (`ReportView.tsx`, separate from the 4-tab panel)

Turns the student's own margin annotations/highlighted passages (not the source PDF directly) into a synthesized, textbook-style, streamed report -> triggered from the Knowledge Graph page (`TreePage.tsx`), not the reading panel. Each `AnnotationService`-stored note is processed **statelessly** into a `NoteInsight` (`ReportAgent.process_note`, run concurrently via `asyncio.gather`), pooled and persisted to a per-PDF ephemeral cluster in `MemoryService` so an *edit* to the report (`edit_instruction`) can re-synthesize from the already-processed notes instead of reprocessing them. `REPORT_CLOSE` flushes that cluster. Net Support mode folds in a Tavily search on the report's topic; on completion, `ModalityRouter` classifies the finished text and may attach one auto-generated visual (`REPORT_SECTION_VISUAL`).

### Visual Sandbox

**Lazy by default** -> `LEARN_NODE` returns lesson text only. The visual is generated only when the student opens the Visual tab (`GENERATE_VISUAL` WS event). Eager mode is opt-in.

Five visual types: `three.js` (anatomy/molecules, Three.js r128 CDN), `canvas` (physics/chem animations, vanilla `requestAnimationFrame`), `katex` (formulas, KaTeX CDN), `plot` (functions/distributions, inline SVG/Canvas), `quote` (legal articles/named papers, styled `<blockquote>`).

Server-side syntax pre-flight (`compile(script, '<visual>', 'exec')`) catches truncated or broken JS before the iframe sees it. Client-side `onerror` posts `SANDBOX_ERROR` back to `POST /sandbox/repair`; student sees "Repairing..." not red text.

### WebSocket Protocol

All messages: `{ "type": str, "data": dict }` -> never bare strings. Dispatch table in `backend/app/websockets/handlers.py`:

| Event | Action |
|---|---|
| `BUILD_GRAPH` | Kicks off `_build_graph_streaming()` -> root+sections, then parallel per-section expansion, streaming `GRAPH_NODE_ADDED`/`GRAPH_EDGE_ADDED` as they resolve → `GRAPH_BUILD_DONE` |
| `LEARN_NODE` | RAG fetch → lesson text → `LESSON_PAYLOAD` |
| `GENERATE_VISUAL` | `TutorAgent.generate_visual` (with preflight) → `VISUAL_PAYLOAD` |
| `REPORT_COMPILE` / `REPORT_CLOSE` | Report Canvas: process/pool annotations → stream `REPORT_TOKEN`* → `REPORT_DONE` (+ optional `REPORT_SECTION_VISUAL`) / flush the per-PDF cluster |
| `WIKI_RECALL_GENERATE` | Active-recall quiz for a Wiki card → `WIKI_TOKEN`* + `WIKI_DONE` |
| `CHAT_TURN` | RAG fetch → (Net Support: plan + parallel sub-agent research) → stream → `CHAT_TOKEN`* + `CHAT_DONE`. Accepts `selection_text`, `surrounding_context`, `knowledge_mode`. |
| `FLASHCARDS_REQUEST` | Generate from question+content chunks → `FLASHCARDS_READY` |
| `QUIZ_REQUEST` | Generate MCQs from question chunks → `QUIZ_READY` |
| `FLASHCARD_GRADE` | Journal append only |
| `QUIZ_SUBMIT` | Journal append → `QUIZ_FEEDBACK` |
| `STUDY_BUDDY_INIT` / `STUDY_BUDDY_TURN` / `STUDY_BUDDY_AUDIO` | Feynman-method turns as "Clara" (text or transcribed audio) → streamed tokens + done event |
| `TRANSCRIBE_AUDIO` | Pure dictation STT only: audio → transcript → `TRANSCRIBED`; does **not** trigger a chat/agent response |
| `STT_FRONTEND_TIMING_LOG` | Appends browser-pipeline timing/VAD telemetry to `logs/voice/browser_pipeline.jsonl` using the same `request_id`/`run_id` |
| `STT_ERROR_LOG` | Appends voice telemetry errors to `logs/voice/errors.jsonl` |
| `WIKI_DEEPDIVE_REQUEST` / `WIKI_DEEPDIVE_SUMMARIZE` | Infinity Wiki Deep Dive: YouTube search + transcript select → summarize |
| `CONTEXT_CARD_REQUEST` | `WikiAgent.stream_card()` → cached in `output_cache` → `WIKI_TOKEN`* + `WIKI_DONE` |
| `WIKI_VISUAL_GENERATE` | Attaches a visual to an Infinite Wiki card, same preflight/repair path as `GENERATE_VISUAL` |
| `EVALUATE_SESSION` | "Push": Evaluator scores journal → monotone score patches → **commits Session History** (`commit_session_snapshot`) → `StudentMemoryService.push_session()` (Cognee session cache write) → `SESSION_EVALUATED` |
| `PROGRESS_REQUEST` | Deterministic (no-LLM) per-node activity tally from the journal → drives node fill/completion UI |
| `CACHE_CLEAR` | Clears `output_cache` entries for a node |
| `END_SESSION` | `StudentMemoryService.flush_session()` -> `cognee.improve()` flushes the session's cached memory into the permanent graph → summary MD written → `SESSION_COMPLETE` |

### Error Handling

`cerebras_errors.py` (no SDK import -> independently unit-testable) defines `CerebrasErrorKind`: `auth_lost / rate_limited / model_unsupported / generic`. `CerebrasClient` tracks rate-limit cooldown windows and short-circuits future calls without hitting the API. Health state exposed at `GET /api/health`; frontend polls on mount and shows a banner.

`CerebrasClient.structured_complete()` catches both `json.JSONDecodeError` AND `pydantic.ValidationError` (Cerebras can return truncated JSON / EOF) and retries once. `BrainAgent.extract_curriculum()` caps each document's `structure_text` to 3000 chars and total to 10000 chars to prevent context overflow.

### Backend Startup Race

Python startup takes ~10–15s (embedding model warmup). `SetupModal` polls `GET /api/health` every 1s on mount and disables the "Start Studying" button until the backend responds. `App.tsx` holds off rendering `SetupModal` for a flat 2s on mount (a plain timer, no request) to reduce Vite proxy ECONNREFUSED flash during startup.

### File System

Electron IPC handles all writes -> `window.electronAPI.saveFile(path, content)` via `contextBridge`. Session summaries land at `~/.studybuddy/summaries/[Topic]_Summary.md`. Falls back to browser download anchor when `window.electronAPI` is undefined (browser dev mode without Electron).

All persistent app state lives under `~/.studybuddy/`:

| Path | What |
|---|---|
| `session_uploads/{session_id}/` | This session's own uploaded files, isolated per session (see **Per-Session File & History Architecture**) |
| `sessions/{session_id}.json`, `doc_{document_id}.json`, `latest.json` | Session History entries (title, familiarity, nodes, content_files, file_ids) |
| `graphs/{session_id}.json`, `graphs/doc_{document_id}.json` | Live per-session graph state + content-addressed curriculum cache (replayed on matching re-upload) |
| `pdfs/{file_id}.pdf` | Per-file PDF cache, keyed by `file_id` (never `document_id` -> that's a combined-set hash, not a real filename) |
| `annotations/{document_id}.json` | Margin notes |
| `summaries/[Topic]_Summary.md` | End-of-session Markdown export |
| `cognee/` | Cognee's own LanceDB + SQLite data root (see **Cognee Architecture**) *and*, in separate subfolders (`clusters/`, `trajectory/`), the unrelated disk-only `MemoryService` |

### Deployment Environment / Rate Limits

To allow StudyBuddy to be deployed as a demo on platforms with tight resource constraints (e.g. Hugging Face Spaces) without being killed, the app supports a `DEPLOYMENT_ENV` environment variable:
- If `DEPLOYMENT_ENV=demo`: Internal semaphores throttle concurrent LLM and pipeline calls severely (e.g. max 5 concurrent Cerebras calls, max 2 highlight processes) to prevent 429s or container OOM kills.
- If `DEPLOYMENT_ENV=desktop` (the default): Concurrency limits are uncapped / significantly expanded (e.g. 50 concurrent Cerebras calls) to run at full speed on local hardware.

---

## Vite Proxy -> All Backend Routes Must Be Listed

`frontend/vite.config.ts` proxies specific path prefixes to `http://127.0.0.1:8765`. If you add a new FastAPI router with a new prefix, you **must** add it to the proxy config or all frontend fetch calls to that prefix will 404 in dev.

Current proxied prefixes: `/api`, `/session`, `/sandbox`, `/library`, `/annotations`, `/regions`, `/review`, `/ws`. (`/ingest` is a stale proxy entry left over from the pre-per-session upload flow -> no router registers that prefix anymore; harmless but don't treat its presence as evidence the endpoint still exists.)

---

## Pydantic Core Schemas

These are locked -> agents must output exactly to these shapes:

```python
class NodePatch(BaseModel):
    node_id: str
    status: Optional[Literal["LOCKED", "ACTIVE", "MASTERED", "STRUGGLING", "DEGRADED"]] = None
    updated_description: Optional[str] = None
    new_children: Optional[List[str]] = None
    score_patch: Optional[Dict[str, int]] = None  # memory|comprehension|structure|application

class HTML5VisualPayload(BaseModel):
    html_code: str  # fully self-contained, no external src attributes
    animation_type: Literal["three.js", "canvas", "katex", "plot", "quote"]

class OrchestratorAction(BaseModel):
    intent: Literal["UPDATE_GRAPH", "GENERATE_VISUAL", "STREAM_CHAT", "TOOL_CALL"]
    chat_stream_response: str = ""
    graph_patches: Optional[List[NodePatch]] = None
    visual_payload: Optional[HTML5VisualPayload] = None
    tool_execution: Optional[ExternalAction] = None
```

Structured outputs always use `strict=True` + `additionalProperties: false` at every level. `CerebrasClient._build_schema()` strips `$defs` before passing to the API (Cerebras strict mode does not support `$ref`).

---

## Cerebras API Reference

- **Model ID:** `gemma-4-31b` -> always pinned explicitly; never omit or the SDK may resolve a retired default
- **Context:** 32K MCL (message context limit) / 65K MSL
- **Structured outputs:** `response_format.type = "json_schema"`, `strict: true`
- **Image input:** multimodal via `image_url` content type, **base64 data URIs only** -> hosted URLs not supported
- **Reasoning:** off by default; enable with `reasoning_effort: "low"|"medium"|"high"`
- **Tool calling:** `parallel_tool_calls=True` supported

---

## Key Constraints

- Gemma 4 generates **structure** (topic tree) and **translation** (rephrasing) only -> never factual content from its own weights
- Every AI answer in chat must cite its RAG source: `[Source: <label>, chunk <n>]`
- Out-of-scope questions: answer from the nearest relevant chunk and note it is not directly covered, never fabricate
- Sandbox iframe: `sandbox="allow-scripts"` only, `srcdoc` only, HTML fully self-contained (no external `src`)
- Cognee never writes to cloud, local LanceDB only at `~/.studybuddy/cognee/`
- Python 3.11+ required on host machine (assumed installed; not bundled in v1)
- Vision model for `SensesAgent`: MUST be `gemma-4-31b` only
- **Grounded-only generation** -> Gemma 4 organises and rephrases your uploaded content. It never generates facts from its own weights (except in Net Support mode, where web sources are cited)
- **Source citations** -> every AI answer cites its source: `[Source: filename, chunk N]`
- **Monotone mastery** -> node mastery scores can only increase, never decrease
- **Local-first data** -> all student memory stays at `~/.studybuddy/`. Nothing is sent to third-party storage
- **Proxy rule** -> when adding a new FastAPI router, add its path prefix to `frontend/vite.config.ts` proxy list or dev fetch calls will 404
- **No folder-wide upload state** -> this was an explicit architectural decision (not an oversight): each session owns its own upload folder (`~/.studybuddy/session_uploads/{session_id}/`), never a shared/global directory. Do not reintroduce a shared uploads directory, a "clear all files" endpoint, or any code path that scans across sessions for "existing files" -> see **Per-Session File & History Architecture**

## Planned V2

Google Tasks/Calendar, full Voice AI (streaming STT -> LM -> TTS, barge-in, proactive interruption), Handwriting synthesis engine, Daily cron logs, OER fetching (no Zero-to-Hero content generation from external APIs)

## Imported Claude Cowork project instructions
### Codex subagent-driven development

Codex subagents live in `.codex/agents/` and mirror the Claude profiles in `.claude/agents/`. Use them when executing a written implementation plan with independent tasks:

- `backend`: backend-only Python/FastAPI implementation and backend tests.
- `frontend`: frontend-only React/Vite/TypeScript implementation and frontend tests.
- `tester`: dedicated test-writing, regression, hardening, and suite validation.
- `reviewer`: read-only spec compliance and code-quality review.

Workflow:

1. Keep the controller role in the main conversation.
2. Hand each implementer/tester a single task brief, preferably `.superpowers/sdd/task-N-brief.md`, plus the report path it must write.
3. Require one focused commit per completed task and targeted `git add` only.
4. After each implementation task, hand `reviewer` the task brief, implementer report, global constraints, and a diff package. Do not mark the task done until spec compliance is clean and task quality is approved.
5. Dispatch a fix subagent for Critical or Important review findings, then re-review.
6. Run a final whole-branch review before calling the branch complete.

Codex setup note: subagent dispatch requires multi-agent support in the local Codex config:

```toml
[features]
multi_agent = true
```
