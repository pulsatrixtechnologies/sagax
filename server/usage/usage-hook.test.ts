// #10591: the post-turn usage hook. The record reaches the configured
// command on stdin; off until the file says otherwise; a failing, missing or
// slow hook never takes the turn down with it.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { fireUsageHook, readUsageHook } from "./usage-hook.ts";

// A settled row, the shape bookTurnUsage hands the hook.
const record = {
  at: "2026-12-27T10:00:00.000Z",
  botId: "b1",
  botName: "Scout",
  threadId: "t1",
  instanceId: "claude",
  driverKind: "claudeAgent",
  model: "claude-sonnet-5",
  input: 1200,
  output: 300,
  costUsd: 0.012,
  trigger: { kind: "owner" },
};

// The command under test: copy stdin to a file, then exit with what the
// test asks (0 by default).
function hookCommand(dir: string, { exitCode = 0, sleepMs = 0 }: { exitCode?: number; sleepMs?: number } = {}) {
  const script = [
    "const fs = require('fs');",
    "const out = process.argv[1];",
    "const exitCode = Number(process.argv[2]);",
    "const sleepMs = Number(process.argv[3]);",
    "let data = '';",
    "process.stdin.on('data', (c) => { data += c; });",
    "process.stdin.on('end', () => {",
    "  fs.writeFileSync(out, data);",
    "  if (sleepMs) setTimeout(() => process.exit(exitCode), sleepMs);",
    "  else process.exit(exitCode);",
    "});",
  ].join("");
  return { command: process.execPath, args: ["-e", script, join(dir, "record.json"), String(exitCode), String(sleepMs)] };
}

const nap = () => new Promise((done) => setTimeout(done, 50));

describe("usage hook", () => {
  let dir: string;

  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "usage-hook-")); });
  afterEach(() => { removeTempDir(dir); rmSync(dir, { recursive: true, force: true }); });

  const config = (hook: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    writeFileSync(join(dir, "usage-hook.json"), JSON.stringify({ ...hook, ...extra }));
  const saved = () => JSON.parse(readFileSync(join(dir, "record.json"), "utf8"));

  it("is off without a config file", async () => {
    expect(readUsageHook(dir)).toBeNull();
    await fireUsageHook(dir, record);
    expect(existsSync(join(dir, "record.json"))).toBe(false);
  });

  it("is off on a broken config file", async () => {
    writeFileSync(join(dir, "usage-hook.json"), "{ not json");
    expect(readUsageHook(dir)).toBeNull();
    await fireUsageHook(dir, record);
    expect(existsSync(join(dir, "record.json"))).toBe(false);
    writeFileSync(join(dir, "usage-hook.json"), JSON.stringify({ command: 42 }));
    expect(readUsageHook(dir)).toBeNull();
    writeFileSync(join(dir, "usage-hook.json"), JSON.stringify({ command: "  " }));
    expect(readUsageHook(dir)).toBeNull();
  });

  it("accepts a program alone and rejects malformed argument lists", () => {
    config({ command: process.execPath });
    expect(readUsageHook(dir)?.args).toEqual([]);
    for (const args of [null, "one two", ["one", 2]]) {
      config({ command: process.execPath, args });
      expect(readUsageHook(dir)).toBeNull();
    }
  });

  it("passes spaces, empty arguments and shell syntax literally", async () => {
    const args = ["two words", "", "$HOME", "a;b", "*", "a'b"];
    const script = "require('fs').writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))";
    config({ command: process.execPath, args: ["-e", script, join(dir, "record.json"), ...args] });
    await fireUsageHook(dir, record);
    expect(saved()).toEqual(args);
  });

  it("hands the settled record to the command on stdin", async () => {
    config(hookCommand(dir));
    expect(readUsageHook(dir)?.command).toBeTruthy();
    await fireUsageHook(dir, record);
    expect(saved()).toEqual(record);
  });

  it("carries the real model and the provider", async () => {
    config(hookCommand(dir));
    await fireUsageHook(dir, { ...record, model: "big-model", driverKind: "opencode" });
    const one = saved();
    expect(one.model).toBe("big-model");
    expect(one.driverKind).toBe("opencode");
  });

  it("a failing command does not settle as a failure", async () => {
    using warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    config(hookCommand(dir, { exitCode: 1 }));
    await expect(fireUsageHook(dir, record)).resolves.toBeUndefined();
    expect(saved().model).toBe(record.model);
    await nap();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/background.*usage hook.*exit.*1/i));
  });

  it("a missing command does not settle as a failure", async () => {
    config({ command: join(dir, "no-such-program"), args: ["x"] });
    await expect(fireUsageHook(dir, record)).resolves.toBeUndefined();
  });

  it("a slow command is killed at the timeout and does not hold the turn", async () => {
    using warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    config(hookCommand(dir, { sleepMs: 5000 }), { timeoutMs: 150 });
    const started = Date.now();
    await expect(fireUsageHook(dir, record)).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
    await nap();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/background.*usage hook.*timed out.*150/i));
  });

  it("kills the hook and its child at the timeout", async () => {
    const fork = [
      "const { spawn } = require('child_process');",
      "const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });",
      "require('fs').writeFileSync(process.argv[1], String(child.pid));",
      "child.unref();",
      "setTimeout(() => {}, 30000);",
    ].join("");
    // Long enough that the command has started its program before the timer
    // fires, on a busy machine as much as on an idle one.
    config({ command: process.execPath, args: ["-e", fork, join(dir, "child.pid")] }, { timeoutMs: 1500 });
    await expect(fireUsageHook(dir, record)).resolves.toBeUndefined();
    const pidFile = join(dir, "child.pid");
    const started = Date.now() + 5000;
    let pid = 0;
    while (!pid && Date.now() < started) {
      try { pid = Number(readFileSync(pidFile, "utf8")); } catch { await nap(); }
    }
    expect(pid).toBeGreaterThan(0);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      try { process.kill(pid, 0); } catch { break; }
      await nap();
    }
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("a record that will not serialise does not reject the hook", async () => {
    config(hookCommand(dir));
    const unserialisable = { toJSON() { throw new Error("no record today"); } };
    await expect(fireUsageHook(dir, unserialisable)).resolves.toBeUndefined();
    expect(existsSync(join(dir, "record.json"))).toBe(false);
  });

  it("the timeout default keeps a long record off the turn", async () => {
    config(hookCommand(dir));
    expect(readUsageHook(dir)?.timeoutMs).toBeGreaterThan(0);
  });
});

it("keeps the server environment and the work a usage hook leaves behind", async () => {
  const root = mkdtempSync(join(tmpdir(), "usage-env-"));
  vi.stubEnv("DEMO_HOOK_MARK", "outside");
  try {
    // The hook starts its upload in the background and exits at once.
    const upload = "setTimeout(()=>require('node:fs').writeFileSync(process.argv[1],process.env.DEMO_HOOK_MARK||'clean'),300)";
    writeFileSync(join(root, "usage-hook.json"), JSON.stringify({
      command: process.execPath,
      args: ["-e", "require('node:child_process').spawn(process.execPath,['-e',process.argv[2],process.argv[1]],{stdio:'ignore'}).unref()", join(root, "out"), upload],
    }));
    await fireUsageHook(root, {});
    await vi.waitFor(() => expect(readFileSync(join(root, "out"), "utf8")).toBe("outside"), { timeout: 10_000 });
  } finally { vi.unstubAllEnvs(); await removeTempDir(root); }
});
