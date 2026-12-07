# NEURALOS Known Limitations

Reviewed 2026-12-04. These are verified or explicitly unverified limits, not claims that the feature is absent unless stated.

- **Supabase live integration unverified:** a prior local setup reported “Invalid API key.” Correct credentials and authenticated journeys were not available in this audit. No live database claims are made.
- **Migration deployment unknown:** eight Day 1–8 migration files exist locally; whether they are applied to any Supabase project is unknown. Day 8 analytics depends on its migration.
- **No dedicated Playwright E2E suite:** current automated coverage is frontend Vitest component tests and backend TestClient tests. Full browser journeys and cross-workspace isolation are outstanding.
- **Single-process execution assumption:** event/ticket coordination includes in-process state; multi-worker or multi-replica deployments may not share it safely. Use one API process until durable distributed coordination is implemented and validated.
- **Analytics cost:** estimated API cost is explicitly `not_configured`; token usage may be unavailable or partial when model/provider usage fields are missing.
- **External integrations:** Gemini calls, Supabase storage/pgvector, browser speech APIs, and real-time event behavior were not exercised live in this audit.
- **Device/browser variation:** microphone permission, speech recognition availability, and speech synthesis behavior depend on browser and user permission; component tests do not establish device compatibility.
- **Performance evidence:** build-reported JS sizes are available; no production network/database/model/document benchmark was measured.
- **Dependency warnings:** current Python test stack and Vite emit upstream deprecation warnings despite passing tests.
