import { defineWorkspace } from "vitest/config";
import react from "@vitejs/plugin-react";

// Dual-environment test setup. A single root `npx vitest run` executes BOTH:
//  - "node":     backend + infra tests (environment node).
//  - "frontend": React component tests (environment jsdom, .tsx files).
export default defineWorkspace([
  {
    test: {
      name: "node",
      globals: false,
      environment: "node",
      include: [
        "backend/**/*.test.ts",
        "infra/**/*.test.ts",
        "tests/**/*.test.ts",
      ],
      passWithNoTests: true,
    },
  },
  {
    plugins: [react()],
    test: {
      name: "frontend",
      globals: true,
      environment: "jsdom",
      include: ["frontend/**/*.test.tsx"],
      setupFiles: ["./frontend/vitest.setup.ts"],
      passWithNoTests: true,
    },
  },
]);
