// A real server with a public address: an app's authorization server reads the
// client identity there, and the person's sign-in completes. The public name
// is never dialled: the test sends it as the Host of a request to loopback, as
// the reverse proxy in front of a server does.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOAuthMcp, type FakeOAuthMcp } from "../testing/fake-oauth-mcp-server.ts";
import { freePortBlock } from "../testing/ports.ts";
import { MCP_CLIENT_IDENTITY_PATH } from "./mcp-client-identity.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "index.ts");
const PUBLIC = "https://bots.example.com";
let home: string;
let port: number;
let child: ChildProcess;
let fake: FakeOAuthMcp;
let log = "";

/** A stranger's request, with no credential, under this host name. */
function get(host: string, path: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers: { host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (chunk: string) => { text += chunk; }).on("end", () => resolve({ status: res.statusCode ?? 0, text }));
    }).on("error", reject).end();
  });
}
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json() as any };
};

// Each test has its own server, app and folder.
beforeEach(async () => {
  log = "";
  fake = await startFakeOAuthMcp({
    registration: false,
    clientIdDocument: async (clientId) => {
      const url = new URL(clientId);
      const answer = await get(url.host, url.pathname);
      return answer.status === 200 ? JSON.parse(answer.text) as Record<string, unknown> : null;
    },
  });
  home = mkdtempSync(join(tmpdir(), "sagax-identity-"));
  port = await freePortBlock([0, 1]);
  child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_PUBLIC_URL: PUBLIC, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", (chunk) => { log += chunk; });
  const deadline = Date.now() + 45_000;
  while (!(await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.ok, () => false))) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`server never came up:\n${log.slice(-3000)}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}, 60_000);

afterEach(async () => {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await waitForExit(child);
  }
  await fake?.close();
  if (home) await removeTempDir(home);
});

it("serves the identity under the configured public host only", async () => {
  const served = await get("bots.example.com", MCP_CLIENT_IDENTITY_PATH);
  expect(served.status, log.slice(-2000)).toBe(200);
  expect(JSON.parse(served.text)).toMatchObject({ client_id: `${PUBLIC}${MCP_CLIENT_IDENTITY_PATH}`, redirect_uris: [`${PUBLIC}/api/mcp-oauth/callback`] });
  for (const host of ["other.example.com", `127.0.0.1:${port}`, "bots.example.com:8443"]) {
    const refused = await get(host, MCP_CLIENT_IDENTITY_PATH);
    expect(refused.status).toBe(404);
    expect(refused.text).not.toContain("bots.example.com");
  }
});

it("connects an app that only accepts a published identity", async () => {
  const created = await api("POST", "/api/mcp/servers", { name: "notes", url: fake.mcpUrl });
  expect(created.body.servers).toEqual([expect.objectContaining({ name: "notes", auth: "required", authClient: "dynamic" })]);
  const started = await api("POST", "/api/mcp/servers/notes/oauth/start", {});
  expect(started.body).toMatchObject({ redirectUri: `${PUBLIC}/api/mcp-oauth/callback` });
  const back = await fake.authorize(started.body.authorizationUrl);
  expect(back.origin).toBe(PUBLIC);
  expect((await get(back.host, `${back.pathname}?code=guessed&state=guessed`)).status).toBe(400);
  expect((await get(back.host, back.pathname + back.search)).status).toBe(200);
  expect((await api("GET", "/api/mcp/servers/notes/oauth/status")).body).toMatchObject({ auth: "connected" });
  expect((await get(back.host, back.pathname + back.search)).status).toBe(400);
  expect(log).not.toContain([...fake.validAccess][0]!);
});
