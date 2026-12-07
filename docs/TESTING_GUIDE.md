# NEURALOS Testing Guide

## Local prerequisites

- Windows PowerShell, Node.js/pnpm dependencies installed, and the API virtual environment at `apps/api/.venv`.
- A valid Supabase project is needed for live authentication and persistence journeys. Use a disposable project and test accounts; do not use production records.
- Do not print or commit `.env.local` contents. Keep `SUPABASE_SERVICE_ROLE_KEY` and provider keys server-side.

## Quality checks

Run from repository root (`F:\D Drive\NEURALOS`):

```powershell
Push-Location apps/web
..\..\node_modules\.bin\tsc.CMD --noEmit
..\..\node_modules\.bin\next.CMD lint
..\..\node_modules\.bin\vitest.CMD run
..\..\node_modules\.bin\next.CMD build
Pop-Location

.\apps\api\.venv\Scripts\python.exe -m pytest apps/api/tests -q
.\apps\api\.venv\Scripts\python.exe -m compileall -q apps/api
```

Current baseline: typecheck and lint pass; 18 frontend tests pass; 56 API tests pass (with upstream deprecation warnings); compile and production build pass.

## Run locally

```powershell
# Terminal 1, repo root
.\apps\api\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir apps/api --host 127.0.0.1 --port 8000

# Terminal 2, apps/web
..\..\node_modules\.bin\next.CMD dev --hostname 127.0.0.1 --port 3000
```

Health: `http://127.0.0.1:8000/api/v1/health`  
OpenAPI: `http://127.0.0.1:8000/openapi.json`

## Integration and E2E checklist

The repository currently has frontend component tests and backend TestClient tests. A dedicated Playwright/live-Supabase suite is not configured. Before release, add/run these against isolated test users and a disposable workspace:

1. Sign up, sign in, refresh/reload, sign out; verify expired/invalid bearer tokens are rejected.
2. Create conversation, send a message, reload, and verify ordered persisted history.
3. Create and execute a custom agent; inspect persisted execution and failure state.
4. Create/validate/run a workflow with Start → Agent → End; verify invalid graphs cannot run.
5. Submit an intelligence task; inspect plan, subtasks, completion/failure and cancellation.
6. Save/retrieve/update/delete workspace memory; verify provenance and project filters.
7. Upload a safe PDF/TXT/Markdown fixture, process, query, verify citations, then delete and verify storage cleanup.
8. Exercise a safe approval-required tool, pause, approve/reject and verify resulting execution state.
9. Test execution event replay, WebSocket auth, reconnect, cancel, timeout and API restart behavior.
10. In a supported browser, explicitly start voice input, edit transcript, submit, speak/interrupt output; test denied permission and unsupported browser fallback.
11. Verify analytics against known fixtures and validate CSV rows, date range, filters, and formula-safe cells.
12. Create two isolated users/workspaces and verify each cannot read or mutate the other's conversations, agents, tasks, documents, memories, executions, approvals, or analytics.

## Result reporting

Label each check **Passed**, **Failed**, **Blocked**, or **Not run**. Distinguish local mocks from live database/provider behavior. Do not claim RLS, device permission, or provider journeys passed based only on unit tests.
