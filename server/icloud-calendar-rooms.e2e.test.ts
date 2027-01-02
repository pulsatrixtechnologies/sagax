// What a person's iCloud calendar says stays out of a room other people read,
// whichever way the work came through it (#9806), and a room with only the
// person works on a personal server too. Real server, fake iCloud.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const posixOnly = describe.skipIf(process.platform === "win32");
const ADA: FakeOidcUser = { sub: "01J9ICADA00000000000000A", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "employee" };
const BEA: FakeOidcUser = { sub: "01J9ICBEA00000000000000B", email: "bea@example.test", name: "Bea", preferred_username: "bea", role: "employee" };
const SECRET = "EVENT-OF-ADA";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const agents = (tool: string, when: string, args: Record<string, unknown>, unless: string[] = [SECRET, "CALREAD"]) => ({ server: "agents", tool, when, unless, arguments: args });
const READ = { connector: "iCloud Calendar", tool: "list_events", arguments: { from: "2026-03-05", to: "2026-03-12" } };
/** The bots' scripted calls. A marker in the message picks one. */
const calls = (peer = "", relay = "", desk = "") => [
  agents("call_connector", "CALREAD", READ, [SECRET]),
  // the second call of a CALREAD SLOW turn keeps it running after its read
  agents("connectors", "SLOW", {}, [SECRET]),
  agents("send_to_bot", "SENDONE", { bot_id: peer, title: "Work", message: "CALREAD please", reply: "none" }),
  agents("send_to_bot", "SENDBACK", { bot_id: peer, title: "Work", message: "CALREAD please", reply: "resume" }),
  agents("send_to_bot", "SENDLATE", { bot_id: relay, title: "Work", message: "CALREAD SLOW please", reply: "none" }),
  agents("coordinate_bots", "CONSULT", { bot_ids: ["Peer"], message: "CALREAD please", thread: "new" }),
  // work in a room of hers alone, whose result comes back to the room that asked
  agents("coordinate_bots", "WORK", { bot_ids: [peer], group_id: desk, message: "CALREAD please" }),
  agents("send_to_bot", "TWOHOPS", { bot_id: relay, title: "Relay", message: "CONSULT please", reply: "none" }),
];

interface World { base: string; ada?: string; bea?: string; reads: () => number; stop: () => Promise<void>; teammates: (peer: string, relay: string, desk: string) => Promise<void> }
let world: World | undefined;
afterEach(async () => { await world?.stop(); world = undefined; });

const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;
async function api(method: string, path: string, cookie?: string, body?: unknown): Promise<{ status: number; body: any; text: string }> {
  const { base } = world!;
  const res = await fetch(`${base}${path}`, {
    method, headers: { origin: base, ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text };
}

async function signIn(idp: FakeOidcProvider, base: string, user: FakeOidcUser): Promise<string> {
  idp.user = { ...user };
  const start = await fetch(`${base}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(start.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  return cookiePair(callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="))!);
}

async function startWorld(organization: boolean): Promise<void> {
  let reports = 0;
  const icloud: Server = createServer((req, res) => {
    if (req.method === "REPORT") {
      reports += 1;
      return void res.writeHead(207).end(`<multistatus><response><calendar-data>BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTART:20260306T090000\nSUMMARY:${SECRET}\nEND:VEVENT\nEND:VCALENDAR</calendar-data></response></multistatus>`);
    }
    if (req.url === "/p/") return void res.writeHead(207).end("<multistatus><response><calendar-home-set><href>/home/</href></calendar-home-set></response></multistatus>");
    if (req.url === "/home/") return void res.writeHead(207).end("<multistatus><response><href>/home/Studio/</href><propstat><prop><resourcetype><calendar/></resourcetype><displayname>Studio</displayname></prop></propstat></response></multistatus>");
    res.writeHead(207).end("<multistatus><response><current-user-principal><href>/p/</href></current-user-principal></response></multistatus>");
  });
  await new Promise<void>((resolve) => icloud.listen(0, "127.0.0.1", resolve));
  const idp = organization ? await startFakeOidcProvider({ user: ADA }) : undefined;
  if (idp) idp.directoryPeople = [ADA, BEA].map((user) => idp.personOf(user));
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), "sagax-icloud-rooms-"));
  mkdirSync(join(home, ".sagax"), { recursive: true });
  mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
  if (idp) writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
    version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: base, link_token: idp.linkToken,
  }), { mode: 0o640 });
  const configure = (peer?: string, relay?: string, desk?: string) => writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
    ...(organization ? { organization: { memberBotsUseOrgKey: true } } : {}),
    instances: { eng: { driver: "claudeAgent", ...(organization ? { access: "api" } : {}),
      environment: { FAKE_CLAUDE_MCP_CALLS: JSON.stringify(calls(peer, relay, desk)), FAKE_CLAUDE_MCP_TEXT_LIMIT: "3000", FAKE_CLAUDE_MCP_SAY: SECRET, FAKE_CLAUDE_MCP_PAUSE_MS: "6000" },
      config: { cli: join(SERVER_DIR, "testing", "fake-claude-cli.ts"), fullAuto: true, ...(organization ? { requireApiKey: true } : {}) } } },
  }));
  let log = "";
  const start = (): ChildProcess => {
    const child = spawn(process.execPath, ["--import", pathToFileURL(join(SERVER_DIR, "testing", "fake-icloud-hooks.mjs")).href, join(SERVER_DIR, "index.ts")], {
      cwd: join(SERVER_DIR, ".."), stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}), HOME: home, USERPROFILE: home,
        SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_TEST_FIXED_WORKSPACE: "1",
        SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_PUBLIC_URL: base,
        SAGAX_TEST_ICLOUD_PORT: String((icloud.address() as AddressInfo).port),
        ...(idp ? { SAGAX_IDENTITY: "perspicax", SAGAX_PERSPICAX_ISSUER: idp.issuer, SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
          SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"), SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme" } : {}),
      },
    });
    child.stdout!.on("data", (chunk) => (log += chunk));
    child.stderr!.on("data", (chunk) => (log += chunk));
    return child;
  };
  const stopChild = async () => { child.kill("SIGTERM"); await waitForExit(child); };
  const ready = () => until(() => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2_000) }).then((res) => res.ok, () => false), () => `server never came up:\n${log.slice(-4000)}`);
  configure();
  let child = start();
  world = { base, reads: () => reports, async teammates(peer, relay, desk) {
    // the scripted calls name the teammates by id, known only now
    await quiet();
    await stopChild();
    configure(peer, relay, desk);
    child = start();
    await ready();
  }, async stop() {
    await stopChild();
    await idp?.close();
    await new Promise((resolve) => icloud.close(resolve));
    await removeTempDir(home);
  } };
  await ready();
  if (idp) {
    world.ada = await signIn(idp, base, ADA);
    world.bea = await signIn(idp, base, BEA);
  } else {
    const terms = await api("GET", "/api/me/terms");
    if (terms.body?.current) await api("POST", "/api/me/terms", undefined, { version: terms.body.current });
  }
  const credentials = "/api/me/icloud-calendar/credentials";
  expect((await api("PUT", credentials, world.ada, { appleId: "ada@icloud.test", password: "aaaa-bbbb-cccc-dddd" })).status).toBe(200);
  const { connectedAt } = (await api("GET", "/api/me/icloud-calendar", world.ada)).body;
  const { calendars } = (await api("PUT", credentials, world.ada, { connectedAt, list: true })).body;
  expect((await api("PUT", credentials, world.ada, { connectedAt, id: calendars[0].id, allowed: true })).status).toBe(200);
}

async function until<T>(read: () => Promise<T> | T, why: () => string | Promise<string>, ms = 45_000): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(await why());
    await sleep(150);
  }
}

/** Every bot of Ada's idle, for long enough that no hand-off is about to start. */
async function quiet(): Promise<void> {
  for (let still = 0; still < 14;) {
    await sleep(250);
    const bots = (await api("GET", "/api/bots", world!.ada)).body.bots ?? [];
    still = bots.some((bot: any) => bot.busy || bot.tasks?.some((task: any) => task.busy)) ? 0 : still + 1;
  }
}

async function bot(name: string): Promise<any> {
  const created = (await api("POST", "/api/bots", world!.ada, { name })).body.bot;
  expect((await api("PATCH", `/api/bots/${created.id}`, world!.ada, { modelSelection: { instanceId: "eng", model: "fake-model" } })).status).toBe(200);
  expect((await api("PATCH", `/api/bots/${created.id}/tasks/${created.threadId}`, world!.ada, { approvalMode: "auto" })).status).toBe(200);
  return created;
}

async function room(name: string, member: any, humanIds: string[]): Promise<any> {
  const made = await api("POST", "/api/groups", world!.ada, { name, memberIds: [member.id], humanIds, setup: { bulletin: "", defaultResponder: { kind: "member", botId: member.id } } });
  expect(made.status, made.text).toBeLessThan(300);
  return made.body.group;
}

const ask = async (group: any, text: string) => {
  const sent = await api("POST", `/api/groups/${group.id}/messages`, world!.ada, { text, threadId: group.threadId });
  expect(sent.status, sent.text).toBe(202);
};
const transcript = async (group: any, cookie = world!.ada) => (await api("GET", `/api/threads/${group.threadId}/messages?limit=100`, cookie)).text;

/** Ada's other bots, known to the scripted calls by id. */
async function teammates(humanIds: string[]): Promise<void> {
  const peer = await bot("Peer");
  await world!.teammates(peer.id, (await bot("Relay")).id, (await room("Desk", peer, humanIds)).id);
}

/** A fresh bot in a fresh room of the person's alone reads the calendar, itself or through the hand-off `marker` names. */
async function readsInOwnRoom(marker: string, humanIds: string[]): Promise<void> {
  const mine = await room(`Mine ${marker}`, await bot(`Mine ${marker}`), humanIds);
  const before = world!.reads();
  await ask(mine, `${marker} now`);
  await until(() => world!.reads() > before, async () => `${marker} read nothing: ${await transcript(mine)}`);
  await until(async () => (await transcript(mine)).includes(SECRET), async () => `${marker} said nothing: ${await transcript(mine)}`);
  await quiet();
}

posixOnly("a calendar read through a room", () => {
  it("never reaches a room other people read, whichever hand-off carried the work", async () => {
    await startWorld(true);
    const { people } = await until(async () => { const { body } = await api("GET", "/api/org/directory", world!.ada); return body.people?.length >= 2 && body; }, () => "no directory");
    const [ada, bea] = ["Ada", "Bea"].map((name) => people.find((person: any) => person.name === name).principalId);
    await teammates([ada]);
    const before = world!.reads();
    for (const marker of ["CALREAD", "SENDONE", "SENDBACK", "WORK", "TWOHOPS"]) {
      const shared = await room(`Shared ${marker}`, await bot(`Shared ${marker}`), [ada, bea]);
      await ask(shared, `${marker} now`);
      const called = { CALREAD: "call_connector:error", WORK: "coordinate_bots:ok" }[marker] ?? "send_to_bot:ok";
      await until(async () => (await transcript(shared, world!.bea)).includes(called), async () => `${marker}: ${await transcript(shared)}`);
      await quiet();
      expect(world!.reads() - before, marker).toBe(0);
      expect(await transcript(shared, world!.bea)).not.toContain(SECRET);
    }

    // one bot of hers in a room of hers alone: every way reads it
    for (const marker of ["CALREAD", "SENDONE", "WORK"]) await readsInOwnRoom(marker, [ada]);

    // Bea joins while the teammate, which already read, still works
    const joined = await room("Joined", await bot("Later"), [ada]);
    const own = world!.reads();
    await ask(joined, "SENDLATE now");
    await until(() => world!.reads() > own, async () => `the teammate never read: ${await transcript(joined)}`);
    const added = await api("PATCH", `/api/groups/${joined.id}`, world!.ada, { humanIds: [ada, bea] });
    expect(added.status, added.text).toBe(200);
    await until(async () => /"state":"(?:done|failed)"/.test(await transcript(joined)), () => "the receipt never settled");
    await quiet();
    const late = await transcript(joined, world!.bea);
    expect(late).toContain("cannot be shared in a room with other people");
    expect(late).not.toContain(SECRET);
  }, 300_000);

  it("works in a room with only the person on a personal server", async () => {
    await startWorld(false);
    await teammates([]);
    for (const marker of ["CALREAD", "SENDONE", "WORK"]) await readsInOwnRoom(marker, []);
  }, 200_000);
});
