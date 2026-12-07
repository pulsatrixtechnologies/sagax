// A voice call on a computer that has a Local VM, through the real server,
// the Local VM fixture (testing/group-local-vm-hooks.mjs) and the fake Claude
// CLI. The bot's Works on is Auto, so every turn mounts the desktop's tools
// without claiming it. The call keeps one engine process while the desktop
// stays up, starts a fresh one once the desktop was stopped and started
// again, and never waits for a desktop that still has to come up. A written
// message does not wait for it either.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { writeFileAtomic } from "./atomic.ts";
import { freePortBlock } from "./testing/ports.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** One server, its own data folder and its own Local VM state. `vm` is the
 * desktop's state when the server starts: Auto knows a desktop it saw then. */
async function fixture(vm: Record<string, unknown>) {
  const home = mkdtempSync(join(tmpdir(), "omb-call-vm-"));
  const stateFile = join(home, "vm.json");
  const launchFile = join(home, "launches.jsonl");
  let output = "";
  const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
  const vmState = (state: Record<string, unknown>) => writeFileAtomic(stateFile, JSON.stringify(state));
  vmState(vm);
  const data = join(home, "data");
  const ui = join(home, "static");
  mkdirSync(data);
  mkdirSync(join(ui, "assets"), { recursive: true });
  writeFileSync(join(ui, "index.html"), "<title>Call beside a Local VM</title>");
  writeFileSync(join(ui, "assets", "test.css"), "body{}");
  const wrapper = join(home, "call-claude.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    'import { appendFileSync, readFileSync } from "node:fs";',
    // a turn process (not the version and sign-in probes) notes its desktop mount
    'const at = process.argv.indexOf("--mcp-config");',
    'if (process.argv.includes("--input-format")) {',
    '  const computer = at < 0 ? undefined : JSON.parse(readFileSync(process.argv[at + 1], "utf8")).mcpServers?.computer;',
    `  appendFileSync(${JSON.stringify(launchFile)}, JSON.stringify({ computer: Boolean(computer), boot: computer?.env?.SAGAX_COMPUTER_BOOT ?? null }) + "\\n");`,
    "}",
    'process.stdin.on("end", () => process.exit(0));',
    `await import(${JSON.stringify(pathToFileURL(join(ROOT, "server/testing/fake-claude-cli.ts")).href)});`,
  ].join("\n"), { mode: 0o700 });
  writeFileSync(join(data, "config.json"), JSON.stringify({ instances: { claude: { driver: "claudeAgent", config: { cli: wrapper } } } }));
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(process.execPath, [
    "--experimental-strip-types",
    "--import", pathToFileURL(join(ROOT, "server/testing/group-local-vm-hooks.mjs")).href,
    join(ROOT, "server/index.ts"),
  ], {
    cwd: ROOT,
    env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1",
      PATH: dirname(process.execPath), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home, USERPROFILE: home, SAGAX_DATA_DIR: data,
      APPDATA: join(home, "appdata"), LOCALAPPDATA: join(home, "localappdata"),
      TEMP: home, TMP: home, TMPDIR: home,
      SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_STATIC_DIR: ui,
      SAGAX_TEST_VM_STATE: stateFile, SAGAX_USER_DATA: join(home, "user-data"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk) => { output += chunk; });
  child.stderr!.on("data", (chunk) => { output += chunk; });
  const close = async () => {
    await waitForExit(child, { signal: "SIGTERM" });
    await removeTempDir(home);
  };
  const deadline = Date.now() + 60_000;
  for (;;) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch { /* starting */ }
    if (Date.now() > deadline || child.exitCode !== null) {
      await close();
      throw new Error(`server did not start:\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000) });
    const result = await response.json() as any;
    expect(response.ok, `${method} ${path}: ${JSON.stringify(result)}`).toBe(true);
    return result;
  };
  /** One line per engine process started for a turn: whether the desktop's
   * tools were mounted, and the boot they were mounted for. */
  const launches = () => (existsSync(launchFile) ? readFileSync(launchFile, "utf8").trim().split("\n").filter(Boolean)
    .map((line) => JSON.parse(line) as { computer: boolean; boot: string | null }) : []);
  /** A bot on Auto with its own conversation, and a live call on it
   * (`live` false: the same lines, written in the chat). */
  const call = async (name: string, callId: string, live = true) => {
    const bot = (await api("POST", "/api/bots", { name })).bot;
    await api("PATCH", `/api/bots/${bot.id}`, { computer: null, browser: false });
    const thread = bot.threadId as string;
    const replies = async () => ((await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[])
      .filter((message) => message.role === "bot" && message.turnTerminal);
    let said = 0;
    const say = async () => {
      said += 1;
      await api("POST", `/api/bots/${bot.id}/messages`, { threadId: thread, text: `question ${said}`,
        sendId: `${callId}-send-${said}`, ...(live ? { voiceCall: { callId, utteranceId: `${callId}-utt-${said}` } } : {}) });
      await expect.poll(async () => (await replies()).length, { timeout: 20_000 }).toBe(said);
    };
    if (live) await api("POST", `/api/bots/${bot.id}/voice/call`, { threadId: thread, callId, state: "start" });
    return { say };
  };
  return { api, call, launches, readState, vmState, log: () => output, close };
}

it("keeps one engine for a call while the Local VM stays up, and starts a fresh one after the desktop restarted", async () => {
  const t = await fixture({ containers: ["shared"], boots: { shared: "boot-1" } });
  try {
    const line = await t.call("Quasar", "call-desktop-up-1");
    for (let turn = 0; turn < 3; turn++) await line.say();
    // accepting the call started the engine with the desktop's tools; every turn took that process
    expect(t.launches()).toEqual([{ computer: true, boot: "boot-1" }]);
    expect(t.log()).not.toMatch(/relaunch: spawn contract changed/);

    // The desktop is stopped and started again: the bridge the kept engine
    // holds died with the old boot, so the next turn starts a fresh engine.
    await t.api("POST", "/api/local-computer/stop", {});
    await t.api("POST", "/api/local-computer/start", {});
    const boot = t.readState().boots.shared as string;
    expect(boot).not.toBe("boot-1");
    await line.say();
    expect(t.launches()).toEqual([{ computer: true, boot: "boot-1" }, { computer: true, boot }]);
  } finally {
    await t.close();
  }
}, 120_000);

it("answers on a call while a stopped Local VM is still coming up, then mounts it", async () => {
  // the desktop exists, is stopped, and takes its time to start
  const t = await fixture({ containers: ["shared"], stopped: ["shared"], stoppedAt: "2026-01-01T10:00:00Z", boots: {}, holdStart: true });
  try {
    const line = await t.call("Nimbus", "call-desktop-down-1");
    await line.say();
    // answered with the desktop still down: nothing waited for it
    expect(t.readState().holdStart).toBe(true);
    expect(t.readState().stopped).toContain("shared");
    expect(t.launches().length).toBeGreaterThan(0);
    expect(t.launches().every((launch) => !launch.computer)).toBe(true);

    // it comes up beside the call, and the next turn has its tools
    t.vmState({ ...t.readState(), holdStart: false });
    await expect.poll(() => t.readState().actions, { timeout: 20_000 }).toEqual([{ action: "start", target: "shared" }]);
    await expect.poll(async () => (await t.api("GET", "/api/local-computer")).ready, { timeout: 20_000 }).toBe(true);
    await line.say();
    expect(t.launches().at(-1)).toEqual({ computer: true, boot: t.readState().boots.shared });
  } finally {
    await t.close();
  }
}, 120_000);

it("answers a written message while a stopped Local VM is still coming up, then mounts it", async () => {
  const t = await fixture({ containers: ["shared"], stopped: ["shared"], stoppedAt: "2026-01-01T10:00:00Z", boots: {}, holdStart: true });
  try {
    const chat = await t.call("Zephyr", "chat-desktop-down-1", false);
    await chat.say();
    // answered with the desktop still down: nothing waited for it
    expect(t.readState().holdStart).toBe(true);
    expect(t.readState().stopped).toContain("shared");
    expect(t.launches().length).toBeGreaterThan(0);
    expect(t.launches().every((launch) => !launch.computer)).toBe(true);

    // it comes up beside the chat, and the next message has its tools
    t.vmState({ ...t.readState(), holdStart: false });
    await expect.poll(() => t.readState().actions, { timeout: 20_000 }).toEqual([{ action: "start", target: "shared" }]);
    await expect.poll(async () => (await t.api("GET", "/api/local-computer")).ready, { timeout: 20_000 }).toBe(true);
    await chat.say();
    expect(t.launches().at(-1)).toEqual({ computer: true, boot: t.readState().boots.shared });
  } finally {
    await t.close();
  }
}, 120_000);
