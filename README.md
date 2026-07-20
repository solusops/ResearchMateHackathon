<p align="center">
  <img src="https://img.shields.io/badge/Cognee-1.2.2-6E56CF?style=for-the-badge" alt="Cognee Memory" />
  <img src="https://img.shields.io/badge/React_18-Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="React + Vite" />
  <img src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Electron-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron" />
</p>

# ResearchMate

![ResearchMate](assets/smallsnap.gif)

Reading papers is still a solo grind: PDF in one window, notes somewhere else, Google tabs everywhere, ChatGPT on the side, Anki later, Zotero maybe, and your own half-broken memory trying to hold the thread.

ResearchMate turns one paper into a living workspace. You open the paper, and suddenly you are not alone: a small lab appears around it.

![ResearchMate lab architecture](assets/researchmate-lab-architecture.svg)

Instead of one chatbot, ResearchMate gives you a lab bench of grounded helpers: one explains, one challenges, one builds your wiki, one creates practice, one tracks what you forget, and one connects the paper to your longer research direction.

Every paragraph can become a Feynman explanation, a flashcard, a quiz, a wiki node, a debate, a related-paper search, or a research idea.

The language model (Gemma 4 on Cerebras) is the fast, grounded voice.

**[Cognee](https://www.cognee.ai/) is the lab notebook that makes it a *partner* instead of a document Q&A box**, a hybrid graph+vector memory that every agent reads before it acts and writes after you work.

---

## The Problem

Reading research is a long-horizon, accumulating activity but the tools for it have no memory and no shape.

- **Chatbots forget.** A pure-RAG tutor (or a raw LLM) knows only *what the current document says*. Reload the same paper next week and it re-explains what you've mastered, re-asks what you've answered, and never notices you've been stuck on the same idea for three sessions. There is no *you* in the loop.
- **Material arrives over time, but tools are one-shot.** Real study grows a corpus incrementally - add a chapter today, a problem set next week, connect them later. Session-based tools treat every upload as a disposable, isolated event with no through-line.
- **LLMs hallucinate, and "it rendered" isn't "it's right."** A model will happily fabricate a citation, a formula, or a visualization that runs cleanly and teaches something false.
- **"Understanding" gets faked with numbers.** A monotone score bolted onto a graph measures activity, not whether an *idea* actually holds up against the source.

## The Solution

ResearchMate is a grounded, **memory-load-bearing** research partner.

Your material groups into resumable **projects**; a knowledge graph gives it shape; every answer is sourced from *your* content; and a local hybrid graph+vector memory of *how you read, struggle, and explore* underlies every agent - so the lab rearranges itself around **this** learner and **this** research direction, not just the document open right now.

```mermaid
flowchart LR
  U["Upload your material<br/>(grouped into Projects)"] --> G["Auto-extracted<br/>Knowledge Graph"]
  G --> S["Workspace: Wiki · Chat<br/>Pair Buddy · Citation Graph"]
  S --> C["Commit"]
  C --> M[("Cognee memory<br/>day 10 &gt; day 1")]
  M -.->|"read before every action<br/>(Brain · Tutor · Evaluator · Curator)"| G
```

- **Grounded-only.** Agents organises and rephrases *your* material and cites every claim (`[Source: file, chunk N]`); it never invents facts from its weights (except explicitly-cited web results in Net mode).
- **Memory changes behavior, not just prompts.** The Brain restructures the curriculum on your history, the Tutor adapts per-concept, the Evaluator judges your ideas against your trajectory, and the Graph Curator spawns nodes for what you explored off-path (detailed below).
- **Ideas judged against sources, students never scored.** Two honest node states (`ongoing` / `completed`) and a cited-prose *idea-observer* replace fabricated mastery numbers.
- **Hallucination-resistant by construction.** Verbatim, self-checking anchors and a plan→QC→code→QC visual loop make fabricated content *unusable*, not merely discouraged.

---

## Cognee: the memory that makes it a study *partner*

The single most important thing about ResearchMate is that it doesn't start from zero every time.

RAG alone (ChromaDB, here) only knows **what the uploaded material says**.

Reload the same paper next week and a pure-RAG tutor re-teaches what you've mastered, re-asks what you've answered, and never notices you've been stuck on the same idea across three sessions.

[**Cognee**](https://www.cognee.ai/) is the layer that closes that gap, it remembers **how *this* student thinks**, persisted locally as a hybrid knowledge graph + vectors, and it is **load-bearing, not a bolt-on**: pull Cognee out and the app behaves *differently*, because memory shapes what the agents actually do.

Concretely, memory changes agent behavior at four points:

- **The Brain Agent branches the curriculum *structurally* on memory - it doesn't just read it as context.** Before a single node is drawn, `query_prior_knowledge()` recalls what you've engaged before, and the tree is **restructured**: ground you've mastered is collapsed or omitted, a **scaffold** node is inserted where your history reveals a gap, and sections are ordered from known → new. Nodes carry a `memory_tag` (`new` / `review` / `scaffold`) so the reshaping is visible in the graph itself - a returning student literally gets a different tree.
- **The Evaluator is a memory *reader*, not just a writer.** At Commit it judges each idea against your **trajectory** - "still conflates X as in an earlier session", "moved from *what-is* to *why* questions here" - not the current session in isolation. It's an **idea-observer**: it writes grounded, cited prose observations about your *ideas* (`cognee.remember()`), never a fabricated score.
- **The Tutor adapts per-concept from your cross-document history.** Opening a lesson pulls that concept's memory and adapts - skimming what you have, leaning into what you've struggled with - instead of teaching every student the same words.
- **A dedicated Graph Curator reads Cognee** to tell genuine engagement (an idea you actually developed) from a passing mention, and spawns new, distinctly-coloured "exploration" nodes for what you discovered off the planned path.

```mermaid
flowchart TB
  subgraph READ["READ - before acting: query_prior_knowledge() → recall(INSIGHTS)"]
    B["Brain Agent<br/>branches the curriculum structurally"]
    T["Tutor<br/>adapts each lesson per-concept"]
    E["Evaluator<br/>judges ideas against your trajectory"]
  end
  B & T & E --> J["Interaction Journal"]
  J -->|"Commit"| OBS["Idea-Observer<br/>cited prose observations (no scores)"]
  J -->|"Commit"| CUR["Graph Curator<br/>spawns exploration nodes"]
  OBS -->|"remember() + improve()"| COG[("Cognee<br/>~/.studybuddy/cognee")]
  CUR --> COG
  COG -.->|"feeds the next READ"| READ
```

And it never leaves the machine.

Cognee's data root is pinned to `~/.studybuddy/cognee/` (LanceDB for vectors, SQLite for relational metadata), and even its *embedding model* runs locally (`fastembed` / `sentence-transformers`) so a student's learning history is only ever on disk and in the grounded LLM calls that read and write it.

Without Cognee, ResearchMate is a well-built single-session RAG tutor. With it, **day 10 is structurally smarter than day 1** - which is the whole point of a study *partner*.

---

## Features

## What Works In This Build

### Project Start Window

![TODO: Project start window screenshot](assets/screenshots/01-project-start-window.png)

- Project-first workflow: create a named project, reopen an existing one, and add or remove papers over time.
- Material gating: ResearchMate does not study from empty space; papers are visibly the source of truth.
- Control room: project status, memory health, citation graph artifacts, settings, and activity updates are surfaced from the start window.
- Editable behavior: project preferences, learner profile, and internal agent skills can be adjusted through ResearchMate Settings.

### Paper-Centered Workspace

![TODO: Paper reader and workspace screenshot](assets/screenshots/02-paper-workspace.png)

- Read uploaded papers inside the app.
- Select text to ground Wiki and Chat.
- Add margin notes beside the paper.
- Send detected figures or regions into study tools.

### Knowledge Graph As Table Of Contents

![TODO: knowledge graph screenshot](assets/screenshots/03-knowledge-graph.png)

- Auto-generates a concept map from uploaded material.
- Uses honest states: ongoing or completed, not fake mastery scores.
- Uses Cognee memory to reshape future study.
- Commit runs the idea-observer, writes memory, and lets the Graph Curator add explored concepts.

### Citation Graph

![TODO: citation graph screenshot](assets/screenshots/04-citation-graph.png)

- Shows uploaded project papers as graph nodes.
- Connects papers with verified paper-to-paper citation/reference edges.
- Provides context for related-paper recommendations.

### Wiki

![TODO: wiki mode screenshot](assets/screenshots/05-wiki-mode.png)

- Turns selected terms into grounded explanation cards.
- Supports active recall prompts.
- Can attach grounded visuals through the visual service.

### Chat

![TODO: chat mode screenshot](assets/screenshots/06-chat-mode.png)

- Answers from project material and selected context.
- Supports `/quiz <topic>` and `/flashcards <topic>` as inline tools.
- Mic dictation is wired for transcription-only input: record audio, insert the transcript into the draft, then edit/send manually.
- Routes paper recommendation requests through project, citation, and memory context.
- Optional Net Support adds explicit web citations when configured.

### Pair Buddy

![TODO: pair buddy screenshot](assets/screenshots/07-pair-buddy.png)

- Runs Socratic pair-reading conversations.
- Feynman mode lets the student teach a concept back.
- Style feedback is stored as learner preference memory.
- Voice Buddy is visible as a future shell; dictation infrastructure exists, but full voice-out and hands-free STT -> LM -> TTS loop are deferred.

### Sandboxed Visuals

![TODO: sandboxed visual screenshot](assets/screenshots/08-sandboxed-visual.png)

- Generates visuals lazily.
- Declines when there is no meaningful grounding.
- Runs generated HTML in a sandboxed iframe.
- Repairs runtime errors through `/sandbox/repair`.

### Local Memory And Agent Skills

![TODO: memory/settings/skills screenshot](assets/screenshots/09-memory-and-skills.png)

- Cognee memory lives locally under `~/.studybuddy/cognee/`.
- Embeddings run locally through fastembed / sentence-transformers.
- Memory failures are surfaced as degraded/unavailable instead of silently becoming plain RAG.
- `research-memory-reviewer` is loaded as Cognee skill content for project memory review.

### Privacy

- All student data stays **local** at `~/.studybuddy/` -> nothing goes to the cloud
- ChromaDB vector store, session memory, annotations, and summaries are all file-based
- The only outbound calls are to the Cerebras API (inference) and optionally Tavily (web search)

---

## 🛠 Prerequisites

| Tool | Version | Install |
|---|---|---|
| Python | 3.12+ | [python.org](https://www.python.org/downloads/) |
| uv | latest | `pip install uv` or [docs.astral.sh/uv](https://docs.astral.sh/uv/) |
| Node.js | 20+ | [nodejs.org](https://nodejs.org/) |

---

## Quick Start

```bash
# 1. Clone
git clone https://github.com/solusops/StudyBuddy.git
cd StudyBuddy

# 2. Install dependencies
npm install
# Installs root + frontend Node workspaces and runs `uv sync --directory backend`.

# 4. API keys
cp backend/.env.example backend/.env
# Edit backend/.env:
#   CEREBRAS_API_KEY=csk-...       (required)
#   TAVILY_API_KEY=tvly-...        (optional -> enables Net Support mode)
#   YOUTUBE_API_KEY=...            (optional -> enables Deep Dive)

# 4. Launch
npm run dev
```

Open **http://localhost:5173**. The "Start Studying" button activates once the backend finishes loading (~10–15s on first run while the embedding model warms up).

---

## 🖥 Running

| Command | What it does |
|---|---|
| `npm run dev` | Starts Vite (`localhost:5173`) + uvicorn (`127.0.0.1:8765`) concurrently |
| `npm run dev:docker` | Same dev servers, bound to `0.0.0.0` for containers |
| `npm run dev:electron` | Full Electron desktop shell + Vite |
| `npm run setup:node` | Installs only Node dependencies, skipping backend postinstall |
| `npm run setup:backend` | Runs `uv sync --directory backend` |
| `cd backend && uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8765` | Backend only |
| `cd frontend && npm run dev` | Frontend only (browser, no Electron IPC) |

---

## Voice Dictation And STT Benchmarks

Current voice support is **dictation-only**. The Chat mic records audio, prepares a 16 kHz mono WAV in the browser, sends it through `TRANSCRIBE_AUDIO`, and inserts the returned text into the current draft. It does not auto-send, interpret voice commands, or trigger an agent response.

The backend STT boundary is `TranscriptionService.transcribe(...) -> STTResult`, backed today by `pywhispercpp` / whisper.cpp. The current default is:

| Setting | Value |
|---|---|
| Backend | `whisper.cpp` |
| Wrapper | `pywhispercpp` |
| Model | `base.en` |
| Model file | `ggml-base.en-q5_1.bin` |
| Quantization | `q5_1` |
| Language | `en` |
| Task | `transcribe` |
| Translate | `false` |

Override the model file with `STT_MODEL_PATH` when comparing variants:

```powershell
cd backend
$env:STT_MODEL_PATH = "$env:LOCALAPPDATA\pywhispercpp\pywhispercpp\models\ggml-base.en.bin"
.\.venv\Scripts\python.exe -m app.benchmarks.stt_offline_benchmark --vad none,silero
```

Voice benchmark logs are split by purpose under `logs/voice/`:

| File | What goes there |
|---|---|
| `browser_pipeline.jsonl` | Real app dictation: browser recording, WAV prep, websocket roundtrip, backend VAD, STT result |
| `offline_model_benchmark.jsonl` | Fixed WAV benchmarks for comparing STT models and VAD engines |
| `vad_benchmark.jsonl` | Reserved for VAD-only benchmark rows |
| `errors.jsonl` | Frontend/backend voice telemetry errors |
| `archive/` | Old benchmark runs, including the legacy single-file log |

For fixed audio benchmarks, put real recordings under `benchmarks/audio/raw/`. The runner scans every `*.wav` recursively, normalizes each file to 16 kHz mono signed 16-bit PCM WAV under `benchmarks/audio/normalized/`, optionally writes VAD-processed audio under `benchmarks/audio/processed/`, then runs STT.

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.benchmarks.stt_offline_benchmark --vad none,silero
```

Benchmark manifest entries live in `benchmarks/stt_clips.json`. For clips that include recording instructions, keep the spoken target separate:

```json
{
  "clip_id": "en_vad_research_pause_04",
  "path": "benchmarks/audio/raw/en_vad_research_pause_04.wav",
  "recording_instruction": "Stay silent for two seconds, then say the expected text.",
  "expected_text": "Explain why self attention is more parallelizable than recurrence.",
  "category": "vad_pause"
}
```

Browser VAD is online but non-destructive: it controls UX and telemetry only. Backend VAD is the authoritative preprocessing layer and is opt-in for live dictation through `STT_VAD_ENGINE=none|ten|silero`; default is `none`.

---

## Docker

For a reproducible browser-based dev run:

```bash
cp backend/.env.example backend/.env
# Edit backend/.env with your API keys.
docker compose up --build
```

Then open **http://localhost:5173**. The container runs the same Vite frontend and FastAPI backend as `npm run dev`; the Electron desktop shell still runs natively with `npm run dev:electron`.

Images are built on pull requests and pushed to GitHub Container Registry on pushes to the default branch by `.github/workflows/docker.yml`.

---

## 🚀 Full Deployment (No Installer)

ResearchMate does not ship a packaged installer/executable -> it's designed to be cloned and run as a standalone desktop app straight from source. This is the same three processes described above (Electron shell, Vite-built frontend, FastAPI backend), just run in production mode instead of `npm run dev`'s hot-reloading dev servers.

<details>
<summary>Click to expand -> clone, build, and launch as a standalone desktop app</summary>

```bash
# 1. Clone
git clone https://github.com/solusops/StudyBuddy.git
cd StudyBuddy

# 2. Dependencies
npm install
# Installs root + frontend Node workspaces and syncs backend Python deps.

# 4. API keys
cp backend/.env.example backend/.env
# Edit backend/.env:
#   CEREBRAS_API_KEY=csk-...       (required)
#   TAVILY_API_KEY=tvly-...        (optional -> enables Net Support mode)
#   YOUTUBE_API_KEY=...            (optional -> enables Deep Dive)
# Keys can also be entered later from the in-app Setup screen -> it writes back to this same file.

# 5. Build the frontend for production (Vite dev server is not used in this flow)
npm run build:frontend

# 6. Activate the backend's uv-managed virtualenv in this shell
#    (electron/main.js spawns a plain `python` process -> it must resolve to the
#    venv's interpreter, which is what has all backend dependencies installed)
#    Windows (PowerShell):
.\backend\.venv\Scripts\Activate.ps1
#    Windows (cmd.exe):
backend\.venv\Scripts\activate.bat
#    macOS / Linux:
source backend/.venv/bin/activate

# 7. Launch the desktop shell (production mode: loads frontend/dist, not localhost:5173)
npx electron .
```

Re-running the app after the first setup only requires steps 6 and 7 (re-activate the venv in your shell, then `npx electron .`) unless you `git pull` new backend dependencies or frontend changes, in which case re-run `npm install` / `npm run build:frontend` first.

</details>

---

## How to Use

## How To Use

1. Open ResearchMate.
2. Create a project or reopen an existing one.
3. Add the papers ResearchMate is allowed to use.
4. Build the project graph.
5. Open a concept from the graph, then start studying.
6. Read in the PDF workspace and select text when you want grounded help.
7. Use Wiki for quick drill-downs.
8. Use Chat for questions, `/quiz <topic>`, `/flashcards <topic>`, and paper recommendations.
9. Use Pair Buddy for Socratic/Feynman-style explanation practice.
10. Open Citation Graph to inspect paper-to-paper relationships.
11. Commit when you want ResearchMate to write observations into memory and update the project.

---

## System Design Patterns

Beyond the Cerebras-shaped decomposition described above, a handful of deliberate patterns recur throughout the codebase:

### Content-addressed document identity

Two hash-based identifiers drive caching and dedup: a `file_id` (SHA-256 of one file's bytes) and a `document_id` (an order-independent combined hash of the whole file *set* in a session -> sorted per-file hashes, joined, re-hashed). Uploading the same set of papers again, in any order, resolves to the same `document_id`, which means the curriculum tree is *replayed* from `~/.studybuddy/graphs/doc_{document_id}.json` instead of regenerated -> a real latency and cost win for anyone re-studying the same material, with a defense-in-depth validity check (structural soundness + full document coverage) before a cached tree is trusted, falling back to regeneration if it isn't.

### Multi-stage curriculum generation with cross-paper merge detection

The curriculum pipeline is three explicit stages, not one call: `derive_root_and_sections()` (coarse root + sections, each tagged with which source document(s) it draws from) → `expand_section()` (one parallel call per section, fed only that section's relevant document excerpts, aware of sibling sections so it doesn't duplicate their topics) → `cleanup_curriculum()` (sees every node's source filenames and explicitly looks for the same concept described differently across papers, merging those into one node tagged `is_merged` with a `merge_summary` explaining what's shared vs. distinct). Every downstream consumer of a merged node -> lessons, chat, Feynman -> gets told it's a merge so it attributes claims to the correct paper instead of blending two treatments into one voice.

### Ideas judged against sources, never students scored

The graph holds two node states - *ongoing* and *completed* (explicit, via a "Mark Completed" button) - not a numeric mastery score. Evaluation was deliberately re-founded away from grading a human and toward **pressuring-testing ideas against the literature**: the Evaluator is an *idea-observer* that writes short, cited, prose observations about your *ideas* and how they held up (`cognee.remember()`), judged against your cross-session trajectory. There's no fabricated score to protect, and no rubric lookup table - the durable output is a grounded memory the graph refines over time, which is exactly what makes the Cognee layer load-bearing rather than decorative.

### Lazy generation + self-healing sandbox

Visuals are never generated eagerly -> `LEARN_NODE` returns lesson text only; the (often expensive) HTML5 visual is generated on-demand only when the student opens the Visual tab. Once generated, it goes through a server-side syntax pre-flight (`compile(script, '<visual>', 'exec')`) before ever reaching the sandboxed iframe (`sandbox="allow-scripts"`, `srcdoc` only, no external `src` -> fully self-contained), and a client-side runtime error triggers an automatic repair round-trip instead of surfacing a broken visualization to the student.

### Structured output as the connective tissue

Every agent-to-agent and agent-to-frontend boundary is a `strict=True` JSON-schema Pydantic model, never free-text parsing. `CerebrasClient._build_schema()` inlines `$ref`s and forces `additionalProperties: false` at every nesting level (Cerebras's strict mode rejects `$ref`), so a dozen independently-developed agents can compose without any of them needing a bespoke text parser for another agent's output.

### Defense-in-depth over trust-the-first-answer

Several pipelines validate a generated artifact and fall back rather than assuming success: a cached curriculum graph is checked for structural validity and full document coverage before replay; a curriculum "cleanup" pass that would drop content is rejected in favor of the pre-cleanup tree; a blank/generic curriculum root label triggers a second, differently-framed LLM attempt before ever falling back to (much weaker) filename-derived naming.

---

## 🧱 Architecture

Three processes at runtime, inside one Electron shell - a React renderer, a FastAPI backend hosting every agent + the RAG store, and two persistence layers (ChromaDB for content, Cognee for load-bearing memory). The only cloud call is grounded Gemma 4 inference on Cerebras; web sources are optional and per-turn.

```mermaid
flowchart TB
  subgraph SHELL["🖥  Electron Desktop Shell"]
    direction TB
    FE["React + Vite Renderer - :5173<br/>Project Start Window · PDF Reader · Knowledge Graph · Wiki · Chat · Pair Buddy · Citation Graph"]
    subgraph BE["FastAPI Backend - :8765"]
      WS["WebSocket dispatch (BUILD_GRAPH · CHAT_TURN · COMMIT_PROJECT · …)"]
      AG["Agent roster<br/>Brain · Tutor · Evaluator(idea-observer) · Graph Curator<br/>Net Research · Draft · Wiki · Senses · Modality Router"]
      RAG[("ChromaDB - content RAG (per-project)")]
      MEM["StudentMemoryService"]
    end
  end
  FE <-->|"WebSocket + REST"| BE
  AG --> CB["LLM<br/>strict JSON schema + streaming"]
  MEM --> COG[("Cognee (local)<br/>LanceDB + SQLite · ~/.studybuddy/cognee")]
  AG -.->|"optional, per-turn"| NET["🌐 Tavily · arXiv · YouTube"]
```

<details><summary>Detailed component map (auto-generated)</summary>

```tree
┌────────────────────────────────────────────────────────────────┐
│                        Electron Shell                          │
│  ┌────────────────────────┬────────────────────────────────┐   │
│  │     React Frontend     │       FastAPI Backend          │   │
│  │     (Vite, port 5173)  │       (uvicorn, port 8765)     │   │
│  │                        │                                │   │
│  │  PDFReader ◄──────────►│  WebSocket /ws/{project_id}    │   │
│  │  InfiniteWiki          │  ├─ BrainAgent (curriculum)    │   │
│  │  ChatTool              │  ├─ TutorAgent (lessons)       │   │
│  │  FlashcardTool         │  ├─ NetResearchAgent (chat)    │   │
│  │  QuizTool              │  ├─ StudyBuddyAgent (Feynman)  │   │
│  │  PairBuddyTool         │  ├─ ReportAgent (canvas)       │   │
│  │  ReportView            │  ├─ WikiAgent / InfinityWiki   │   │
│  │  VisualSandbox         │  ├─ EvaluatorAgent             │   │
│  │  KnowledgeGraph        │  ├─ SensesAgent (vision)       │   │
│  │  EvaluationView        │  └─ ModalityRouter             │   │
│  │                        │                                │   │
│  │  Zustand Stores ──────►│  REST Routers                  │   │
│  │  (session, context,    │  ├─ /library   (per-session    │   │
│  │   interaction, graph)  │  │              upload+history)│   │
│  │                        │  ├─ /session   (create/commit/ │   │
│  │                        │  │              clear/trajectory)  │
│  │                        │  ├─ /regions   (figure detect)  │  │
│  │                        │  ├─ /annotations (margin notes) │  │
│  │                        │  ├─ /sandbox   (visual repair)  │  │
│  │                        │  ├─ /review    (Cognee recall)  │  │
│  │                        │  └─ /api       (health, keys)   │  │
│  │                        │                                 │   │
│  │                        │  Services                       │   │
│  │                        │  ├─ ChromaDB (per-session RAG)  │   │
│  │                        │  ├─ StudentMemoryService(Cognee)│   │
│  │                        │  ├─ MemoryService (report/traj.)│   │
│  │                        │  ├─ project_files/project_commit│   │
│  │                        │  ├─ LayoutService (PyMuPDF)     │   │
│  │                        │  ├─ OutputCache / JournalService│   │
│  │                        │  └─ AnnotationService           │   │
│  └────────────────────────┴───────────────────────────── ───┘   │
│                              │                                  │
│              ┌───────────────┼────────────────┐                 │
│    ┌─────────▼──────────┐    │    ┌────────────▼───────────┐    │
│    │          LLM       │    │    │   Cognee (local)       │    │
│    │                    │    │    │   LanceDB + SQLite     │    │
│    │                    │    │    │   ~/.studybuddy/cognee/│    │
│    └────────────────────┘    │    └────────────────────────┘    │
│                              │ (optional)                       │
│                    ┌─────────▼──────────┐                       │
│                    │  Tavily / YouTube  │                       │
│                    │  / OpenAlex        │                       │
│                    │  (Net Support,     │                       │
│                    │   Deep Dive,       │                       │
│                    │   Further Reading) │                       │
│                    └────────────────────┘                       │
└──────────────────────────────────────────────────────────────────┘
```

</details>

---

## 📂 Project Structure

<details><summary>Click to expand</summary>

```text
StudyBuddy/
├── electron/                  # Electron main process, backend spawn, preload IPC bridge
├── backend/
│   ├── app/
│   │   ├── agents/            # AI agent layer
│   │   │   ├── brain_agent.py         # Project graph extraction, memory-shaped structure, titles
│   │   │   ├── tutor_agent.py         # Grounded lessons, inline quiz/flashcards, visual generation
│   │   │   ├── net_research_agent.py  # Chat query decomposition + per-entity web research
│   │   │   ├── study_buddy_agent.py   # Pair Buddy / Feynman-style Socratic turns
│   │   │   ├── report_agent.py        # Deferred Report surface: note→insight/report synthesis
│   │   │   ├── wiki_agent.py          # Wiki card generation
│   │   │   ├── infinity_wiki_agent.py # Deep Dive: YouTube search + transcript summarization
│   │   │   ├── evaluator_agent.py     # Idea-observer: cited prose observations, trajectory-aware
│   │   │   ├── graph_curator.py        # Spawns "exploration" nodes for genuinely-developed topics
│   │   │   ├── draft_agent.py          # Draft Review backend: claim verification against project corpus
│   │   │   ├── senses_agent.py        # Vision model (figure/table description)
│   │   │   ├── modality_router.py     # Routes concepts/reports to visual type
│   │   │   ├── cerebras_client.py     # Cerebras SDK wrapper (structured + streaming)
│   │   │   └── cerebras_errors.py     # Error classification & rate-limit handling
│   │   ├── memory_skills/      # Cognee SKILL.md content (research-memory-reviewer)
│   │   ├── rag/               # ChromaDB vector store, embeddings, chunker
│   │   ├── schemas/           # Pydantic contracts (project, graph, journal, annotations)
│   │   ├── services/          # Business logic
│   │   │   ├── project_service.py     # Project registry and metadata
│   │   │   ├── project_files.py       # Per-project paper add/remove and upload isolation
│   │   │   ├── project_commit.py      # Project snapshot commit (history + resume)
│   │   │   ├── student_memory.py      # Cognee-backed cross-session memory (load-bearing)
│   │   │   ├── memory_service.py      # Disk-only report clusters + idea trajectory (NOT Cognee)
│   │   │   ├── journal_service.py     # In-memory per-project interaction journal
│   │   │   ├── citation_graph.py      # Uploaded-paper citation graph storage and refresh
│   │   │   ├── recommendation_service.py # Paper recommendations from project/citation/memory context
│   │   │   ├── scholar_service.py     # OpenAlex paper lookup
│   │   │   ├── youtube_service.py     # YouTube search + transcript fetch
│   │   │   ├── transcription_service.py # Local whisper.cpp speech-to-text
│   │   │   ├── voice_activity_service.py # Optional backend VAD preprocessing
│   │   │   ├── voice_benchmark_logger.py # JSONL voice benchmark log paths/helpers
│   │   │   ├── transcript_diagnostics.py # Repetition-loop diagnostics for STT output
│   │   │   ├── layout_service.py      # PyMuPDF page segmentation (figures/tables)
│   │   │   ├── output_cache.py        # Deterministic cache for LLM outputs
│   │   │   ├── annotation_service.py  # Margin-note CRUD + persistence
│   │   │   ├── graph_state.py         # Graph state manager (ongoing/completed node state)
│   │   │   ├── visualization_service.py # Grounded visual generation boundary
│   │   │   ├── agent_control.py       # Editable project/learner/skill settings
│   │   │   └── summary_writer.py      # Commit summary Markdown export
│   │   ├── routers/           # FastAPI REST endpoints
│   │   │   ├── projects.py         # Project CRUD, add/remove files, project detail
│   │   │   ├── library.py          # Project history/resume and legacy library endpoints
│   │   │   ├── session.py          # Session create / ingest-status / trajectory / clear
│   │   │   ├── regions.py          # Figure/table segmentation
│   │   │   ├── annotations.py      # CRUD for margin notes
│   │   │   ├── sandbox.py          # Visual self-repair endpoint
│   │   │   ├── review.py           # Cognee-backed review query
│   │   │   ├── citation_graph.py   # Citation Graph API
│   │   │   ├── chat.py             # Paper recommendation endpoint
│   │   │   ├── draft.py            # Draft verification API
│   │   │   ├── control_room.py     # Memory/artifact/status inspection
│   │   │   ├── agent_control.py    # Editable ResearchMate settings API
│   │   │   └── health.py           # Readiness, memory graph, provenance, export
│   │   └── websockets/
│   │       └── handlers.py         # Central event dispatch (BUILD_GRAPH, CHAT_TURN, etc.)
│   └── tests/                 # pytest suite
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── graph/              # KnowledgeGraph, ConceptNode, CitationGraphView
│       │   ├── panel/              # ScientificFigurePanel, InfiniteWiki, VisualSandbox, future/grayed panels
│       │   ├── reader/              # PDFReader, HighlightLayer, RegionLayer, MarginGutter
│       │   ├── study-tools/         # ChatTool, inline quiz/flashcards, PairBuddyTool, VoiceTool shell
│       │   ├── overlay/             # FloatingToolbar (cursor mode switcher)
│       │   └── init/                # ProjectStartWindow, ResearchMate Settings, ResumeCard
│       ├── hooks/                  # useWebSocket
│       ├── lib/                    # fileSystem (Electron IPC + browser fallback), clearSession
│       ├── pages/                  # TreePage (graph, Citation Graph, Commit), ManualPage (reader workspace)
│       ├── store/                  # Zustand: graphStore, sessionStore, contextStore, interactionStore
│       └── types/                  # Shared TypeScript interfaces
└── package.json               # Root orchestration (concurrently, electron-forge)
```

</details>

---

## Running Tests

```bash
# Full backend suite
cd backend
uv run pytest tests/ -v

# Single test file
uv run pytest tests/test_tutor_lesson.py -v

# Frontend tests
cd frontend
npx vitest run
```

---

## 🔑 Environment Variables

| Variable | Required | Description |
|---|---|---|
| `CEREBRAS_API_KEY` | ✅ | Cerebras Cloud API key for Gemma 4 inference |
| `TAVILY_API_KEY` | ❌ | Enables "Net Support" knowledge mode (web search fallback) |
| `YOUTUBE_API_KEY` | ❌ | Enables Deep Dive video search |
| `ALLOWED_ORIGINS` | ❌ | CORS origins (defaults to `http://localhost:5173`) |
| `STT_MODEL_PATH` | ❌ | Explicit whisper.cpp model file path. Defaults to pywhispercpp's local `ggml-base.en-q5_1.bin` path |
| `STT_VAD_ENGINE` | ❌ | Live backend VAD engine for dictation: `none` (default), `ten`, or `silero` |
| `VOICE_LOG_TRANSCRIPTS` | ❌ | When `false`, benchmark rows keep transcript length but omit full transcript text |
| `VITE_BROWSER_VAD_ENABLED` | ❌ | Frontend browser VAD UX toggle. Defaults to enabled; it never trims uploaded audio |

---

## Research Companion Mode

## Roadmap

ResearchMate is moving toward a full long-horizon research companion: Draft Review, Personal Graph, Viva, richer paper recommendation, and full Voice Buddy are planned or partially scaffolded.

The current v1 focuses on the working core: project-based paper reading, grounded Wiki and Chat, Pair Buddy, Citation Graph, Commit, Cognee-backed memory, and sandboxed visuals.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| Desktop shell | Electron, Electron Forge |
| Frontend | React 19, TypeScript, Vite, Zustand |
| UI and reading surfaces | React PDF, React Flow (`@xyflow/react`), lucide-react, KaTeX, Plotly, Three.js, Mermaid |
| Backend API | Python 3.11, FastAPI, Uvicorn, Pydantic, WebSockets |
| Agent and LLM layer | Cerebras Cloud SDK, Gemma 4, structured Pydantic outputs, streaming completions |
| Retrieval and document ingestion | ChromaDB, LangChain text splitters, PyPDF, python-docx, PyMuPDF, pymupdf4llm |
| Long-term memory | Cognee 1.2.2, LanceDB, fastembed local embeddings |
| Web and media integrations | Tavily, OpenAlex-style scholar lookup, YouTube Data API, youtube-transcript-api |
| Speech and multimodal support | pywhispercpp / whisper.cpp, TEN VAD, Silero VAD, Gemma 4 vision path |
| Testing and quality | pytest, pytest-asyncio, respx, Vitest, Testing Library, oxlint |
| Local-first storage | `~/.studybuddy/` project registry, uploads, annotations, graphs, summaries, Cognee memory, and activity logs |

## License

Apache 2.0
