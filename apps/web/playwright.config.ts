import { defineConfig } from "@playwright/test";

const webPort = Number(process.env.E2E_WEB_PORT || 3100);
const mockPort = Number(process.env.E2E_MOCK_PORT || 4100);
const liveMode = process.env.E2E_LIVE === "1";
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL,
    channel: "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: liveMode
    ? undefined
    : [
        {
          command: "node e2e/mock-server.mjs",
          url: `http://127.0.0.1:${mockPort}/api/v1/health`,
          reuseExistingServer: false,
          env: { E2E_MOCK_PORT: String(mockPort) },
        },
        {
          command: `node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p ${webPort}`,
          url: `${baseURL}/login`,
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${mockPort}`,
            NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e_mock_key",
            NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_e2e_mock_key",
            NEXT_PUBLIC_API_URL: `http://127.0.0.1:${mockPort}`,
            NEXT_DIST_DIR: process.env.E2E_NEXT_DIST_DIR || ".next-e2e",
          },
        },
      ],
});
