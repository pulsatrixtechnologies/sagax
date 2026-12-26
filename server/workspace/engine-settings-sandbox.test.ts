import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { settingsSandbox } from "./engine-settings-sandbox.ts";

describe.skipIf(process.platform !== "darwin")("confined engine descendants on macOS", () => {
  const scratch: string[] = [];
  afterEach(() => { for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'settings (demo)+[a]"-'));
    scratch.push(dir);
    const cwd = join(dir, "project/sub");
    mkdirSync(cwd, { recursive: true });
    mkdirSync(join(dir, "project/.git"));
    const profile = (flags: { asksEach?: true; guestConfined?: true }) => settingsSandbox({ botId: "demo", cwd, ...flags },
      { CODEX_HOME: join(dir, "private") },
      { data: dir, home: dir, workspaces: join(dir, "workspaces"), tasks: join(dir, "task-workspaces") });
    const run = (command: string, ...args: string[]) => spawnSync("/usr/bin/sandbox-exec",
      ["-p", profile({ asksEach: true })!, "/bin/sh", "-c", command, "test", ...args], { cwd: dir, encoding: "utf8", timeout: 10_000 });
    return { dir, profile, run };
  };
  it("denies creation by place, preserves reads, outputs and unrelated projects", () => {
    const { dir, profile, run } = setup();
    expect(profile({})).toBeUndefined();
    expect(profile({ guestConfined: true })).toBe(profile({ asksEach: true }));
    const blocked = [
      ".mcp.json", ".CLAUDE/settings.local.json", ".config/opencode/opencode.jsonc", ".codex/rules/default.rules",
      "private/config.toml", "config.json", "org/demo/hooks/start.sh", "principals/ada/claude-key/settings.json",
      "principals/ada/capability-skills/skills/a/SKILL.md", "engine-policies/demo/plugins/a/plugin.json",
      "task-workspaces/demo/other/.claude.json", "workspaces/demo/skills/a/run.py", "workspaces/demo/.pi/agent/skills/a/run.py",
      "project/.mcp.json", "project/sub/.claude/settings.json",
    ];
    const allowed = ["notes.txt", "docs/.mcp.json", "workspaces/other/.mcp.json", ".codex/auth.json", ".claude/projects/a.jsonl",
      "workspaces/demo/skills/a/run.log", "project/sub/docs/settings.json"];
    for (const path of [...blocked, ...allowed]) mkdirSync(dirname(join(dir, path)), { recursive: true });
    const result = run('for path do (echo ok > "$path") && echo "$path"; done', ...blocked, ...allowed);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split("\n")).toEqual(allowed);
    for (const path of blocked) expect(existsSync(join(dir, path)), path).toBe(false);
  });
  it("lets an engine open its state database and remove its rollback journal", () => {
    const { dir, run } = setup();
    mkdirSync(join(dir, ".codex"));
    const result = run('exec "$1" --input-type=module -e "$2"', process.execPath, `
      import { DatabaseSync } from "node:sqlite";
      const db = new DatabaseSync(".codex/state.sqlite");
      db.exec("CREATE TABLE turns (id INTEGER PRIMARY KEY)");
      db.close();
    `);
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(join(dir, ".codex/state.sqlite-journal"))).toBe(false);
  });
  it("keeps a file readable through an alias and refuses truncation, unlink, replacement and moving its folder", () => {
    const { dir, run } = setup();
    mkdirSync(join(dir, ".claude"));
    writeFileSync(join(dir, ".claude/settings.json"), "original");
    symlinkSync(".claude/settings.json", join(dir, "alias"));
    const result = run('p=.claude/settings.json; (echo bad > alias); echo bad > other; /bin/mv -f other "$p"; /bin/rm -f "$p"; /bin/mv .claude moved; /bin/cat alias');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("original");
  });
  it("a child still cannot append after its parent exits and the person edits the file", async () => {
    const { dir, run } = setup();
    const result = run(`
      (for i in {1..100}; do
        if test -e ready; then (echo bad >> .mcp.json); echo done > done; exit; fi
        /bin/sleep 0.05
      done) </dev/null >/dev/null 2>&1 &
      echo $!
    `);
    expect(result.status, result.stderr).toBe(0);
    const pid = Number(result.stdout.trim());
    expect(pid).toBeGreaterThan(1);
    try {
      writeFileSync(join(dir, ".mcp.json"), "person");
      writeFileSync(join(dir, "ready"), "");
      await expect.poll(() => existsSync(join(dir, "done")), { timeout: 8000 }).toBe(true);
      expect(readFileSync(join(dir, ".mcp.json"), "utf8")).toBe("person");
    } finally {
      if (!existsSync(join(dir, "done"))) try { process.kill(pid, "SIGTERM"); } catch { /* already exited */ }
    }
  });
});
