import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { engineSettingsAt } from "./engine-settings-files.ts";
import { workspaceDir } from "./workspace.ts";

const BOT = "engine-settings-bot";
const root = workspaceDir(BOT);
beforeAll(() => { mkdirSync(join(root, ".claude"), { recursive: true }); mkdirSync(join(root, "skills"), { recursive: true }); symlinkSync(join(root, ".claude"), join(root, "notes")); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the settings files of the bot's own engine", () => {
  const at = (path: string, ground = {}) => engineSettingsAt(path, BOT, ground);
  it.each([".mcp.json", ".MCP.json", "opencode.json", ".claude/settings.json", "./a/../.claude/settings.local.json", ".claude/skills/a/SKILL.md", ".claude/hooks/a.sh", ".codex/config.toml", ".codex/rules/default.rules", ".agents/skills/a/x.md", ".config/opencode/opencode.json", ".pi/agent/settings.json", ".pi/agent/skills/a/run.py", "skills/a/run.py", "notes/settings.json"])("%s is one", (path) => {
    expect(at(path)).toBe("file");
    expect(at(join(root, path))).toBe("file");
  });
  it.each(["notes.txt", "docs/skills/list.md", "docs/SKILL.md", "docs/a.md", "claude/settings.json", "mcp.json", "MEMORY.md", ".github/workflows/ci.yml", ".github/ISSUE_TEMPLATE/a.md", ".vscode/settings.json", ".env", ".claude/notes.md", ".claude/projects/a/b.jsonl", ".codex/auth.json", ".pi/a/b/skills/c/run.py"])("%s is not", (path) => {
    expect(at(path)).toBeNull();
  });
  it("only where that engine starts: its bot's folder, the conversation's, the person's home; never another project's or another bot's", () => {
    const task = join(DATA_DIR, "task-workspaces", BOT, "t1"), project = resolve("/srv/parcels");
    for (const file of [".mcp.json", ".claude/settings.json"]) {
      for (const [folder, ground] of [[homedir(), {}], [task, {}], [project, { projects: [project] }]] as const) expect(at(join(folder, file), ground), folder).toBe("file");
      expect(at(file, { from: project, projects: [project] })).toBe("file");
      for (const folder of [project, "/srv", join(root, "site"), join(homedir(), "code/site"), join(DATA_DIR, "workspaces/other"), join(DATA_DIR, "task-workspaces/other/t1")]) expect(at(join(folder, file)), folder).toBeNull();
    }
  });
  it("what a skill's work leaves in its folder is not, there already or not", () => {
    mkdirSync(join(root, "skills/pdf"), { recursive: true });
    writeFileSync(join(root, "skills/pdf/run.log"), "");
    for (const path of ["skills/pdf/run.log", "skills/pdf/out.pdf", ".claude/skills/pdf/report.txt"]) expect(at(path), path).toBeNull();
    for (const path of ["skills/pdf/run.py", "skills/pdf/SKILL.md", "skills/out.pdf"]) expect(at(path), path).toBe("file");
  });
  it("the folders that hold them", () => {
    for (const path of [".claude", ".codex", ".config/opencode", "notes", "skills", ".claude/skills", ".pi/agent/skills"]) expect(at(path), path).toBe("folder");
    for (const path of [".github", ".config", ".", "..", "docs/skills"]) expect(at(path), path).toBeNull();
  });
  it("in the data folder: the engines' homes, the person's own skills and the list of tool servers; not what is kept for others", () => {
    for (const path of ["config.json", "principals/ada/claude/settings.json", "principals/ada/claude/skills/a/x.md", "org/codex-key/config.toml", "principals/ada/capability-skills/skills/a/run.py"]) expect(at(join(DATA_DIR, path)), path).toBe("file");
    for (const path of ["principals/ada/claude/projects/a.jsonl", "principals/ada/settings.json", "workspaces/other/skills/a/SKILL.md", "skills-library/a/SKILL.md", "bot-plugins/other/plugins/a/skills/b/SKILL.md", "capability-plugins/a/skills/b/SKILL.md", "bots.json"]) expect(at(join(DATA_DIR, path)), path).toBeNull();
    expect(at("../../config.json")).toBe("file");
    expect(at("/tmp/parcels/config.json")).toBeNull();
  });
});
