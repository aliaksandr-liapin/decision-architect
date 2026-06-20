import { defineConfig } from "vitest/config";

// Project-level settings live in vitest.workspace.ts, which defines two
// environments (node for backend/infra, jsdom for the frontend). This root
// config holds only shared defaults.
export default defineConfig({
  test: {
    passWithNoTests: true,
  },
});
