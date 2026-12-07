# NEURALOS Security Review

**Review date:** 2026-12-04. Source review and local automated checks only; no penetration test was performed.

## Controls observed

- FastAPI protected routes depend on bearer authentication. `get_current_user` verifies the token against Supabase Auth `/auth/v1/user`; it does not trust a decoded client JWT alone.
- `SupabaseRepository` sends the caller's JWT and anon/publishable key for ordinary PostgREST requests, preserving RLS. Workspace selection is resolved from the caller's memberships before resource operations.
- The service-role key is read from API settings and never used by the frontend. Privileged RPCs are narrowly granted to `service_role`; reviewed SQL functions repeat actor/workspace checks. Keep the key only in the API secret store.
- Day 8 `analytics_snapshot` is `SECURITY INVOKER`, verifies `auth.uid()` and workspace membership, and bounds date ranges to at most 366 days.
- API error handling avoids returning raw database error details; logging records request method/path/status and avoids logging authorization headers.
- Document size and embedding/chunk settings have server-side bounds. Retrieval is workspace-scoped in application queries and database policies.
- The voice UI is user-operated; no raw audio persistence was identified in reviewed UI implementation.
- CSV export prefixes spreadsheet formula-leading cells (`=`, `+`, `-`, `@`) to mitigate formula injection.

## Risk and validation gaps

| Severity | Item | Recommended action |
|---|---|---|
| High / release blocker | Supabase key mismatch was reported earlier; live auth and RLS have not been confirmed. | Verify URL/key pair from the same Supabase project, rotate any exposed key, apply migrations in a test project, then run two-user cross-workspace tests. Never paste secrets into tickets or source. |
| Medium | No automated browser E2E or live DB isolation suite was run. | Add isolated test credentials in CI secret storage and exercise critical user journeys without production data. |
| Medium | In-process execution coordination does not support safe horizontal scaling by itself. | Keep a single API worker/replica; design durable distributed locking/queueing before scaling out. |
| Medium | SQL was not executed against PostgreSQL in this run. | Run migration validation and RLS tests against a disposable Supabase project before deployment. |
| Low | Dependency deprecation warnings appear in test output. | Upgrade compatible FastAPI/Starlette/AnyIO/Vite dependencies in a separate reviewed change. |

## RLS and privileged operations

Migrations enable RLS on application tables and define policies around user identity, workspace membership, or parent-record relationships. A source review cannot establish effective deployed policies; inspect the actual project's policies and test forbidden reads/writes as two different users. Service-role RPCs bypass RLS by design, so retain the SQL-side actor and membership checks and keep the callable grants restricted.

## Release conditions

1. Use a dedicated non-production Supabase project and isolated test accounts.
2. Confirm all migrations from Day 1 through Day 8 apply cleanly and inspect the resulting schema/policies.
3. Verify valid login, token expiry/refresh, workspace membership, and explicit cross-workspace rejection.
4. Confirm service-role and provider credentials are only in server-side secret storage; rotate credentials if they were exposed.
5. Review CORS origins, HTTPS, logging/retention, backup, and recovery settings for the target environment.

No claim of formal security certification or penetration testing is made.
