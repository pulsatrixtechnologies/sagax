import { defineConfig } from "vitest/config";

// Use the same per-file home and teardown as runs from the repository root.
export default defineConfig({
  test: { setupFiles: ["../server/testing/setup.ts"] },
});
