import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["**/*.test.ts"],
    // Phase 0 has no tests yet (TDD adds them later); don't fail the run.
    passWithNoTests: true,
  },
});
