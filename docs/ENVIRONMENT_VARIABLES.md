# Environment Variables

Names below come from `.env.example` and source configuration. Examples are formats only; no secret values belong in this document.

| Variable | Required? | Consumer / purpose | Safe example format |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes for browser auth | Web; Supabase project URL | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes for browser auth | Web; public client key | `sb_publishable_<value>` or legacy anon JWT placeholder |
| `NEXT_PUBLIC_API_URL` | Optional locally; set in deploy | Web API origin; code defaults to localhost | `https://api.example.invalid` |
| `SUPABASE_URL` | Required for API data/auth | API Supabase project URL | `https://<project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY` | Required for API | API key for auth and caller-JWT PostgREST | public key placeholder |
| `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY` | Required for selected assistant/agent persistence | API only; privileged RPC key | server secret placeholder |
| `GEMINI_API_KEY` | Required for provider-backed generation/embedding | API only | server secret placeholder |
| `GEMINI_MODEL` | Optional; default `gemini-3.5-flash-lite` | API generation model | `gemini-3.5-flash-lite` |
| `GEMINI_TIMEOUT_SECONDS` | Optional; default 30 | API provider timeout | `30` |
| `API_CORS_ORIGINS` | Configure for deployment | API allowed web origins; JSON list or comma-delimited | `["https://app.example.invalid"]` |
| `ENVIRONMENT`, `LOG_LEVEL` | Optional; set appropriately in deploy | API runtime/logging | `production`, `INFO` |
| `DATABASE_URL`, `REDIS_URL` | Not used by current inspected runtime | Present in example only; no direct requirement identified | Leave unset unless implementation is added |

The web config, middleware, and auth callback accept `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` as well as the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` alias. Never set a service-role or provider key with a `NEXT_PUBLIC_` prefix.
