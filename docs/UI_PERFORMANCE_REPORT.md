# NEURALOS UI performance report

The comparison uses the Next.js 14.2.35 production build summaries on the same Windows workspace. Sizes below are Next.js first-load JavaScript estimates and exclude deferred scene code.

| Route | Before | Redesign |
| --- | ---: | ---: |
| JavaScript shared by all routes | 87.4 kB | 87.5 kB |
| Dashboard | 185 kB | 186 kB |
| AgentOS | 176 kB | 177 kB |
| Workflow editor | 237 kB | 238 kB |
| Voice Interface | 173 kB | 177 kB |
| Settings | 96.3 kB | 89.7 kB |

Three.js, React Three Fiber, and the Drei ring renderer add about 222 kB gzip in three deferred chunks. The dashboard and voice routes request these chunks when the scene first enters the viewport. The scene pauses its rendering loop when offscreen or when the document is hidden. Idle animation is capped at 24 updates per second. On coarse pointers and lower-power hardware, the scene uses fewer instances, fewer orbit rings, and a 1× pixel ratio. Reduced motion leaves a static scene, and a CSS fallback is available without WebGL.

Development uses `.next-dev`, the production build uses `.next`, and Playwright uses a separate test output. This prevents a dev process from reading chunks overwritten by a production build.

One headless Chrome sample on the dark dashboard measured 121 browser animation callbacks over about 2.01 seconds, or approximately 60 callbacks per second. This measures browser frame cadence during the sample. Scene rendering runs on its own schedule, and the sample does not establish frame rates on other hardware.

## Validation

- Build, TypeScript, ESLint, 18 frontend tests, 62 backend tests, and Python compilation.
- Three local Chrome journeys passed with a mocked workspace. They covered navigation, conversation submission, workflow and tracked task creation, both themes, settings persistence, System updates, keyboard controls, and mobile widths. The dashboard was checked at 1920, 1440, 1366, 1024, 768, 390, and 360 CSS pixels.
- Reduced-motion preference and the fallback path with WebGL unavailable.
- FastAPI live readiness returned HTTP 200 for the configured Supabase Auth, Supabase database, and Gemini connections. Saved-record interactions in the browser suite used the mock workspace.

## Screenshots

The captures use the isolated Playwright fixture workspace, with sample records and metrics for testing.

- Dashboard: [Dark](ui-screenshots/dashboard-dark.png), [Light](ui-screenshots/dashboard-light.png), [360px Dark](ui-screenshots/dashboard-mobile.png).
- AgentOS: [Dark](ui-screenshots/agents-dark.png), [Light](ui-screenshots/agents-light.png).
- [Workflow editor](ui-screenshots/workflow-editor-light.png).
- Voice Interface: [Dark](ui-screenshots/voice-dark.png), [Light](ui-screenshots/voice-light.png).
- Intelligence Analytics: [Dark](ui-screenshots/analytics-dark.png), [Light](ui-screenshots/analytics-light.png).
- Settings: [Dark](ui-screenshots/settings-dark.png), [Light](ui-screenshots/settings-light.png).
