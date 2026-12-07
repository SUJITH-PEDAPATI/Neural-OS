# NEURALOS --- 10-Day Implementation Plan

**Objective:** Deliver a coherent, deployed full-stack AI workspace with
a functional MVP of all eight modules in 10 days.

## 1. Delivery philosophy

Codex performs implementation, refactoring, testing, and debugging. The
product owner directs priorities, supplies credentials when required,
reviews changes, and validates behavior.

The project must be developed as one integrated product. Each module
should connect to shared authentication, workspace data, task execution,
and event infrastructure.

**Priority order:** 1. Working end-to-end user journey. 2. Correct
persistence and authorization. 3. Real AI execution. 4. Real-time
observability. 5. Visual polish. 6. Advanced enhancements.

Do not sacrifice a working integrated product to build isolated
demonstrations.

## 2. Definition of done

At release, a user can:

-   Register and log in.
-   Enter a persistent workspace.
-   Submit a task using text or voice.
-   See a plan and specialist-agent execution.
-   Inspect agent status and outputs.
-   Create and run a basic visual workflow.
-   Upload a supported document and query it.
-   Store and retrieve scoped memories.
-   Approve or reject a gated action.
-   View real task and usage analytics.
-   Access the application from its deployment URL.

## 3. Day-by-day plan

## Day 1 --- Foundation and OS shell

**Goal:** Establish a runnable monorepo and the visual application
shell.

Tasks: - Inspect local runtime versions and repository state. - Create
monorepo structure. - Initialize Next.js App Router with TypeScript. -
Initialize FastAPI with versioned routes. - Add Tailwind and shadcn/ui
foundation. - Establish dark design tokens. - Build application shell
and sidebar. - Add navigation routes for all eight modules. - Build
dashboard layout with clearly labelled demo states. - Configure Supabase
environment integration. - Create initial SQL migration files. - Add
health endpoint. - Add `.env.example`, `.gitignore`, `README.md`, and
`AGENTS.md`. - Run frontend and backend checks.

Acceptance criteria: - Frontend starts locally. - Backend starts
locally. - Health endpoint returns healthy. - Navigation works. -
Responsive shell renders. - Missing Supabase credentials produce a clear
setup state. - No secrets are committed.

## Day 2 --- Dashboard and conversational command center

**Goal:** Make the central workspace usable.

Tasks: - Implement conversation list and conversation view. - Persist
conversations and messages. - Build central command input. - Connect
frontend to FastAPI. - Add task creation API and task status display. -
Add loading, empty, and error states. - Add command launcher
interaction. - Show recent tasks from persisted data.

Acceptance criteria: - User can create a conversation. - User can send
and retrieve messages. - Messages persist after refresh. - Task records
can be created and inspected. - UI clearly distinguishes live data from
demo data.

## Day 3 --- AgentOS

**Goal:** Create and manage specialist agents.

Tasks: - Implement agent CRUD and execution history APIs. - Seed
workspace-scoped built-in agent definitions. - Build agent cards and detail
view. - Add role, prompt, model, generation, and safe tool configuration.
- Validate agent and execution contracts. - Add a basic single-agent
execution path through the provider adapter. - Persist run status, output,
and usage metadata. - Integrate runs with conversations and tasks.

Acceptance criteria: - User can create, edit, activate, and deactivate
custom agents. - Built-ins are protected and distinct. - Agent configuration
persists. - A configured agent can execute a bounded task. - Agent output,
history, and usage metadata are stored. - Workspace isolation and tool
allowlists are enforced.

## Day 4 --- Workflow Studio

**Goal:** Build visual workflow creation.

Tasks: - Integrate React Flow. - Define workflow node and edge
schemas. - Support agent, tool, and condition node types. - Add node
configuration panels. - Validate graph structure on the backend. - Save
and load workflow definitions. - Add a basic sequential workflow runner.

Acceptance criteria: - User can create and save a graph. - Workflow
reloads with its nodes and edges. - Invalid graphs show useful errors. -
A simple valid workflow can execute.

**Implemented in this repository:** workspace-scoped workflow CRUD,
duplication and run history; React Flow editor with Start, Agent,
Condition, and End nodes; backend graph and variable validation;
sequential execution through the existing AgentExecutor; deterministic
condition branches; bounded agent retries/timeouts; persisted run steps;
polling and failed-run retry. The schema is added in
`supabase/migrations/202612030001_day4_workflow_studio.sql`. Runs execute
as in-process FastAPI background tasks, so a production deployment must
keep the API process alive for the duration of a run; distributed worker
infrastructure remains out of scope.

## Day 5 --- Multi-agent intelligence engine

**Goal:** Deliver the core NEURALOS differentiator.

Implemented in `apps/api/app/intelligence`: LangGraph typed state, intent
classification, validated plans, supervisor routing, bounded dependency-aware
parallel dispatch through the existing AgentExecutor, structured durable
messages/events, critic evaluation with targeted bounded rework, synthesis,
token/time/concurrency limits, authenticated task APIs, cancellation, and a
polling task monitor. `supabase/migrations/202612040001_day5_intelligence_engine.sql`
adds RLS-protected subtasks, messages, and events. Runs remain in-process and
the monitor polls; durable distributed workers and WebSockets are deferred.

Acceptance criteria: - [x] A structured complex plan is validated. - [x]
Ready subtasks run in bounded parallel batches and dependencies wait for
success. - [x] Outputs, events, and messages persist. - [x] Bounded critic
rework and final synthesis are implemented. - [x] Runtime, token, retry,
agent, and concurrency limits are configurable. - [x] Task API and refresh-safe
polling UI support cancellation. - [ ] Live Supabase migration and provider
execution still require working credentials and deployment validation.

## Day 6 --- Memory Core and Knowledge Workspace

**Goal:** Add persistent contextual memory and document RAG.

Implemented in `apps/api/app/knowledge`: four memory categories; user-owned
memory CRUD, semantic search, provenance, pending-review background
extraction, duplicate suppression, approval, and deletion; private PDF/TXT/
Markdown upload and extraction; heading/page-aware bounded chunking; batch
embeddings; workspace-scoped pgvector retrieval; unified bounded context for
chat, individual agents, and Day 5 delegated agents; RAG queries with linked
source citations; and Memory Core and Knowledge Workspace interfaces.

Migration `supabase/migrations/202612050001_day6_memory_knowledge.sql` adds
memory/document/chunk schema, HNSW indexes, retrieval functions, RLS, and a
private storage bucket. Vectors are `gemini-embedding-001` at 1536
dimensions; changing that requires a re-embedding migration. Token counts use
a documented four-characters-per-token approximation. File processing and
memory extraction use in-process background tasks.

Acceptance: [x] Memory CRUD/categories/provenance/review. [x] PDF, TXT, and
Markdown upload, text extraction, chunking, and embeddings. [x] pgvector
search and RAG citations. [x] Context integration with conversations and
agents. [x] Workspace and user filtering in API/RLS. [ ] Live Supabase
migration, storage policy, and provider execution still require corrected
credentials and deployment verification.

## Day 7 --- Execution Engine and approvals

**Goal:** Centralize lifecycle and observability while reusing existing
chat, AgentExecutor, LangGraph, and WorkflowExecutor services.

Implemented: persisted `executions`, ordered `execution_events`, and
`execution_approvals`; a SQL-guarded state transition service; a typed
dispatcher for chat, agent, intelligence, workflow, and safe tool calls;
timeouts, concurrency bounds, idempotent creation, explicit safe retries,
and cooperative cancellation; approval wait/decision handling for any
registered write or external-side-effect tool; signed-in WebSocket tickets
with RLS-backed replay; and the Execution Control Center. Existing chat,
single-agent, multi-agent, and workflow entry points write shared execution
records while preserving their original task and run records.

The background runner remains single-process. Execution/event records are
durable; on a later authenticated list, stale in-flight records owned by
that user are marked failed after a restart and may only be explicitly
retried if classified safe. No provider call is claimed cancelled before
it returns. The current tool registry exposes read-only arithmetic, UTC
time, and extractive summarization, so no external-side-effect tool is
enabled by default. WebSocket delivery is live; database events and
authenticated polling are the replay/fallback source.

Migration `202612060001_day7_execution_engine.sql` must be applied after
Days 1–6. Do not apply it to production without the usual policy review.

Acceptance: [x] Common lifecycle and guarded state transitions. [x]
Existing executor adapters. [x] Persisted ordered events and workspace
RLS. [x] Authenticated cancellation, retry limits, timeouts, and idempotency.
[x] Approval storage, pause, decision, expiry, and resume. [x] Authenticated
WebSocket replay and polling fallback. [x] Execution Control Center and
approval inbox. [ ] Multi-process durable worker and live Supabase/provider
deployment validation remain outside this MVP.

## Day 8 --- Voice and Analytics

**Goal:** Complete text/voice interaction and observability.

Voice tasks: - Add microphone interaction. - Implement browser speech
recognition where supported or configured STT provider. - Show
transcript and allow correction. - Submit transcript through the normal
chat/task pipeline. - Add text-to-speech adapter. - Add mute/stop
controls and text fallback.

Analytics tasks: - Record model and token usage. - Record execution
duration and status. - Build overview metrics. - Add agent and workflow
usage breakdowns. - Clearly label estimated costs and missing provider
usage data.

Acceptance criteria: - Voice can submit a user request in a supported
browser. - Spoken responses work where speech synthesis is
available/configured. - Text interaction remains fully usable. -
Analytics are derived from actual usage/execution records.

Day 8 implementation is in place: browser speech input/output on `/voice`,
reused conversation persistence, local voice preferences, SQL-backed
workspace analytics, date/type/agent/model filters, and CSV exports. Analytics
uses existing execution, agent, workflow and conversation records; no usage
rows are invented. Day 8 migration `202612080001_day8_analytics.sql` must be
applied to the Supabase project before its RPC-backed analytics endpoints will
work. Browser speech API support varies; text input remains available.

## Day 9 --- Integration and QA

**Goal:** Stabilize complete user journeys.

Tasks: - Test registration/login and workspace isolation. - Test
conversation persistence. - Test multi-agent task execution. - Test
workflow creation and execution. - Test document upload and retrieval. -
Test memory retrieval and deletion. - Test WebSocket reconnect
behavior. - Test approval flow. - Test voice fallback. - Fix critical UI
and backend defects. - Add error boundaries and useful logs. - Review
dependency and secret handling.

Acceptance criteria: - Main user journeys pass end-to-end. - No critical
authorization or data-isolation issue remains. - Errors are visible and
recoverable. - No feature falsely reports success.

## Day 10 --- Deployment and release

**Goal:** Publish a stable demo.

Tasks: - Prepare production environment variables. - Apply database
migrations. - Configure storage policies. - Deploy FastAPI. - Deploy
Next.js. - Configure CORS and WebSocket support. - Verify authentication
redirects and callbacks. - Run production smoke tests. - Create demo
workspace and sample workflow. - Complete README and architecture
documentation. - Capture screenshots and record a demo walkthrough.

Acceptance criteria: - Public or intended demo URL works. -
Authentication works in production. - API and database are connected. -
One complete multi-agent task can be demonstrated. - Document retrieval
and workflow execution can be demonstrated. - Known limitations are
documented.

## 4. Daily Codex operating procedure

At the beginning of each day:

1.  Read `AGENTS.md`.
2.  Read `docs/IMPLEMENTATION_PLAN.md`.
3.  Inspect current code and git status.
4.  Identify incomplete acceptance criteria.
5.  Produce a short implementation plan.
6.  Implement only the current day's scope.
7.  Run tests and application checks.
8.  Fix regressions.
9.  Update documentation and changelog.
10. Report completed work and blockers.

At the end of each day, require Codex to report: - Files changed. -
Features implemented. - Commands executed. - Tests passed/failed. -
Known issues. - Environment variables required. - Manual verification
steps. - Recommended next milestone.

## 5. Scope control

If time is slipping, preserve this order:

**Must have** - Authentication/workspace boundary. - Central command
interface. - Real multi-agent task execution. - Persistent task and
message state. - Document upload and retrieval. - Basic memory. - Live
execution status. - Basic workflow. - Basic voice interaction. - Basic
analytics.

**Can be simplified** - Advanced workflow branching. - Custom agent
marketplace. - Sophisticated memory consolidation. - Advanced voice
streaming. - Complex cost analytics. - Multiple model providers. -
Elaborate agent personalities.

**Out of scope** - Custom OS kernel. - Unrestricted computer control. -
Foundation-model training. - Unlimited autonomous loops. - Enterprise
multi-region infrastructure. - Guaranteed autonomous self-improvement.

## 6. Release test scenario

Use one repeatable demo task:

"Read the uploaded project brief, identify its main objectives and
risks, produce a concise analysis, and create a presentation outline."

Demonstrate: 1. Document upload. 2. Document retrieval. 3. Task
planning. 4. Research/analysis/writing agents. 5. Agent execution
timeline. 6. Critic review. 7. Final synthesis. 8. Persisted
conversation and task. 9. Analytics update.

This scenario exercises the central architecture without requiring risky
external actions.
