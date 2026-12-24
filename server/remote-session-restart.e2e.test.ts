// #9912: a remote session comes back after a real restart, and a session that
// was revoked stays closed. No Windows machine is reachable from here, so the
// restartable process is the gateway server itself: a real child process
// (server/testing/remote-restart-harness.ts, the real service and routes on a
// real port) is SIGKILLed mid-session and started again on the same data
// folder; the session row, its tunnel and its stream must come back from
// disk. What stays unproven without a real computer: the helper on the
// Windows machine reconnecting by itself inside the viewer's 130 s window.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

import { waitForExit } from "./testing/cleanup.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const HARNESS = join(SERVER_DIR, "testing", "remote-restart-harness.ts");
const dirs: string[] = [];
// A test that fails mid-way never reaches its own kill: the child of the
// last start always ends here, so a red run leaves no process behind.
let current: ChildProcess | null = null;
afterAll(async () => {
  current?.kill("SIGKILL");
  if (current) await waitForExit(current);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function startHarness(env: Record<string, string>): Promise<{ child: ChildProcess; base: string; port: number }> {
  const child = spawn(process.execPath, [HARNESS], {
    cwd: join(SERVER_DIR, ".."),
    env: { PATH: process.env.PATH ?? "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  current = child;
  let log = "";
  child.stdout!.on("data", (chunk) => { log += chunk; });
  child.stderr!.on("data", (chunk) => { log += chunk; });
  const deadline = Date.now() + 20_000;
  for (;;) {
    const match = /READY (\d+)/.exec(log);
    if (match) return { child, base: `http://127.0.0.1:${match[1]}`, port: Number(match[1]) };
    if (Date.now() > deadline) throw new Error(`the harness never came up:\n${log}`);
    await sleep(100);
  }
}

async function status(base: string, id: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}/api/bots/bot/remote-sessions/${id}`, { headers: { "x-remote-resume": "1" } });
  return res.json() as Promise<Record<string, unknown>>;
}

/** Open the control socket and collect frames until `count` arrive, the
 * socket closes, or the time runs out. Text messages come back too. */
function collectFrames(port: number, id: string, count: number, timeoutMs = 8000) {
  return new Promise<{ frames: number; texts: string[]; timedOut: boolean }>((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/bots/bot/remote-sessions/${id}/control`);
    socket.binaryType = "arraybuffer";
    let frames = 0;
    const texts: string[] = [];
    const done = (timedOut: boolean) => { resolve({ frames, texts, timedOut }); socket.close(); };
    const timer = setTimeout(() => done(true), timeoutMs);
    socket.onmessage = (event) => {
      if (typeof event.data === "string") { texts.push(event.data); return; }
      frames += 1;
      if (frames >= count) { clearTimeout(timer); done(false); }
    };
    socket.onclose = () => { clearTimeout(timer); done(false); };
    socket.onerror = () => { clearTimeout(timer); done(false); };
  });
}

it("comes back after the server process really restarts, mid-session", async () => {
  const home = mkdtempSync(join(tmpdir(), "restart-home-"));
  const dataDir = mkdtempSync(join(tmpdir(), "restart-data-"));
  dirs.push(home, dataDir);
  const id = "ab12cd34ef56";

  let running = await startHarness({ SAGAX_RESTART_DATA: dataDir, SAGAX_RESTART_HOME: home, SAGAX_RESTART_PUBLISH: id });
  // the session is live: the status knows it and frames stream
  expect((await status(running.base, id)).session).toMatchObject({ id, state: "connected" });
  const first = await collectFrames(running.port, id, 2);
  expect(first.frames).toBeGreaterThanOrEqual(2);

  // a real crash, mid-session: the process dies with the socket open
  const crashedAt = Date.now();
  running.child.kill("SIGKILL");
  await waitForExit(running.child);
  expect(existsSync(join(dataDir, "remote-sessions.json"))).toBe(true);

  // the same server, started again on the same data folder
  running = await startHarness({ SAGAX_RESTART_DATA: dataDir, SAGAX_RESTART_HOME: home });
  const after = await status(running.base, id);
  expect(after.session).toMatchObject({ id, state: "connected" });
  const second = await collectFrames(running.port, id, 2);
  expect(second.frames).toBeGreaterThanOrEqual(2);
  const recoveredMs = Date.now() - crashedAt;
  console.log(`#9912: the session came back ${recoveredMs} ms after the crash (status + first frames)`);
  running.child.kill("SIGKILL");
  await waitForExit(running.child);
});

it("stays closed after the restart when the session was revoked", async () => {
  const home = mkdtempSync(join(tmpdir(), "restart-home-"));
  const dataDir = mkdtempSync(join(tmpdir(), "restart-data-"));
  dirs.push(home, dataDir);
  const id = "fe21dc98765a";

  let running = await startHarness({ SAGAX_RESTART_DATA: dataDir, SAGAX_RESTART_HOME: home, SAGAX_RESTART_PUBLISH: id });
  const closed = await fetch(`${running.base}/api/bots/bot/remote-sessions/${id}/close`, { method: "POST" });
  expect(closed.status).toBe(200);
  running.child.kill("SIGKILL");
  await waitForExit(running.child);

  running = await startHarness({ SAGAX_RESTART_DATA: dataDir, SAGAX_RESTART_HOME: home, SAGAX_RESTART_GATEWAY: "connected" });
  expect(await status(running.base, id)).toEqual({ session: null, closed: true });
  // no control stream opens on a revoked session, even with a live gateway
  const frames = await collectFrames(running.port, id, 1, 3000);
  expect(frames.frames).toBe(0);
  expect(frames.texts.join("")).toContain("error");
  running.child.kill("SIGKILL");
  await waitForExit(running.child);
});