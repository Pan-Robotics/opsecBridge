import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["test/unit/**/*.test.ts"] } },
      { test: { name: "ui", include: ["test/ui/**/*.test.tsx"], environment: "jsdom", testTimeout: 20_000 } },
      { test: { name: "fork", include: ["test/fork/**/*.fork.test.ts"], testTimeout: 300_000, hookTimeout: 300_000 } },
    ],
  },
});
