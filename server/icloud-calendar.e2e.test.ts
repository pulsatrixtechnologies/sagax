// Two people of an organization connect their own iCloud calendar (#9803)
// through the real server; one revokes theirs and the other's keeps working.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const posixOnly = describe.skipIf(process.platform === "win32");
const ADA: FakeOidcUser = { sub: "01J9ICADA00000000000000A", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "employee" };
const BEA: FakeOidcUser = { sub: "01J9ICBEA00000000000000B", email: "bea@example.test", name: "Bea", preferred_username: "bea", role: "employee" };
const PASSWORDS: Record<string, string> = { "ada@icloud.test": "aaaa-bbbb-cccc-dddd", "bea@icloud.test": "eeee-ffff-gggg-hhhh" };
const STATE = "/api/me/icloud-calendar";
const CREDENTIALS = "/api/me/icloud-calendar/credentials";

let base = "";
let child: ChildProcess;
let home = "";
let log = "";
let idp: FakeOidcProvider;
let icloud: Server;
const asked: string[] = [];

const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;

async function api(method: string, path: string, cookie?: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function signIn(user: FakeOidcUser): Promise<string> {
  idp.user = { ...user };
  const start = await fetch(`${base}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(start.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  return cookiePair(callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="))!);
}

posixOnly("a person's own iCloud calendar", () => {
  beforeAll(async () => {
    icloud = createServer((req, res) => {
      const [appleId, password] = Buffer.from(String(req.headers.authorization).replace(/^Basic /, ""), "base64").toString("utf8").split(":");
      asked.push(`${req.method} ${req.url} ${appleId}`);
      if (PASSWORDS[appleId!] !== password) return void res.writeHead(401).end();
      if (req.url === "/1000001/principal/") {
        return void res.writeHead(207).end('<multistatus><response><calendar-home-set><href>/home/</href></calendar-home-set></response></multistatus>');
      }
      if (req.url === "/home/") {
        const rows = ["Studio", "Family"].map(name =>
          `<response><href>/home/${name}/</href><propstat><prop><resourcetype><calendar/></resourcetype><displayname>${name}</displayname></prop></propstat></response>`);
        return void res.writeHead(207).end(`<multistatus>${rows.join("")}</multistatus>`);
      }
      res.writeHead(207).end(`<multistatus xmlns="DAV:"><response><propstat><prop><current-user-principal><href>/1000001/principal/</href></current-user-principal></prop></propstat></response></multistatus>`);
    });
    await new Promise<void>((resolve) => icloud.listen(0, "127.0.0.1", resolve));
    idp = await startFakeOidcProvider({ user: ADA });
    idp.directoryPeople = [ADA, BEA].map((user) => idp.personOf(user));
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    home = mkdtempSync(join(tmpdir(), "sagax-icloud-e2e-"));
    mkdirSync(join(home, ".sagax"), { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: base, link_token: idp.linkToken,
    }), { mode: 0o640 });
    child = spawn(process.execPath, ["--import", pathToFileURL(join(SERVER_DIR, "testing", "fake-icloud-hooks.mjs")).href, join(SERVER_DIR, "index.ts")], {
      cwd: join(SERVER_DIR, ".."),
      env: {
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "",
        SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
        SAGAX_IDENTITY: "perspicax", SAGAX_PERSPICAX_ISSUER: idp.issuer, SAGAX_PUBLIC_URL: base,
        SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"), SAGAX_ORG_NAME: "Acme",
        SAGAX_TEST_ICLOUD_PORT: String((icloud.address() as AddressInfo).port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk) => (log += chunk));
    child.stderr!.on("data", (chunk) => (log += chunk));
    const deadline = Date.now() + 40_000;
    while (!(await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2_000) }).then((res) => res.ok, () => false))) {
      if (Date.now() > deadline) throw new Error(`server never came up:\n${log.slice(-4000)}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }, 60_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    await new Promise((resolve) => icloud.close(resolve));
    if (home) await removeTempDir(home);
  });

  it("connects two members, revokes one, and leaves the other working", async () => {
    const [ada, bea] = [await signIn(ADA), await signIn(BEA)];
    expect(await api("GET", STATE, ada)).toEqual({ status: 200, body: { connected: false } });
    expect(await api("PUT", CREDENTIALS, ada, { appleId: "ada@icloud.test", password: "wrong" })).toMatchObject({ status: 400, body: { code: "icloud_refused" } });
    expect(await api("GET", STATE, ada)).toEqual({ status: 200, body: { connected: false } });

    for (const [cookie, appleId] of [[ada, "ada@icloud.test"], [bea, "bea@icloud.test"]] as const) {
      expect(await api("PUT", CREDENTIALS, cookie, { appleId, password: PASSWORDS[appleId] })).toMatchObject({ status: 200, body: { connected: true, appleId } });
    }
    expect(asked).toEqual(["PROPFIND / ada@icloud.test", "PROPFIND / ada@icloud.test", "PROPFIND / bea@icloud.test"]);

    const list = async (cookie: string) => {
      const { connectedAt } = (await api("GET", STATE, cookie)).body;
      return (await api("PUT", CREDENTIALS, cookie, { connectedAt, list: true })).body.calendars;
    };
    const choices = await list(ada);
    expect(choices).toMatchObject([{ name: "Studio", allowed: false }, { name: "Family", allowed: false }]);
    const { connectedAt } = (await api("GET", STATE, ada)).body;
    const id = choices[0].id;
    expect(await api("PUT", CREDENTIALS, ada, { connectedAt, id, allowed: true })).toEqual({ status: 200, body: { id, allowed: true } });
    expect(await list(ada)).toMatchObject([{ allowed: true }, { allowed: false }]);
    expect(await list(bea)).toMatchObject([{ allowed: false }, { allowed: false }]);
    expect((await api("PUT", CREDENTIALS, ada, { connectedAt, id, allowed: false })).status).toBe(200);
    expect(await list(ada)).toMatchObject([{ allowed: false }, { allowed: false }]);

    expect(await api("DELETE", STATE, ada)).toEqual({ status: 200, body: { connected: false } });
    expect(await api("GET", STATE, ada)).toEqual({ status: 200, body: { connected: false } });
    expect(await api("GET", STATE, bea)).toMatchObject({ status: 200, body: { connected: true, appleId: "bea@icloud.test" } });

    // a request with no person changes nothing
    expect((await api("DELETE", STATE)).status).toBeGreaterThanOrEqual(400);
    expect(await api("GET", STATE, bea)).toMatchObject({ body: { connected: true } });
    for (const password of Object.values(PASSWORDS)) expect(log).not.toContain(password);
  }, 60_000);
});
