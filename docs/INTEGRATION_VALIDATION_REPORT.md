# Integration Validation Report

| Integration | Evidence | Result |
|---|---|---|
| Next.js ↔ FastAPI | API URL defaults to localhost in web config; route smoke and protected 401 verified | Local connection responds; signed-in data flow NOT VERIFIED |
| Supabase Auth/PostgREST | Prior invalid API key report; no live auth journey | BLOCKED / NOT VERIFIED |
| PostgreSQL/RLS | User JWT forwarding, workspace resolution and migrations reviewed | Runtime isolation NOT VERIFIED |
| Gemini chat/model adapter | Server-side adapter and tests exist | Real provider request NOT VERIFIED |
| Embeddings/RAG | 1536-dimensional Gemini embedding and pgvector implementation present | Real document/RAG path NOT VERIFIED |
| Agents/LangGraph | Code and unit tests present | Live execution/persistence NOT VERIFIED |
| Workflows | Code and component/API tests present | Live run NOT VERIFIED |
| Execution/events/WebSocket | Code and tests present; API uses ticket flow | Live WebSocket/restart behavior NOT VERIFIED |
| Voice | Browser speech interface and component tests | Browser/device check NOT VERIFIED |
| Analytics | SQL/API/component tests; real-record query depends on migration | Live metrics NOT VERIFIED |
| Redis | `REDIS_URL` example exists but no active application usage found in the inspected config | Not required by current runtime |

Production CORS, callbacks, storage, model calls and deployed URLs require environment-specific verification; no deployment was performed.
