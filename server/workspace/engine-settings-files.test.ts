import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { isEngineSettingsFile } from "./engine-settings-files.ts";
import { workspaceDir } from "./workspace.ts";

const BOT = "engine-settings-bot";
const root = workspaceDir(BOT);
beforeAll(() => { mkdirSync(join(root, ".claude"), { recursive: true }); mkdirSync(join(root, "skills"), { recursive: true }); symlinkSync(join(root, ".claude"), join(root, "notes")); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the settings files of an engine", () => {
  it.each([".mcp.json", ".MCP.json", ".claude/settings.json", "./a/../.claude/settings.local.json", ".claude/skills/a/SKILL.md", ".codex/config.toml", ".agents/skills/a/x.md", "skills/a/run.py", "deep/.mcp.json", "elsewhere/SKILL.md", "notes/settings.json"])("%s is one", (path) => {
    expect(isEngineSettingsFile(path, BOT)).toBe(true);
    expect(isEngineSettingsFile(join(root, path), BOT)).toBe(true);
  });
  it.each(["notes.txt", "docs/skills/list.md", "docs/a.md", "claude/settings.json", "mcp.json", "MEMORY.md"])("%s is not", (path) => {
    expect(isEngineSettingsFile(path, BOT)).toBe(false);
  });
  it("this server's own list of tool servers is one, its other files are not", () => {
    expect(isEngineSettingsFile(join(DATA_DIR, "config.json"), BOT)).toBe(true);
    expect(isEngineSettingsFile("../../config.json", BOT)).toBe(true);
    expect(isEngineSettingsFile("/tmp/parcels/config.json", BOT)).toBe(false);
  });
});
