# NEURALOS contributor guidance

- Read `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/IMPLEMENTATION_PLAN.md`, and `docs/DESIGN_SYSTEM.md` before changing product architecture.
- Keep work focused on the current milestone. Do not implement future agent, workflow, memory, or voice functionality early.
- Do not claim demo data is live. Dashboard metrics and conversations must come from authorized workspace records.
- Keep secrets server-side. Never expose the Supabase service-role key or provider keys to browser code; use it only for narrow backend operations that also verify the actor and workspace.
- Forward the signed-in user's Supabase JWT for normal PostgREST reads/writes so RLS applies. Verify membership at the API boundary too.
- Follow the existing dark design tokens and shared application shell for every module route.
- Keep TypeScript strict and Python modules separated by responsibility.
- Run frontend typecheck, lint, tests, and production build, plus backend tests and compilation, when changing application code.
