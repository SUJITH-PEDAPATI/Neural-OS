# Frontend Route Validation

Route inventory discovered from `apps/web/src/app`. Result refers to local Next response smoke, not authenticated visual/browser acceptance. `/`, `/login`, `/dashboard` returned 200. Other routes compiled in the successful production build but were not each browser-tested.

| Route | Local verification |
|---|---|
| `/` | PASS, HTTP 200 |
| `/login` | PASS, HTTP 200 |
| `/register` | Build compiled; route-specific request not run |
| `/auth/callback` | Build compiled; auth callback needs live Supabase |
| `/dashboard` | PASS, HTTP 200 |
| `/agents` | Build compiled; authenticated data not verified |
| `/conversations` | Build compiled; authenticated data not verified |
| `/workflows` | Build compiled; authenticated data not verified |
| `/workflows/[workflowId]` | Dynamic route compiled; no persisted ID journey |
| `/memory` | Build compiled; authenticated data not verified |
| `/knowledge` | Build compiled; storage/RAG not verified |
| `/voice` | Build compiled; browser/device permissions not verified |
| `/executions` | Build compiled; live event data not verified |
| `/analytics` | Build compiled; live metrics not verified |
| `/tasks/[taskId]` | Dynamic route compiled; no persisted task journey |
| `/[module]` | Catch-all compiled; specific behavior not exhaustively checked |

No workspace settings or user settings route exists in the discovered filesystem. No claim is made that every visible control was manually exercised. See Day 9 component tests for current automated UI coverage.
