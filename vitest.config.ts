import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    // Every PGlite suite applies the real migrations in a hook. Under a full
    // parallel run on a loaded or low-core machine that can outlast Vitest's
    // default 30 s hook timeout and fail tests that pass on their own
    // (`tests/publishing-repo.test.ts` did exactly that). The suites that set
    // up a database pass the same 60 s explicitly, because a per-hook timeout
    // wins over this one; it is the default for every other hook. 60 s is
    // headroom, not a target: a hook still hanging after it is a real problem.
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
