# Production Smoke Tests

**Status: NOT RUN.** No production URL was supplied or verified, and release blockers remain. Never substitute localhost checks for this report.

After deployment, record actual URLs and timestamp, then test:

- Frontend: `/`, `/login`, `/register`, `/dashboard`, `/agents`, `/conversations`, `/workflows`, `/memory`, `/knowledge`, `/voice`, `/executions`, `/analytics`.
- Backend: `/api/v1/health` returns 200; unauthenticated protected routes reject with 401; signed-in workspace and module APIs succeed only for authorized test data.
- Auth: sign in/out, callback and token refresh using a disposable user.
- Persistence: create conversation/agent/workflow/memory/document/execution; reload and verify records remain.
- Isolation: second user cannot read or mutate first user's workspace records.
- Storage/RAG, AI provider, workflow/agent execution, approvals, WebSocket replay/reconnect, voice permissions, and analytics/CSV against known fixtures.
- Confirm HTTPS, CORS, callback URLs, no secret leakage in browser bundles or logs, and provider error behavior.

For each test log PASS/FAIL/BLOCKED with status, timestamp and sanitized evidence. Do not place tokens or private user content in the report.
