// #9646 on a real server: the person makes the link, a script opens the
// remote session with it and no browser, and the same link is then refused.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

import { createRemoteSessionService } from "../remote-support/remote-sessions.ts";
import { TerminalResourceRegistry } from "../terminal-resources/registry.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { hostTimeout } from "../testing/host-timeout.ts";
import { freePortBlock } from "../testing/ports.ts";
import { waitForServerReady } from "../testing/server-ready.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const START_MS = 180_000;
const ID = "ab12cd34ef56";

let child: ChildProcess;
let home = "";
let base = "";
let log = "";
let botId = "";

const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};

async function start(): Promise<void> {
  const port = await freePortBlock([0, 1]);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [join(ROOT, "server", "index.ts")], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_STATIC_DIR: join(home, "static") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk) => (log += chunk));
  child.stderr!.on("data", (chunk) => (log += chunk));
  await waitForServerReady(child, base, () => log, undefined, START_MS);
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "sagax-remote-link-"));
  const data = join(home, ".sagax");
  mkdirSync(data, { recursive: true });
  mkdirSync(join(home, "static"));
  writeFileSync(join(home, "static", "index.html"), "<!doctype html><title>remote session link test</title>");
  await start();
  botId = (await api("POST", "/api/bots", { name: "Wren" })).body.bot.id;
  await waitForExit(child, { signal: "SIGTERM" });
  // an open remote session of this computer's person, as an earlier run left it
  const { principals } = JSON.parse(readFileSync(join(data, "principals.json"), "utf8")) as { principals: { id: string; kind: string }[] };
  const person = principals.find((entry) => entry.kind === "local")!.id;
  const earlier = createRemoteSessionService({
    dataDir: data,
    home: () => join(home, "flow"),
    store: { bot: () => ({ name: "Wren" }), appendMessage: () => ({ id: "card" }), patchMessage: () => {} } as never,
    registry: new TerminalResourceRegistry(),
    sessions: {} as never,
    access: () => ({ organization: false, admin: true, ownsBot: true }),
    owner: () => person,
    run: async () => ({ code: 255, stdout: "", stderr: "" }),
  });
  await earlier.publish({ id: ID, botId, threadId: "thread-1", principalId: person, code: "ABCDEF", os: "linux", elevated: false, endAt: new Date(Date.now() + 3_600_000).toISOString() });
  await start();
}, hostTimeout(2 * START_MS));

afterAll(async () => {
  if (child) await waitForExit(child, { signal: "SIGTERM" });
  if (home) await removeTempDir(home);
});

it("opens the session from the link without a browser, once", async () => {
  const path = `/api/bots/${botId}/remote-sessions/${ID}`;
  const made = await api("POST", `${path}/link`);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const link = new URL(made.body.link);
  expect(link.origin + link.pathname).toBe(base + path);
  const code = link.hash.slice("#code=".length);

  const opened = await api("POST", "/api/auth/pair", { code, remoteSession: true });
  expect(opened.status, JSON.stringify(opened.body)).toBe(200);
  const script = { authorization: `Bearer ${opened.body.token}` };
  expect(await api("GET", link.pathname, undefined, script)).toMatchObject({ status: 200, body: { session: { id: ID, state: "connected" } } });

  const again = await api("POST", "/api/auth/pair", { code, remoteSession: true });
  expect(again.status).toBe(401);
  expect(again.body.token).toBeUndefined();

  for (const other of ["/api/bots", "/api/config", "/api/me/sessions", `/api/bots/${botId}/remote-sessions`]) {
    expect(await api("GET", other, undefined, script), other).toMatchObject({ status: 403, body: { code: "remote_session_scope" } });
  }
  // the person sees it with their sessions, and ends it there
  expect((await api("GET", "/api/me/sessions")).body.sessions).toContainEqual(expect.objectContaining({ id: opened.body.session.id, remoteSession: expect.objectContaining({ id: ID }) }));
  expect((await api("DELETE", `/api/me/sessions/${opened.body.session.id}`)).status).toBe(200);
  expect(await api("GET", link.pathname, undefined, script)).toMatchObject({ status: 401, body: { code: "session_revoked" } });
  expect(log).not.toContain(code);
  expect(log).not.toContain(opened.body.token);
}, hostTimeout(60_000));
