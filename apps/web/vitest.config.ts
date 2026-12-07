import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@neuralos/shared-types": fileURLToPath(new URL("../..//packages/shared-types/src/index.ts", import.meta.url)),
    },
  },
  test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"], clearMocks: true, exclude: ["e2e/**", "node_modules/**"] },
});
