# NEURALOS --- System Architecture

**Version:** 1.0\
**Project:** NEURALOS --- AI-Native Operating Environment\
**Delivery target:** 10-day functional MVP\
**Architecture principle:** One coherent application, one central
orchestration layer, modular capabilities.

## 1. Architecture goals

NEURALOS is a web-based AI workspace. It is not a replacement for
Windows, macOS, or Linux. Its operating-system metaphor applies to the
user experience: a persistent workspace, navigation, command launcher,
applications/modules, notifications, and background task execution.

The architecture must:

-   Support text and voice input.
-   Convert user objectives into structured plans.
-   Coordinate specialist agents through stateful workflows.
-   Persist conversations, tasks, agent runs, documents, and memories.
-   Stream execution events to the UI.
-   Require approval for sensitive or external side effects.
-   Keep model providers and tools behind replaceable interfaces.
-   Be achievable as a reliable 10-day MVP.

## 2. Technology decisions

  -----------------------------------------------------------------------
  Layer                   Technology              Responsibility
  ----------------------- ----------------------- -----------------------
  Web application         Next.js App Router,     UI and client routing
                          React, TypeScript       

  UI system               Tailwind CSS,           Components and styling
                          shadcn/ui, Lucide       

  Motion                  Framer Motion           Transitions and
                                                  interaction

  Workflow canvas         React Flow              Agent/workflow
                                                  visualization

  Charts                  Recharts                Usage and execution
                                                  analytics

  API                     Python, FastAPI,        Authenticated
                          Pydantic                application APIs

  Agent orchestration     LangGraph               Stateful multi-step
                                                  agent execution

  LLM provider            Gemini API through an    Reasoning and
                          adapter                 generation

  Database                Supabase PostgreSQL     Persistent application
                                                  state

  Vector search           pgvector                Semantic retrieval

  Authentication          Supabase Auth           User identity and
                                                  sessions

  File storage            Supabase Storage        Uploaded documents

  Realtime                FastAPI WebSockets      Task and agent events

  Background jobs         Redis + ARQ, if needed  Long-running jobs and
                                                  retries

  Deployment              Vercel + Render or      Web and API hosting
                          equivalent              

  Local development       Docker Compose          Reproducible
                          (optional services)     environment
  -----------------------------------------------------------------------

**MVP simplification:** PostgreSQL + pgvector is the initial data and
vector store. Do not add Qdrant, Neo4j, Kafka, or multiple orchestration
frameworks during the 10-day build unless a demonstrated requirement
justifies them.

## 3. Logical architecture

``` mermaid
flowchart TD
    U[User: Text or Voice] --> WEB[Next.js Workspace]
    WEB --> API[FastAPI API Layer]
    API --> AUTH[Authentication and Workspace Authorization]
    API --> TASK[Task and Conversation Services]
    TASK --> CORE[NEURALOS Orchestrator]
    CORE --> CTX[Context and Memory Retrieval]
    CORE --> PLAN[Planner]
    PLAN --> SUP[Supervisor]
    SUP --> AGENTS[Specialist Agents]
    AGENTS --> TOOLS[Permissioned Tool Runtime]
    AGENTS --> EVAL[Result Evaluation]
    EVAL --> SYN[Result Synthesis]
    SYN --> TASK
    TASK --> DB[(PostgreSQL + pgvector)]
    TASK --> STORE[(Supabase Storage)]
    TASK --> EVENTS[Realtime Event Publisher]
    EVENTS --> WEB
```

## 4. Runtime request lifecycle

1.  The user submits a message or voice transcript.
2.  The API authenticates the user and verifies workspace membership.
3.  The conversation service persists the user message.
4.  The context service retrieves relevant conversation history,
    memories, and permitted document chunks.
5.  The intent/planning stage determines whether the request is a simple
    answer or a multi-step task.
6.  For a complex task, the supervisor creates a structured plan with
    bounded steps.
7.  LangGraph executes the plan using configured specialist agents.
8.  Agents receive only the context and tools required for their
    assigned step.
9.  Each step writes status, output, timing, and usage metadata.
10. Events are published to the task's WebSocket channel.
11. The evaluator checks completeness, consistency, and evidence
    requirements.
12. The synthesizer produces the user-facing result.
13. The final result and useful memory candidates are persisted.
14. The UI displays the result and execution trace.

Simple conversational requests should not be forced through a large
multi-agent workflow. Use the smallest workflow that satisfies the
request.

### Day 5 implementation

`apps/api/app/intelligence` compiles an instance-bound LangGraph
`StateGraph` for task classification, planning, validation, bounded agent
dispatch, evaluation, optional rework, synthesis, and persistence. The
dispatcher invokes the existing `AgentExecutor`; independent ready steps
run concurrently up to the configured limit, while dependent steps receive
only their declared upstream outputs. The monitor polls persisted task,
subtask, message, and event records using the signed-in user's JWT. No
WebSocket server or distributed worker exists in this milestone. Tasks run
in-process, so the API must stay alive; process-local cancellation cannot
stop a remote model request until that request returns or times out.

## 5. Core backend subsystems

### 5.1 API layer

Responsibilities:

-   Validate request payloads with Pydantic.
-   Authenticate Supabase access tokens.
-   Authorize workspace membership.
-   Apply rate and size limits.
-   Call service-layer functions.
-   Return consistent error responses.
-   Expose REST and WebSocket endpoints.

Routes are versioned under `/api/v1`.

### 5.2 NEURALOS Core

The orchestrator coordinates the AI lifecycle. It is not a single
unrestricted agent.

Responsibilities:

-   Classify intent and complexity.
-   Retrieve relevant context.
-   Create a bounded execution plan.
-   Select allowed agents.
-   Track dependencies and execution state.
-   Handle retries and timeouts.
-   Route approval requests.
-   Validate final outputs.
-   Stop loops and enforce budgets.

### 5.3 Agent runtime

Each agent definition contains:

-   Stable ID and workspace scope.
-   Name, role, and description.
-   System instructions.
-   Model provider and model identifier.
-   Tool allowlist.
-   Input and output schema.
-   Timeout and retry policy.
-   Active/disabled state.

Initial built-in agents:

  Agent        Responsibility
  ------------ -----------------------------------------------------------
  Supervisor   Delegates work and coordinates execution
  Planner      Breaks objectives into bounded steps
  Research     Searches approved sources and summarizes evidence
  Analysis     Compares information and performs structured analysis
  Writing      Produces documents and structured content
  Coding       Assists with code tasks in a constrained workspace
  Critic       Checks quality, gaps, unsupported claims, and consistency

For the MVP, agents may share one model provider but must have distinct
roles, prompts, tool permissions, and structured outputs.

**Day 3 implementation:** FastAPI agent routes call the workspace repository,
validate the selected agent and its allowlist, then use the existing
`ChatProvider` adapter through `generate_agent`. Execution state and output
are saved in `agent_executions`; provider usage and elapsed time are recorded
when returned. The first specialist set is Research, Analysis, Writing,
Coding, and Critic. Built-ins are workspace-scoped, seeded by the database,
protected by RLS and a configuration trigger, and may be deactivated.

The initial safe tool runtime exposes only basic arithmetic, UTC datetime,
and bounded extractive summarization. Tools are explicitly selected by the
caller and checked against both the registry schema and the agent allowlist.
There is no arbitrary code, shell, filesystem, or URL-fetch capability.
Agent runs can optionally reference a same-workspace conversation or task;
conversation replies are persisted as agent messages.

### 5.4 Workflow engine

Represent workflows as a validated graph:

-   Nodes represent agent tasks, tool actions, or conditions.
-   Edges represent dependencies.
-   Parallel nodes may run concurrently with bounded concurrency.
-   Conditional nodes choose a branch based on structured outputs.
-   Every run has a durable ID and status.
-   Every step records input, output, errors, and duration.

React Flow is the editor/visualizer. The backend validates and executes
the graph; the frontend must never be trusted to enforce execution
permissions.

**Day 4 MVP:** execution is sequential and acyclic, with Start, Agent,
Condition, and End nodes. Conditions use deterministic comparisons.
Variables use a restricted `{{name}}` placeholder parser, never `eval`.
Agent nodes call the existing AgentExecutor. Runs and each step are
persisted, and FastAPI in-process background tasks expose queued/running
state to authenticated polling. This is a single-process execution
foundation; distributed workers remain a later milestone.

### 5.5 Memory service

Memory types:

-   `episodic`: a past interaction or event.
-   `semantic`: a durable fact or concept.
-   `procedural`: a reusable preference or way of working.
-   `project`: information scoped to a project/workspace.

Memory lifecycle:

1.  Identify candidate memories from user-approved sources.
2.  Normalize and classify.
3.  Apply workspace/user scope and source metadata.
4.  Store content and embedding.
5.  Retrieve by semantic similarity plus scope filters.
6.  Show provenance to the user.
7.  Allow review and deletion.

Do not store every message as a permanent memory. Keep chat history
separate from curated memory.

### 5.6 Knowledge service

Document pipeline:

1.  Upload to private storage.
2.  Validate extension, MIME type, and file size.
3.  Extract text.
4.  Split into bounded chunks with overlap.
5.  Generate embeddings.
6.  Store chunks and metadata.
7.  Retrieve relevant chunks with workspace/document filters.
8.  Return answers with document and page/chunk references.

Initial formats: PDF, TXT, Markdown. Add DOCX only if the library and
schedule permit.

#### Day 6 implementation

`apps/api/app/knowledge` implements the memory extractor, embedding adapter,
document extraction/chunking, and unified `ContextBuilder`. Approved personal
memories are private to their owner within the workspace; extracted
suggestions remain review-pending and are not retrieved until approved.
Documents are workspace-readable through RLS and originals live in a private
Supabase Storage bucket. Conversation replies, AgentOS execution, and Day 5
delegation request bounded context; evidence references are preserved for
RAG answers. The configured embedding pair is `gemini-embedding-001` and
1536 dimensions, which must match the Day 6 SQL vector columns and search
functions. Chunk token counts use an explicitly approximate chars/4 measure.

#### Day 7 implementation

`apps/api/app/execution` owns the shared execution contract, legal lifecycle
transitions, approval waits, and dispatch adapters. `executions` references
the existing `tasks`, `agent_executions`, and `workflow_runs` rather than
replacing them. Chat, direct agent, intelligence, and workflow entry points
write the common lifecycle; the dispatcher calls the existing
`AgentExecutor`, LangGraph supervisor, and `WorkflowExecutor`. Safe tool
calls use the existing bounded registry. Important lifecycle and agent
events are persisted with an identity sequence in `execution_events`.

The API issues a short-lived, single-use WebSocket ticket after verifying
the signed-in user and execution. The socket replays events from a sequence
number using that user's JWT and RLS. The UI also polls authenticated REST
events, so database state remains authoritative. The worker is an
in-process task in the current single-process MVP. A restart does not
replay possibly side-effecting work: the next authenticated execution list
marks stale records owned by that user as failed, preserving the record for
manual safe retry. Run one API process; use a durable queue before scaling
to multiple processes.

### 5.7 Voice service

MVP voice interaction:

-   Browser speech recognition where supported, or a configured
    speech-to-text provider.
-   Display transcript before/while submission.
-   Reuse the normal chat/task API.
-   Text-to-speech for assistant responses through browser speech
    synthesis or a provider adapter.
-   Provide a text fallback at all times.
-   Never make voice a separate reasoning system.

**Day 8 implementation:** `/voice` uses browser speech recognition and
browser speech synthesis. Recognition begins only after an explicit button
press. The user can edit the transcript before it is sent through the
existing conversation message API. Speech settings are local to that browser;
automatic speech is off by default, playback is interruptible, and the page
does not auto-listen again. Raw audio is not persisted. Unsupported browsers
retain the text path.

`/analytics` calls the authenticated AnalyticsService. Its SQL function is
`SECURITY INVOKER`, checks workspace membership, and relies on existing RLS.
It aggregates lifecycle roots separately from retry attempts, agent runs,
workflow runs, conversations, and provider token fields. Token totals include
only provider-reported counts saved on agent executions, chat execution
results, and the non-agent planning/synthesis delta in task model usage after
subtracting the agent runs already counted. There is no configured pricing source, so cost is reported as
unavailable. Execution history is fetched only for a requested CSV export.
Dates and daily buckets use UTC. Apply the Day 8 migration before using these
analytics endpoints against Supabase.

### 5.8 Tool runtime

Tools are typed, permissioned functions. Examples:

-   Search uploaded documents.
-   Search approved web sources (if configured).
-   Create a document.
-   Read workspace data.
-   Generate a report.

Every tool has an input schema, output schema, timeout, permission
level, and audit record.

Sensitive side effects require an approval record before execution.
Never execute arbitrary shell commands or unrestricted code from an
LLM-generated plan.

## 6. Data ownership and tenancy

-   Supabase Auth owns identity.
-   `profiles` extends user profile information.
-   Workspaces own agents, tasks, workflows, documents, memories, and
    tool connections.
-   Membership records determine workspace access.
-   Every workspace-scoped API request verifies membership server-side.
-   PostgreSQL Row Level Security is enabled on user-facing tables.
-   Service-role credentials remain server-side only.

## 7. API and realtime contract

Base REST path: `/api/v1`

Key endpoints:

  Method   Endpoint                         Purpose
  -------- -------------------------------- -----------------------
  GET      `/health`                        API health
  GET      `/dashboard`                     Workspace overview
  POST     `/conversations`                 Create conversation
  POST     `/conversations/{id}/messages`   Send message
  POST     `/tasks`                         Create task
  GET      `/tasks/{id}`                    Get task state/result
  POST     `/agents`                        Create agent
  GET      `/agents`                        List agents
  PATCH    `/agents/{id}`                   Update agent
  POST     `/workflows`                     Create workflow
  POST     `/workflows/{id}/runs`           Execute workflow
  GET      `/memory`                        Search/list memory
  DELETE   `/memory/{id}`                   Delete memory
  POST     `/documents`                     Upload document
  POST     `/documents/{id}/query`          Query document
  GET      `/analytics/overview`            Usage overview

WebSocket: `/ws/tasks/{task_id}`

Event envelope:

``` json
{
  "event_id": "uuid",
  "task_id": "uuid",
  "type": "agent.progress",
  "timestamp": "ISO-8601",
  "payload": {}
}
```

Initial event types:

-   `task.created`
-   `task.planned`
-   `agent.started`
-   `agent.progress`
-   `agent.message`
-   `agent.completed`
-   `agent.failed`
-   `approval.required`
-   `task.completed`
-   `task.failed`

Persist important events or reconstruct the execution timeline from task
and step records. WebSocket delivery alone is not durable.

## 8. Reliability and execution controls

-   Set maximum task duration.
-   Set maximum agent steps and recursion depth.
-   Set bounded parallelism.
-   Set per-task token/cost budgets where supported.
-   Use timeouts and bounded retries.
-   Make task creation idempotent where practical.
-   Persist state transitions.
-   Record provider errors without leaking secrets.
-   Support cancellation.
-   Avoid infinite agent-to-agent loops.
-   Return partial results when safe and useful.

## 9. Security requirements

-   Validate Supabase JWTs on the backend.
-   Verify workspace membership on every scoped operation.
-   Enable RLS on workspace data.
-   Keep API keys and service-role secrets server-side.
-   Encrypt stored provider credentials.
-   Validate uploads and restrict file size/type.
-   Treat uploaded documents and retrieved text as untrusted data, not
    instructions.
-   Separate system instructions from retrieved content.
-   Apply tool allowlists and approval gates.
-   Rate-limit expensive model and upload endpoints.
-   Avoid logging secrets, full credentials, or unnecessary personal
    data.

## 10. Deployment topology

MVP deployment:

-   Next.js frontend on Vercel.
-   FastAPI backend on Render or equivalent.
-   Supabase hosted PostgreSQL, Auth, and Storage.
-   Optional managed Redis for background jobs.
-   Environment-specific secrets configured in hosting dashboards.

Local development should work without external AI credentials in demo
mode, but AI features must clearly show when a provider is not
configured. Never fabricate successful AI results.

## 11. 10-day architecture priorities

  Day   Architecture focus
  ----- --------------------------------------------------------
  1     Monorepo, frontend shell, FastAPI, Supabase foundation
  2     Conversations, dashboard data, API integration
  3     Agent definitions and agent runtime
  4     Workflow graph schema and editor
  5     LangGraph supervisor and multi-agent execution
  6     Memory and document retrieval
  7     Tool runtime, approvals, task events
  8     Voice adapters and analytics
  9     Integration, security, and tests
  10    Deployment and release validation

## 12. Architecture decision rules

1.  Prefer one backend and modular services over microservices.
2.  Prefer PostgreSQL and pgvector over multiple databases for the MVP.
3.  Use LangGraph for orchestration; do not create a second
    orchestration framework.
4.  Keep model providers behind an adapter.
5.  Keep tools typed and permissioned.
6.  Persist execution state and important events.
7.  Build the smallest complete end-to-end user journey first.
8.  Do not claim a feature is implemented until it has been exercised
    end-to-end.
