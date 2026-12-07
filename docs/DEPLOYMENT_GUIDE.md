# Deployment Guide

No deployment provider or deployed URLs are configured in this repository audit; this guide does not claim a deployment occurred.

## Prerequisites

1. Configure the environment variables in `ENVIRONMENT_VARIABLES.md` in the target provider's secret/environment settings. Match Supabase URL and keys from the same project.
2. Apply all eight migrations in order in a disposable Supabase project; verify Auth callbacks, RLS and Storage policies before production.
3. Run the test commands in `TESTING_GUIDE.md` and isolated live journeys. Resolve the historical Invalid API key failure first.
4. Configure exact frontend origin in API CORS, auth redirect URLs in Supabase, HTTPS and health probes.

## Build and run

Web: `pnpm --filter @neuralos/web build`; serve the built app with the hosting provider's Next.js runtime or `pnpm --filter @neuralos/web start`.

API: install `apps/api/requirements.txt`, then run `python -m uvicorn app.main:app --app-dir apps/api --host 0.0.0.0 --port 8000` from repository root. Put it behind HTTPS reverse proxy and configure process supervision and `/api/v1/health` probe.

Until durable distributed execution coordination exists, run one API process/replica. Do not deploy until authenticated DB access, migrations, RLS and provider-backed journeys pass in a non-production environment.
