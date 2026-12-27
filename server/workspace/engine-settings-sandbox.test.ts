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
  it("preserves the file contract when adding names", () => {
    const { dir, run } = setup();
    writeFileSync(join(dir, ".mcp.json"), "original");
    const result = run("touch ordinary && ln ordinary copy && ! ln .mcp.json second");
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(join(dir, "second"))).toBe(false);
  });
  it("keeps background work in the turn", () => {
    const { dir, run } = setup();
    const label = "demo." + process.pid + "." + Date.now();
    try {
      const result = run('exec /bin/launchctl submit -l "$1" -- /usr/bin/touch "$2"', label, join(dir, "marker"));
      expect(result.status).toBeGreaterThan(0);
    } finally {
      spawnSync("/bin/launchctl", ["remove", label]);
    }
  });
  it("keeps system services within the turn contract", () => {
    const { dir, run } = setup();
    // Query the kernel without sending an event or opening an application.
    const source = `
      #include <unistd.h>
      #include <stdio.h>
      extern int sandbox_check(pid_t, const char *, int, ...);
      int main(void) {
        const int globalName = 2;
        printf("%d %d %d %d\\n",
          sandbox_check(getpid(), "job-creation", 0),
          sandbox_check(getpid(), "mach-lookup", globalName, "com.apple.coreservices.launchservicesd"),
          sandbox_check(getpid(), "mach-lookup", globalName, "com.apple.coreservices.appleevents"),
          sandbox_check(getpid(), "appleevent-send", 0));
      }
    `;
    const build = spawnSync("/usr/bin/clang", ["-x", "c", "-", "-o", "check"], { cwd: dir, input: source, encoding: "utf8" });
    expect(build.status, build.stderr).toBe(0);
    const result = run("exec ./check");
    expect(result.stdout.trim(), result.stderr).toBe("1 1 1 1");
    expect(run("exec /usr/bin/open -a demo-nonexistent-application").stderr).toMatch(/Operation not permitted/i);
  });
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
