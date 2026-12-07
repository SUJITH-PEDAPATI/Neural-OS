# NEURALOS

NEURALOS is a web-based AI workspace built as a pnpm monorepo with a Next.js App Router frontend, a FastAPI service, and Supabase PostgreSQL foundations.

## Requirements

- Node.js 20.9 or newer and pnpm 9+
- Python 3.8+ (Python 3.10+ recommended)
- Supabase project credentials only when enabling authentication and persistence

## Local setup

1. Copy `.env.example` to `apps/web/.env.local` for Next.js and to the repository root as `.env.local` for FastAPI. Keep `GEMINI_API_KEY` only in the repository-root/API environment; never add it to a `NEXT_PUBLIC_` variable or the web environment file. Fill in matching Supabase values when available. The UI intentionally reports authentication as unconfigured when browser values are absent.
2. In PowerShell, use the repository-local Corepack cache and install dependencies: `$env:COREPACK_HOME = "$PWD/.corepack"; corepack pnpm install`.
3. Start the web app with `$env:COREPACK_HOME = "$PWD/.corepack"; corepack pnpm dev` (http://localhost:3000).
4. In another terminal, create a Python virtual environment (`py -3 -m venv apps/api/.venv` on Windows, or `python3 -m venv apps/api/.venv` on macOS/Linux), activate it, and run `pip install -r apps/api/requirements.txt`.
5. Start the API from the repository root with `apps/api/.venv/Scripts/python.exe -m uvicorn app.main:app --reload --app-dir apps/api` on Windows, or the venv's `bin/python` on macOS/Linux (http://localhost:8000). Health: `/api/v1/health`.

Apply migrations `202611300001_day1_foundation.sql`, `202611300002_day2_conversation_persistence.sql`, `202612010001_day3_agentos.sql`, `202612030001_day4_workflow_studio.sql`, `202612040001_day5_intelligence_engine.sql`, `202612050001_day6_memory_knowledge.sql`, `202612060001_day7_execution_engine.sql`, `202612080001_day8_analytics.sql`, `202612080002_grant_data_api_roles.sql`, `202612090001_gemini_provider.sql`, `202612090002_gemini_model_refresh.sql`, and `202612090003_enforce_gemini_agent_models.sql` in order in a Supabase development project using the Supabase CLI or SQL editor. Review policies and test with separate accounts before production. Migration application is not automatic.

The Gemini migration updates saved agent models and excludes OpenAI vectors from Gemini semantic search. Re-upload existing documents and edit existing memories to generate compatible Gemini embeddings.

## Environment variables

See `.env.example`. `NEXT_PUBLIC_SUPABASE_URL` plus `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY`) enable browser auth. The API also needs `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (or legacy `SUPABASE_ANON_KEY`); it forwards each verified user's access token to PostgREST so RLS remains active. `SUPABASE_SECRET_KEY` (or the legacy `SUPABASE_SERVICE_ROLE_KEY`) stays server-side and is used only by narrow, actor- and workspace-checked RPCs to persist assistant or agent conversation replies atomically and advance agent execution records. Modern Supabase secret keys are sent in the API-key header only; legacy service-role JWTs also use the Authorization header. Agent execution requires a server key. `GEMINI_API_KEY` and `GEMINI_MODEL` configure real assistant replies; agents select their model through the same provider adapter.

## Day 1 scope

The shared responsive shell and Supabase Auth setup boundary remain. Day 2 adds workspace-scoped conversation, message, task, and dashboard APIs; a user-JWT Supabase PostgREST adapter; a Gemini chat adapter; conversation history and management; Markdown chat; task inspection; and database-backed dashboard metrics. Day 3 adds AgentOS CRUD, protected built-ins, bounded tools, single-agent execution, persistent run history, and conversation/task associations. Day 4 adds Workflow Studio CRUD, the React Flow editor, graph validation, workspace agent nodes using the existing AgentExecutor, deterministic branching, safe variable mapping, background sequential runs, persistent step history, polling, and retry of failed runs from their original input. Day 5 adds LangGraph-based multi-agent planning, bounded dependency-aware delegation, critic and synthesis, persistent events and task monitoring. Day 6 adds curated memory, private PDF/TXT/Markdown storage, text extraction and chunking, 1536-dimensional embeddings, pgvector retrieval, citations, and a unified context builder for conversations and agents. Day 7 adds the shared execution lifecycle, persistent replayable events, guarded dispatch to existing services, cancellation/retry controls, approvals, authenticated WebSocket monitoring, and the Execution Control Center. The MVP worker is single-process; stale in-flight records are safely marked failed after restart rather than blindly rerun. Without working Supabase/Gemini credentials and all migrations applied, live workspace execution and data are unavailable; no demo records are fabricated.

## Checks

`corepack pnpm typecheck`, `corepack pnpm lint`, `corepack pnpm test`, `corepack pnpm build`, then `apps/api/.venv/Scripts/python.exe -m pytest apps/api/tests -q` and `apps/api/.venv/Scripts/python.exe -m compileall -q apps/api` on Windows.

## Day 10 validation and deployment

The locally verified suites and current release blockers are documented in `docs/DAY10_FINAL_AUDIT.md`. Read `docs/ENVIRONMENT_VARIABLES.md`, `docs/DEPLOYMENT_GUIDE.md`, and `docs/PRODUCTION_SMOKE_TESTS.md` before deployment. A local build is not proof of live Supabase connectivity; deployment is not ready until matching project credentials, migrations, RLS isolation, provider-backed journeys, and deployed smoke checks pass.
