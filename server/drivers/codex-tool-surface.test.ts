import { expect, it } from "vitest";
import { codexToolSurfaceArgs } from "./codex-tool-surface.ts";

it("omits the Apps catalog from Codex child processes", () => {
  expect(codexToolSurfaceArgs()).toContain("features.apps=false");
});
