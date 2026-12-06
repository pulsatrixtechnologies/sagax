// A voice call on a computer that has a Local VM, through the real server,
// the Local VM fixture (testing/group-local-vm-hooks.mjs) and the fake Claude
// CLI. The bot's Works on is Auto, so every turn mounts the desktop's tools
// without claiming it. The call keeps one engine process while the desktop
// stays up, starts a fresh one once the desktop was stopped and started
// again, and never waits for a desktop that still has to come up.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { writeFileAtomic } from "./atomic.ts";
import { freePortBlock } from "./testing/ports.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
let child: ChildProcess;
let fixtureHome = "";
let base = "";
let stateFile = "";
let launchFile = "";
let output = "";

const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
const vmState = (state: Record<string, unknown>) => writeFileAtomic(stateFile, JSON.stringify(state));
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

beforeAll(async () => {
  fixtureHome = mkdtempSync(join(tmpdir(), "omb-call-vm-"));
  stateFile = join(fixtureHome, "vm.json");
  launchFile = join(fixtureHome, "launches.jsonl");
  // The desktop is up when the server starts, so Auto knows this computer has one.
  vmState({ containers: ["shared"], boots: { shared: "boot-1" } });
  const data = join(fixtureHome, "data");
  const ui = join(fixtureHome, "static");
  mkdirSync(data);
  mkdirSync(join(ui, "assets"), { recursive: true });
  writeFileSync(join(ui, "index.html"), "<title>Call beside a Local VM</title>");
  writeFileSync(join(ui, "assets", "test.css"), "body{}");
  const wrapper = join(fixtureHome, "call-claude.mjs");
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
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [
    "--experimental-strip-types",
    "--import", pathToFileURL(join(ROOT, "server/testing/group-local-vm-hooks.mjs")).href,
    join(ROOT, "server/index.ts"),
  ], {
    cwd: ROOT,
    env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1",
      PATH: dirname(process.execPath), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: fixtureHome, USERPROFILE: fixtureHome, SAGAX_DATA_DIR: data,
      APPDATA: join(fixtureHome, "appdata"), LOCALAPPDATA: join(fixtureHome, "localappdata"),
      TEMP: fixtureHome, TMP: fixtureHome, TMPDIR: fixtureHome,
      SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_STATIC_DIR: ui,
      SAGAX_TEST_VM_STATE: stateFile, SAGAX_USER_DATA: join(fixtureHome, "user-data"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk) => { output += chunk; });
  child.stderr!.on("data", (chunk) => { output += chunk; });
  const deadline = Date.now() + 60_000;
  for (;;) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch { /* starting */ }
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`server did not start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}, 90_000);

afterAll(async () => {
  if (stateFile) vmState({ containers: [] });
  await waitForExit(child, { signal: "SIGTERM" });
  if (fixtureHome) await removeTempDir(fixtureHome);
});

/** A bot on Auto with its own conversation, and a live call on it. */
async function call(name: string, callId: string) {
  const bot = (await api("POST", "/api/bots", { name })).bot;
  await api("PATCH", `/api/bots/${bot.id}`, { computer: null, browser: false });
  const thread = bot.threadId as string;
  const replies = async () => ((await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[])
    .filter((message) => message.role === "bot" && message.turnTerminal);
  let said = 0;
  const say = async () => {
    said += 1;
    await api("POST", `/api/bots/${bot.id}/messages`, { threadId: thread, text: `question ${said}`,
      sendId: `${callId}-send-${said}`, voiceCall: { callId, utteranceId: `${callId}-utt-${said}` } });
    await expect.poll(async () => (await replies()).length, { timeout: 20_000 }).toBe(said);
  };
  const state = (value: "start" | "end") => api("POST", `/api/bots/${bot.id}/voice/call`, { threadId: thread, callId, state: value });
  return { bot, say, state };
}

it("keeps one engine for a call while the Local VM stays up, and starts a fresh one after the desktop restarted", async () => {
  const from = launches().length;
  const t = await call("Quasar", "call-desktop-up-1");
  await t.state("start");
  for (let turn = 0; turn < 3; turn++) await t.say();
  // accepting the call started the engine with the desktop's tools; every turn took that process
  expect(launches().slice(from)).toEqual([{ computer: true, boot: "boot-1" }]);
  expect(output).not.toMatch(/relaunch: spawn contract changed/);

  // The desktop is stopped and started again: the bridge the kept engine
  // holds died with the old boot, so the next turn starts a fresh engine.
  await api("POST", "/api/local-computer/stop", {});
  await api("POST", "/api/local-computer/start", {});
  const boot = readState().boots.shared as string;
  expect(boot).not.toBe("boot-1");
  await t.say();
  expect(launches().slice(from)).toEqual([{ computer: true, boot: "boot-1" }, { computer: true, boot }]);
  await t.state("end");
  await api("DELETE", `/api/bots/${t.bot.id}`);
}, 120_000);

it("answers on a call while a stopped Local VM is still coming up, then mounts it", async () => {
  await api("POST", "/api/local-computer/stop", {});
  // the desktop takes its time to start
  vmState({ ...readState(), holdStart: true, actions: [] });
  const from = launches().length;
  const t = await call("Nimbus", "call-desktop-down-1");
  await t.state("start");
  await t.say();
  // answered with the desktop still down: nothing waited for it
  expect(readState().holdStart).toBe(true);
  expect(readState().stopped).toContain("shared");
  expect(launches().slice(from).every((launch) => !launch.computer)).toBe(true);

  // it comes up beside the call, and the next turn has its tools
  vmState({ ...readState(), holdStart: false });
  await expect.poll(() => readState().actions, { timeout: 20_000 }).toEqual([{ action: "start", target: "shared" }]);
  await expect.poll(async () => (await api("GET", "/api/local-computer")).ready, { timeout: 20_000 }).toBe(true);
  await t.say();
  expect(launches().at(-1)).toEqual({ computer: true, boot: readState().boots.shared });
  await t.state("end");
  await api("DELETE", `/api/bots/${t.bot.id}`);
}, 120_000);
