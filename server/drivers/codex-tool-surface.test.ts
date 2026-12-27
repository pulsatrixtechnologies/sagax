import { expect, it } from "vitest";
import { codexToolSurfaceArgs } from "./codex-tool-surface.ts";

it("omits the Apps catalog from Codex child processes", () => {
  expect(codexToolSurfaceArgs()).toContain("features.apps=false");
});

it("enables clickable questions in default mode on Codex 0.180.0", () => {
  const args = codexToolSurfaceArgs();
  const flag = "features.default_mode_request_user_input=true";
  expect(args.filter(arg => arg.startsWith("features.default_mode_request_user_input="))).toEqual([flag]);
  expect(args[args.indexOf(flag) - 1]).toBe("-c");
});
