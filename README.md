# NEURALOS

> One intelligence. Multiple agents. Infinite possibilities.

NEURALOS is an AI workspace for bringing conversations, specialized agents, visual workflows, documents, memory, and task execution into one web application. Users can work from a shared command center, inspect how tasks progress, and keep their work organized in a workspace-backed environment.

The repository is a pnpm monorepo containing a Next.js and TypeScript web app, a Python FastAPI service, shared TypeScript packages, and Supabase SQL migrations. Gemini provides the current model integration; Supabase provides authentication, PostgreSQL persistence, file storage, and vector search when configured.

> **Project status:** This is an MVP codebase. Local build and automated test results do not establish that a Supabase project, provider credentials, migrations, or a production deployment are working. The application does not fabricate workspace records to make dashboard metrics or conversations look live.

## Screenshots

Screenshots below are checked into [`docs/ui-screenshots`](docs/ui-screenshots). They illustrate the interface; they are not evidence of a connected production environment.

| Dashboard | AgentOS |
| --- | --- |
| [![NEURALOS dashboard, dark theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/dashboard-dark.png)](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/dashboard-dark.png) | [![NEURALOS agents page, dark theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/agents-dark.png)](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/agents-dark.png) |

| Workflow Studio | Analytics |
| --- | --- |
| [![NEURALOS workflow editor, light theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/workflow-editor-light.png)](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/workflow-editor-light.png) | [![NEURALOS analytics page, dark theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/analytics-dark.png)](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/analytics-dark.png) |

| Voice workspace | Settings |
| --- | --- |
| [![NEURALOS voice page, dark theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/voice-dark.png)](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/voice-dark.png) | [![NEURALOS settings page, dark theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/settings-dark.png)](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/settings-dark.png) |

### More screenshots

- [Dashboard, light theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/dashboard-light.png)
- [Dashboard, mobile layout](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/dashboard-mobile.png)
- [Agents, light theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/agents-light.png)
- [Analytics, light theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/analytics-light.png)
- [Voice, light theme](https://raw.githubusercontent.com/SUJITH-PEDAPATI/Neural-OS/master/docs/ui-screenshots/voice-light.png)

## What’s included

- **Workspace shell and dashboard** — responsive navigation, command entry, workspace overview, and views backed by authorized workspace records when the service is configured.
- **Conversations** — persistent conversation and message APIs, Markdown rendering, and assistant responses through the configured Gemini provider.
- **AgentOS** — workspace-scoped agent management, bounded tool configuration, execution history, and single-agent runs.
- **Intelligence engine** — task planning, dependency-aware agent dispatch, bounded evaluation and rework, synthesis, persisted task events, and cancellation controls.
- **Workflow Studio** — visual workflow editing with agent and condition steps, validation, execution history, polling, and retry for eligible failed runs.
- **Memory Core** — scoped memory management, review and deletion controls, provenance, and semantic retrieval.
- **Knowledge Workspace** — private PDF, TXT, and Markdown document ingestion, chunking, embeddings, retrieval, and source-linked answers.
- **Execution Control Center** — shared execution lifecycle, ordered event history, approval records, cancellation and retry controls, and event monitoring.
- **Voice** — browser speech input and output where supported, with text interaction available as a fallback.
- **Analytics** — workspace metrics derived from execution and product records; unavailable provider usage is not invented.

Availability of persisted data and provider-powered features depends on valid environment configuration, database migrations, and applicable browser support. See [Known Limitations](docs/KNOWN_LIMITATIONS.md) and the [Day 10 audit](docs/DAY10_FINAL_AUDIT.md) for what has and has not been verified.


### Module details

| Module | What you can do | Data and behavior |
| --- | --- | --- |
| **Dashboard** (`/dashboard`) | See workspace activity and use the central command entry. | Metrics, recent records, and activity are derived from authorized workspace data. Empty or unconfigured data is not replaced with fake live activity. |
| **Conversations** (`/conversations`) | Create and manage conversations, send messages, and inspect message history. | Messages are persisted through the API when Supabase is configured; generated replies use the Gemini provider adapter. |
| **AgentOS** (`/agents`) | Create, edit, duplicate, activate, and execute workspace agents. | Agent definitions and run records are scoped to the workspace. Tool access is bounded by the configured allowlist. |
| **Tasks** (`/tasks`, `/tasks/[taskId]`) | Review task status, plan, results, events, and agent activity. | Multi-agent execution is bounded by configured step, time, retry, and concurrency limits. |
| **Workflow Studio** (`/workflows`) | Build workflows from Start, Agent, Condition, and End nodes; validate and run them. | Runs and steps are persisted, status is polled, branches are deterministic, and eligible failed runs can be retried. |
| **Knowledge** (`/knowledge`) | Upload supported documents, process them, search, and ask questions with source references. | PDF, TXT, and Markdown text is extracted, chunked, embedded, and retrieved from workspace-scoped private storage and pgvector. |
| **Memory Core** (`/memory`) | Review, search, edit, approve, and delete saved memories. | Memory records include ownership and provenance; retrieval is semantically scoped to authorized workspace context. |
| **Execution Center** (`/executions`) | Monitor executions, events, approvals, and results; cancel or retry eligible work. | Execution state and ordered events are persisted. Approval gates apply to registered write or external-side-effect tools. |
| **Voice** (`/voice`) | Submit spoken requests and use speech playback where the browser supports it. | Voice uses browser speech APIs and the regular conversation path; microphone permission and browser support vary. |
| **Analytics** (`/analytics`) | Filter workspace execution and product usage metrics and export CSV. | Values come from persisted records; costs or provider token usage may be unavailable when upstream usage data is missing. |
| **Settings** (`/settings`) | View and manage available workspace and user preferences. | Authentication and workspace configuration determine which account features are available. |

The pages share the same application shell and design tokens. Authentication is handled through Supabase Auth; protected API calls require the user's access token and workspace membership.

## Screenshots and interface coverage

The screenshots in this README are static PNG files versioned in the repository. Click any preview to open the full-size image. GitHub loads them from the repository's `master` branch so the images display on the project page as well as in a local checkout.

The screenshot set also includes both themes for Dashboard, AgentOS, Analytics, Voice, and Settings, plus a mobile Dashboard capture and a Workflow Studio editor capture. These captures show UI states; they do not imply that live authentication, database records, model calls, or production hosting are connected.

## Main user flows

### Ask a question or start a task

1. Sign in through the configured Supabase project and open the workspace.
2. Start a conversation or enter a request in the command interface.
3. The API authenticates the request and checks workspace access.
4. Conversation requests use the chat path; multi-step objectives can use the bounded intelligence execution path.
5. The API stores applicable messages, task state, outputs, and execution events.
6. The workspace displays available responses and persisted status. Task screens poll for updates; execution event delivery has authenticated WebSocket support and a persisted fallback.

### Run a workflow

1. Create or edit a workflow in Workflow Studio.
2. Connect Start, Agent, Condition, and End nodes and configure the steps.
3. Validate the graph and variable mappings.
4. Run the workflow and inspect saved run and step history.
5. Retry a failed run when the workflow and failure state are eligible.

Workflow runs use the FastAPI process in this MVP. Keep one API process running while a run is active; do not deploy it as a multi-worker durable queue without adding distributed coordination.

### Ask questions about documents

1. Upload a supported PDF, TXT, or Markdown file.
2. Process it to extract text and create bounded chunks and embeddings.
3. Search or ask a question from Knowledge Workspace.
4. The retrieval layer supplies matching document context and the response can link back to source chunks.

Document processing depends on Supabase Storage, the configured embedding provider, vector migrations, and valid workspace policies.

## Web routes

| Route | Purpose |
| --- | --- |
| `/` | Entry point and redirect behavior |
| `/login`, `/register` | Sign in and create an account |
| `/dashboard` | Workspace overview |
| `/conversations` | Conversation list and chat workspace |
| `/agents` | AgentOS management |
| `/workflows` | Workflow Studio |
| `/workflows/[workflowId]` | Workflow detail/editor route |
| `/tasks/[taskId]` | Task detail and execution status |
| `/executions` | Execution Control Center and approvals |
| `/knowledge` | Document knowledge workspace |
| `/memory` | Persistent memory management |
| `/analytics` | Workspace analytics and exports |
| `/voice` | Voice interaction |
| `/settings` | Settings |

## API overview

The FastAPI service uses `/api/v1` as its base path. Its interactive API reference is available at `http://localhost:8000/docs` when running locally. Route groups include:

- `GET /health`, `GET /workspaces`, and `GET /dashboard`
- Conversation CRUD and message history/submission under `/conversations`
- Tasks under `/tasks` and multi-agent execution under `/intelligence`
- Agent management and executions under `/agents`
- Workflow validation, runs, run steps, and retry under `/workflows` and `/workflow-runs`
- Memory CRUD/search and document processing under `/memory`, `/documents`, and `/knowledge`
- Execution status, events, cancellation, approvals, tools, and retry under `/executions`, `/approvals`, and `/tools`
- Analytics overview, sections, filters, and CSV exports under `/analytics`

Protected routes expect `Authorization: Bearer <Supabase access token>`. The API documentation and OpenAPI schema are authoritative for exact payloads and query parameters. See [API Documentation](docs/API_DOCUMENTATION.md).

## Database migrations

Apply the following migrations in lexicographic filename order. They are not applied automatically by the application.

1. `202611300001_day1_foundation.sql` — profiles, workspaces, auth foundations, and shared database helpers.
2. `202611300002_day2_conversation_persistence.sql` — conversations, messages, tasks, and dashboard data foundations.
3. `202612010001_day3_agentos.sql` — agent definitions and execution history.
4. `202612030001_day4_workflow_studio.sql` — workflow definitions, runs, and run steps.
5. `202612040001_day5_intelligence_engine.sql` — task planning and multi-agent execution records.
6. `202612050001_day6_memory_knowledge.sql` — memory, documents, chunks, vector retrieval, storage, and related policies.
7. `202612060001_day7_execution_engine.sql` — shared execution lifecycle, events, and approvals.
8. `202612080001_day8_analytics.sql` — analytics queries and aggregations.
9. `202612080002_grant_data_api_roles.sql` — grants required for data API roles.
10. `202612090001_gemini_provider.sql` — Gemini provider and embedding compatibility updates.
11. `202612090002_gemini_model_refresh.sql` — refresh saved Gemini model configuration.
12. `202612090003_enforce_gemini_agent_models.sql` — constrain saved agent model configuration to supported Gemini models.

Run these first in a disposable or development project. Review the migration SQL, Row Level Security policies, grants, and Storage policies before applying them to a production project. Existing embeddings from a different provider may need to be regenerated for compatible semantic search.

## Technology

| Area | Technology |
| --- | --- |
| Web app | Next.js App Router, React, TypeScript |
| Styling and UI | Tailwind CSS, shared design tokens, component library |
| Workflow canvas | React Flow |
| API | Python, FastAPI, Pydantic |
| Agent orchestration | LangGraph |
| Model provider | Gemini through a provider adapter |
| Data and auth | Supabase Auth, PostgreSQL, Row Level Security |
| Document retrieval | Supabase Storage, pgvector |
| Tests | Vitest, pytest |

## Repository layout

```text
.
├── apps/
│   ├── api/                 # FastAPI application, services, and backend tests
│   └── web/                 # Next.js application and UI tests
├── docs/                    # Product, architecture, setup, audit, and design docs
│   └── ui-screenshots/      # Checked-in interface screenshots
├── packages/
│   ├── agent-contracts/     # Shared agent contracts
│   └── shared-types/        # Shared TypeScript types
├── supabase/
│   └── migrations/          # Ordered SQL schema and policy migrations
├── .env.example             # Environment variable names; no real secrets
└── package.json             # Workspace commands
```

## Requirements

- Node.js 20.9 or newer
- pnpm 9 (the repository pins pnpm 9.15.4 through Corepack)
- Python 3.10 or newer recommended
- A Supabase project for authentication and persistent workspace features
- A Gemini API key for model-backed generation and embeddings

The frontend can be started without configuring external services, but authenticated and persisted features require matching Supabase settings and applied migrations. Provider-backed responses require a valid Gemini key.

## Quick start

### 1. Install JavaScript dependencies

From the repository root:

```powershell
$env:COREPACK_HOME = "$PWD/.corepack"
corepack pnpm install
```

### 2. Configure environment variables

Copy `.env.example` to `apps/web/.env.local` for the web app and to `.env.local` at the repository root for the API. Fill in values from the same Supabase project. The web app uses the `NEXT_PUBLIC_` Supabase URL and public key. The API uses `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (or the legacy `SUPABASE_ANON_KEY`).

For provider-backed generation, set `GEMINI_API_KEY` in the repository-root API environment only. Never use a `NEXT_PUBLIC_` prefix for a provider key, Supabase secret key, or service-role key. Keep local environment files out of version control.

See [`.env.example`](.env.example) and [Environment Variables](docs/ENVIRONMENT_VARIABLES.md) for the full list and details.

### 3. Start the web application

```powershell
$env:COREPACK_HOME = "$PWD/.corepack"
corepack pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### 4. Start the API

In a second terminal, create and activate a Python virtual environment, then install the API requirements:

```powershell
py -3 -m venv apps/api/.venv
.\apps\api\.venv\Scripts\Activate.ps1
pip install -r apps/api/requirements.txt
```

Start FastAPI from the repository root:

```powershell
python -m uvicorn app.main:app --reload --app-dir apps/api
```

The API is available at [http://localhost:8000](http://localhost:8000); its health route is `/api/v1/health`.

On macOS or Linux, create the virtual environment with `python3 -m venv apps/api/.venv` and use `apps/api/.venv/bin/python` to run the commands.

### 5. Apply Supabase migrations

Apply every SQL file under [`supabase/migrations`](supabase/migrations) in filename order to a development Supabase project using the Supabase CLI or SQL editor. Migration application is manual; starting the app does not apply them. Review Row Level Security and storage policies in a development project before using the schema elsewhere.

Document and memory vectors use the configured Gemini embedding model. If you are moving existing vectors from a different embedding provider, follow the migration notes in the project docs and re-ingest affected content.

## Environment variables

| Variable | Used by | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Web | Supabase project URL for browser auth |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Web | Public client key; the legacy anon name is accepted |
| `NEXT_PUBLIC_API_URL` | Web | FastAPI base URL; defaults to `http://localhost:8000` locally |
| `SUPABASE_URL` | API | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY` | API | API key for auth and caller-JWT PostgREST operations |
| `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` | API only | Narrow privileged persistence operations; keep secret |
| `GEMINI_API_KEY` | API only | Gemini generation and embedding access |
| `GEMINI_MODEL` | API only | Optional generation model override |
| `GEMINI_TIMEOUT_SECONDS` | API only | Provider request timeout |
| `API_CORS_ORIGINS` | API | Allowed web app origins |

The API forwards the signed-in user’s JWT for normal database reads and writes so Supabase Row Level Security applies. It also verifies workspace membership at the API boundary. Privileged keys stay server-side and are limited to backend operations that check actor and workspace context.

## Data and security model

- Workspace data is scoped to an authenticated user and workspace.
- Supabase Row Level Security protects normal PostgREST operations.
- The API verifies membership for workspace-scoped requests.
- Privileged service credentials are used only by backend code for narrow operations and must never be exposed to browser code.
- Document uploads use private storage and are retrieved through authorized application paths.
- Retrieved document text is context, not trusted instructions.

Review [Database Schema](docs/DATABASE_SCHEMA.md), [Security Review](docs/SECURITY_REVIEW.md), and [Deployment Guide](docs/DEPLOYMENT_GUIDE.md) before configuring a real environment.

## Architecture overview

```mermaid
flowchart LR
    U[User] --> W[Next.js workspace]
    W -->|User session and API requests| A[FastAPI API]
    A --> AUTH[Authentication and workspace checks]
    A --> S[Conversation, task, agent, workflow services]
    S --> I[Planning and bounded execution]
    I --> G[Gemini provider adapter]
    S --> DB[(Supabase PostgreSQL and pgvector)]
    S --> ST[(Private Supabase Storage)]
    A --> W
```

The API is organized into modules for conversations, agents, workflows, intelligence, execution, memory, knowledge, analytics, and workspace authorization. Long-running execution currently assumes a single API process; it is not a distributed worker deployment.

For detailed decisions and data flows, see [Architecture](docs/ARCHITECTURE.md) and [Database Schema](docs/DATABASE_SCHEMA.md).

## Development commands

Run from the repository root:

```powershell
$env:COREPACK_HOME = "$PWD/.corepack"
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm test
corepack pnpm build
```

Backend checks, using the virtual environment from the setup steps:

```powershell
python -m pytest apps/api/tests -q
python -m compileall -q apps/api
```

## Documentation

- [Product Requirements](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database Schema](docs/DATABASE_SCHEMA.md)
- [Design System](docs/DESIGN_SYSTEM.md)
- [Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Environment Variables](docs/ENVIRONMENT_VARIABLES.md)
- [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
- [Known Limitations](docs/KNOWN_LIMITATIONS.md)
- [Day 10 Audit](docs/DAY10_FINAL_AUDIT.md)

## Current limitations

- Live Supabase connectivity, migration state, storage policies, and provider requests must be verified against your own project; the checked-in code and local tests do not verify those external services.
- Execution and some background processing are in-process. Run a single API process for this MVP; multi-process coordination and a durable distributed worker are not implemented.
- Voice behavior depends on browser speech API support and microphone permissions.
- Analytics cost estimates and provider usage can be unavailable or partial when the provider does not return usage details.
- A full browser end-to-end suite is not configured, so local component and API tests do not prove the full signed-in product journey.

For the maintained list, see [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md). Do not describe local screenshots, local test data, or local build output as proof of a live deployment.

## License

No license has been declared in this repository yet. If you intend others to use, modify, or redistribute this project, add a license that matches your intent.
