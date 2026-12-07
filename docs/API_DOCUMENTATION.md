# NEURALOS API

FastAPI service, version `0.1.0`; default prefix `/api/v1`. Interactive OpenAPI is served at `/docs` and the machine-readable contract at `/openapi.json` when the service is running.

## Authentication and errors

Protected routes require `Authorization: Bearer <Supabase access token>`. The API verifies the token with Supabase Auth and resolves requested workspace IDs through the authenticated user's memberships. Ordinary database calls forward the user JWT to retain RLS. Never send a service-role key to a browser.

Errors use HTTP status codes with a `detail` object containing `code` and `message` for expected API/Supabase errors. Request validation is returned as `error: {code, message, details}` with 422. Unexpected errors return a generic 500 body; server logs retain diagnostics.

## Route groups

All paths below are relative to `/api/v1`.

| Group | Routes |
|---|---|
| Health/workspaces | `GET /health`; `GET /workspaces` |
| Conversations | `GET, POST /conversations`; `GET, PATCH, DELETE /conversations/{conversation_id}`; `GET /conversations/{conversation_id}/messages`; `POST /conversations/{conversation_id}/messages` |
| Tasks | `GET, POST /tasks`; `GET /tasks/{task_id}` |
| Agents | `GET, POST /agents`; `GET /agents/overview`; `GET, PATCH, DELETE /agents/{agent_id}`; `POST /agents/{agent_id}/duplicate`; `POST /agents/{agent_id}/execute`; `GET /agents/{agent_id}/executions` |
| Workflows | `POST /workflows/validate`; `GET, POST /workflows`; `GET /workflows/overview`; `GET, PATCH, DELETE /workflows/{workflow_id}`; `POST /workflows/{workflow_id}/duplicate`, `/validate`, `/runs`; `GET /workflows/{workflow_id}/runs`; `GET /workflow-runs/{run_id}`, `/steps`; `POST /workflow-runs/{run_id}/retry` |
| Intelligence | `POST /intelligence/execute`; `GET /intelligence/tasks/{task_id}` and its `/plan`, `/agents`, `/messages`, `/events`, `/result` subresources; `POST /intelligence/tasks/{task_id}/cancel` |
| Memory and knowledge | `GET, POST /memory`; `GET, PATCH, DELETE /memory/{memory_id}`; `POST /memory/search`, `/memory/extract`; `GET, POST /documents`; `GET, DELETE /documents/{document_id}`; `POST /documents/{document_id}/process`, `/reprocess`; `POST /knowledge/search`, `/knowledge/query` |
| Execution/approvals/tools | `POST /executions`; `GET /executions`, `/executions/summary`, `/executions/{execution_id}`, `/events`, `/result`; `POST /executions/{execution_id}/cancel`, `/websocket-ticket`, `/retry`; `GET /approvals`, `/approvals/{approval_id}`; `POST /approvals/{approval_id}/approve`, `/reject`; `GET /tools`; `POST /tools/{tool_id}/execute` |
| Dashboard/analytics | `GET /dashboard`; `GET /analytics/overview`; `GET /analytics/{section}` (`overview`, `executions`, `agents`, `workflows`, `models`, `usage`, `trends`); `GET /analytics/export` and `/analytics/export/csv` |

OpenAPI is authoritative for request/response schemas and query parameters. Most data endpoints require authentication; health is public. Workspace, resource ownership, and RLS checks apply to protected data routes.

## Operational notes

- List endpoints use route-specific bounded limits/offsets; consult OpenAPI for exact parameter names/defaults.
- Analytics date ranges are validated in the service and SQL layer (maximum 366 days). Cost is reported as unconfigured; usage may be partial when provider token counts are absent.
- Event WebSockets require a short-lived API-issued ticket; do not treat a raw execution ID as authorization.
- CSV exports are generated for executions, agents, models, and usage, with spreadsheet formula-leading values neutralized.
