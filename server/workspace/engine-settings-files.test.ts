import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { engineSettingsAt } from "./engine-settings-files.ts";
import { workspaceDir } from "./workspace.ts";

const BOT = "engine-settings-bot";
const root = workspaceDir(BOT);
beforeAll(() => { mkdirSync(join(root, ".claude"), { recursive: true }); mkdirSync(join(root, "skills"), { recursive: true }); symlinkSync(join(root, ".claude"), join(root, "notes")); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the settings files of an engine", () => {
  it.each([".mcp.json", ".MCP.json", ".claude/settings.json", "./a/../.claude/settings.local.json", ".claude/skills/a/SKILL.md", ".claude/hooks/a.sh", ".codex/config.toml", ".codex/rules/default.rules", ".agents/skills/a/x.md", ".config/opencode/opencode.json", ".pi/agent/settings.json", "skills/a/run.py", "deep/.mcp.json", "deep/.claude/settings.json", "notes/settings.json"])("%s is one", (path) => {
    expect(engineSettingsAt(path, BOT)).toBe("file");
    expect(engineSettingsAt(join(root, path), BOT)).toBe("file");
  });
  it.each(["notes.txt", "docs/skills/list.md", "docs/SKILL.md", "docs/a.md", "claude/settings.json", "mcp.json", "MEMORY.md", ".github/workflows/ci.yml", ".github/ISSUE_TEMPLATE/a.md", ".vscode/settings.json", ".env", ".claude/notes.md", ".claude/projects/a/b.jsonl", ".codex/auth.json"])("%s is not", (path) => {
    expect(engineSettingsAt(path, BOT)).toBeNull();
  });
  it("what a skill's work leaves in its folder is not, unless the skill holds it", () => {
    mkdirSync(join(root, "skills/pdf"), { recursive: true });
    writeFileSync(join(root, "skills/pdf/letter.docx"), "");
    for (const path of ["skills/pdf/out.pdf", ".claude/skills/pdf/report.txt"]) expect(engineSettingsAt(path, BOT), path).toBeNull();
    for (const path of ["skills/pdf/letter.docx", "skills/pdf/run.py", "skills/pdf/SKILL.md", "skills/out.pdf"]) expect(engineSettingsAt(path, BOT), path).toBe("file");
  });
  it("an engine's own folder holds them", () => {
    for (const path of [".claude", ".codex", ".config/opencode", "notes"]) expect(engineSettingsAt(path, BOT), path).toBe("folder");
    for (const path of [".github", ".config", ".", ".."]) expect(engineSettingsAt(path, BOT), path).toBeNull();
  });
  it("in the data folder: the engines' homes and the skills kept for others", () => {
    const at = (path: string) => engineSettingsAt(join(DATA_DIR, path), BOT);
    for (const path of ["principals/ada/claude/settings.json", "principals/ada/claude/skills/a/x.md", "org/codex-key/config.toml", "principals/ada/capability-skills/skills/a/run.py", "workspaces/other/skills/a/SKILL.md", "skills-library/a/SKILL.md"]) expect(at(path), path).toBe("file");
    for (const path of ["principals/ada/claude/projects/a.jsonl", "principals/ada/settings.json", "workspaces/other/notes.md", "bots.json"]) expect(at(path), path).toBeNull();
  });
  it("this server's own list of tool servers is one, its other files are not", () => {
    expect(engineSettingsAt(join(DATA_DIR, "config.json"), BOT)).toBe("file");
    expect(engineSettingsAt("../../config.json", BOT)).toBe("file");
    expect(engineSettingsAt("/tmp/parcels/config.json", BOT)).toBeNull();
  });
});
