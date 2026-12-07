# NEURALOS Deployment Checklist

## Before deployment

- [ ] Use a Supabase project whose URL and publishable/anon key are a matching pair; resolve any “Invalid API key” response before rollout.
- [ ] Configure the API server's `SUPABASE_URL`, `SUPABASE_ANON_KEY`, server-only `SUPABASE_SERVICE_ROLE_KEY`, and required provider keys in a secret manager.
- [ ] Configure frontend `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or publishable-key alias), and the API base URL for the target environment. Public client keys are intended for browser use; never expose service-role/provider secrets.
- [ ] Set `API_CORS_ORIGINS` to exact deployed origins; enable HTTPS at the edge.
- [ ] Apply and verify migrations in order: `202611300001_day1_foundation.sql`, `202611300002_day2_conversation_persistence.sql`, `202612010001_day3_agentos.sql`, `202612030001_day4_workflow_studio.sql`, `202612040001_day5_intelligence_engine.sql`, `202612050001_day6_memory_knowledge.sql`, `202612060001_day7_execution_engine.sql`, `202612080001_day8_analytics.sql`.
- [ ] Validate RLS/policies and storage bucket policies using two isolated test users; do not apply migrations manually to production without the normal reviewed release process and backups.
- [ ] Verify auth redirect URLs, email confirmation/password reset configuration, and allowed origins in Supabase Auth.
- [ ] Confirm database backups/restore procedure and storage retention/deletion behavior.
- [ ] Set production `environment`/logging level appropriately; ensure logs exclude secrets, tokens and unnecessary user content.
- [ ] Keep API to one worker/replica until execution coordination is made durable/distributed and multi-instance behavior is validated.
- [ ] Run documented typecheck, lint, frontend tests/build, backend tests/compilation, then isolated live smoke/E2E checks.

## Start commands

Development (PowerShell):

```powershell
# API from repository root
.\apps\api\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir apps/api --host 127.0.0.1 --port 8000

# Web from apps/web
..\..\node_modules\.bin\next.CMD dev --hostname 127.0.0.1 --port 3000
```

Production: build the web app with `next build`, serve with `next start` behind HTTPS, and run the API with Uvicorn behind a trusted HTTPS reverse proxy. Use the platform's secret management and process supervision. Confirm deployment-specific host/port, health probes and graceful shutdown configuration.

## Release gate

Do not declare production readiness until valid Supabase credentials work, the complete migration chain is applied and verified, authentication and workspace isolation pass against a disposable project, and execution recovery/operational monitoring are acceptable for the target deployment.
