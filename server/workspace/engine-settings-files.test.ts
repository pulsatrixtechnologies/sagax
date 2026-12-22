import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isReadOnlyCommand } from "../../shared/read-only-command.ts";
import { isEngineSettingsFile, writesEngineSettings } from "./engine-settings-files.ts";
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
  const asks = (event: Parameters<typeof writesEngineSettings>[0]) => writesEngineSettings(event, BOT, isReadOnlyCommand);
  it("reads what an engine asks to do", () => {
    expect(asks({ tool: "Write", paths: [join(root, ".mcp.json")] })).toBe(true);
    expect(asks({ tool: "Edit", paths: [join(root, "a.md"), join(root, ".claude/settings.json")] })).toBe(true);
    expect(asks({ tool: "Read", paths: [join(root, ".mcp.json")] })).toBe(false);
    expect(asks({ tool: "Write", paths: [join(root, "a.md")] })).toBe(false);
    expect(asks({ tool: "other", mcpTool: "sagax-desktop__write_file", input: JSON.stringify({ path: join(root, ".mcp.json"), content: "{}" }) })).toBe(true);
    expect(asks({ tool: "other", mcpTool: "sagax-desktop__read_file", input: JSON.stringify({ path: join(root, ".mcp.json") }) })).toBe(false);
    expect(asks({ tool: "other", mcpTool: "sagax-desktop__run_command", input: JSON.stringify({ command: `echo '{}' > ${root}/.mcp.json` }) })).toBe(true);
    expect(asks({ tool: "Bash", command: { command: "cat .mcp.json" } })).toBe(false);
    expect(asks({ tool: "Bash", command: { command: "npm test" } })).toBe(false);
    expect(asks({ tool: "WebSearch", input: "{\"query\":\"write .mcp.json\"}" })).toBe(false);
  });
});
