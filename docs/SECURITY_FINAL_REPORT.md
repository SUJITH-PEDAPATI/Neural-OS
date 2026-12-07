# Security Final Report

**Scope:** source review plus local automated tests; not a penetration test.

- Authenticated API uses Supabase Auth `/auth/v1/user` verification, then forwards the user's JWT for ordinary PostgREST access. Workspace membership is resolved at the API boundary; policies provide an additional DB boundary.
- Service-role credentials are configured server-side and used for narrow RPCs. Keep them out of frontend variables and logs. Reviewed RPCs check actor/workspace membership and have restricted grants.
- Analytics SQL is `SECURITY INVOKER`, checks `auth.uid()` and workspace membership, and limits time ranges. Document upload limits and CSV spreadsheet formula neutralization are implemented.
- No direct critical bypass was confirmed by static review. Effective RLS, WebSocket authorization, storage policies, and cross-tenant denial are **not runtime verified**.
- Release blocker: previous “Invalid API key” setup failure means live identity and project pairing need validation. Rotate credentials if exposed and keep all test data in an isolated project.
- No rate limiting was confirmed in the reviewed API application; apply platform-level rate controls before public exposure, especially for provider-backed routes.

Do not treat this report as a formal security certification. See `SECURITY_REVIEW.md` for control details and release conditions.
