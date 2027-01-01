// #2045 isolation, through the real server: a person lists only their own
// teams. Two members, A (the first admin) and B. B creates "Finance"; A sees
// it nowhere (sections of /api/bots, the sidebar list, /api/org/sections, the
// live "sections" frame). A legacy team name with no record, and an empty
// copy the old first-admin fallback gave to A, show up for nobody after a
// restart; nothing is deleted from disk.
import { SectionChannels } from "../rooms/section-channels.ts";
import { RemoteHostTeams } from "../remote-support/remote-host-teams.ts";
import { randomUUID } from "node:crypto";
import { mintInternalCapability } from "../testing/internal-capability.ts";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
// scripted: a machine with no engine refuses a message (409)
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const A: FakeOidcUser = { sub: "01J9ISOA0000000000000000AA", name: "Anne", preferred_username: "anne", role: "admin", teams: [] };
const B: FakeOidcUser = { sub: "01J9ISOB0000000000000000BB", name: "Benoit", preferred_username: "benoit", role: "employee", teams: [] };

const capabilityKey = randomUUID();
let PORT = 0;
let BASE = "";
let child: ChildProcess | undefined;
let home = "";
let data = "";
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie?: string };
const api = async (method: string, path: string, auth?: Auth, body?: unknown): Promise<{ status: number; body: any; text: string }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(auth?.cookie ? { cookie: auth.cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text };
};
const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signIn(user: FakeOidcUser): Promise<Auth> {
  idp.user = { ...user };
  const start = await fetch(`${BASE}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(start.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  const session = callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="));
  expect(callback.headers.get("location"), log.slice(-2000)).toBe("/");
  return { cookie: cookiePair(session!) };
}

/** The next "sections" list the live stream sends this person (frames go out on a change). */
async function streamSections(auth: Auth): Promise<{ next: Promise<string[]> }> {
  const { body } = await api("POST", "/api/auth/stream-ticket", auth);
  let opened: () => void = () => {};
  const ready = new Promise<void>((r) => (opened = r));
  const next = new Promise<string[]>((resolve, reject) => {
    let received = "";
    const req = request(`${BASE}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { headers: { accept: "text/event-stream" } }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        received += chunk;
        if (received.includes('"kind":"hello"')) opened();
        const match = /"sections":(\[[^\]]*\])/.exec(received);
        if (match) { req.destroy(); resolve(JSON.parse(match[1]!) as string[]); }
      });
    });
    req.on("error", (error) => (received ? undefined : reject(error)));
    setTimeout(() => { req.destroy(); reject(new Error(`no sections frame:\n${received.slice(0, 2000)}`)); }, 30_000);
    req.end();
  });
  await ready;
  return { next };
}

async function start() {
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: join(SERVER_DIR, ".."),
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
      SAGAX_DATA_DIR: data,
      SAGAX_IDENTITY: "perspicax",
      SAGAX_PERSPICAX_ISSUER: idp.issuer,
      SAGAX_PUBLIC_URL: BASE,
      SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
      SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
      SAGAX_TEST_INTERNAL_CAPABILITY_KEY: capabilityKey,
      SAGAX_ORG_NAME: "Acme",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`server never came up:\n${log}`);
    await sleep(150);
  }
}

async function stop() {
  if (!child) return;
  child.kill("SIGTERM");
  await waitForExit(child);
  child = undefined;
}

const teamsOf = async (who: Auth) => ({
  bots: (await api("GET", "/api/bots", who)).body.sections as string[],
  sidebar: (await api("GET", "/api/sidebar-sections", who)).body.sections as string[],
  org: ((await api("GET", "/api/org/sections", who)).body.sections as Array<{ name: string }>).map((row) => row.name),
});

posixOnly("#2045 isolation: a person lists only their own teams", () => {
  let a: Auth;
  let b: Auth;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    idp = await startFakeOidcProvider({ user: A });
    idp.directoryPeople = [A, B].map((user) => idp.personOf(user));
    PORT = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${PORT}`;
    home = mkdtempSync(join(tmpdir(), "omb-team-isolation-"));
    data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    chmodSync(FAKE_CLAUDE, 0o755);
    writeFileSync(join(data, "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", environment: {}, config: { cli: FAKE_CLAUDE, fullAuto: true } } },
    }));
    await start();
    a = await signIn(A);
    b = await signIn(B);
    for (const person of (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>) ids[person.login] = person.principalId;
  }, 120_000);

  afterAll(async () => {
    await stop();
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("B creates Finance: B lists it, A sees it in no list and no selector", async () => {
    const liveA = await streamSections(a);
    const liveB = await streamSections(b);
    const made = await api("POST", "/api/sidebar-sections", b, { name: "Finance", botIds: [] });
    expect(made.status, made.text).toBe(200);
    const ofB = { ...(await teamsOf(b)), stream: await liveB.next };
    const ofA = { ...(await teamsOf(a)), stream: await liveA.next };
    for (const [where, list] of Object.entries(ofB)) expect(list, where).toContain("Finance");
    for (const [where, list] of Object.entries(ofA)) expect(list, where).not.toContain("Finance");
    // the team export (Team map) and the Move-to-team picker read the same list
    expect((await api("PATCH", "/api/sidebar-sections?section=Finance", a, { name: "Pris" })).status).toBe(404);
  }, 120_000);

  it("a legacy team with no owner, and an empty copy handed to the first admin, show for nobody after a restart", async () => {
    await sleep(500); // the audit row of B's creation reaches disk
    await stop();
    const contextsFile = join(data, "section-contexts.json");
    const contexts = JSON.parse(readFileSync(contextsFile, "utf8"));
    contexts.sections = [...contexts.sections, "Agents personels"];
    writeFileSync(contextsFile, JSON.stringify(contexts));
    const channelsFile = join(data, "section-channels.json");
    const channels = JSON.parse(readFileSync(channelsFile, "utf8"));
    channels.sections.push({ id: "sec_00000000-0000-4000-8000-0000000000aa", name: "Finance", ownerPrincipalId: ids.anne, members: [], defaultLevel: "use", createdAt: 1 });
    delete channels.ownersVerifiedAt;
    writeFileSync(channelsFile, JSON.stringify(channels));
    await start();
    a = await signIn(A);
    b = await signIn(B);
    const ofA = await teamsOf(a);
    const ofB = await teamsOf(b);
    for (const list of Object.values(ofA)) {
      expect(list).not.toContain("Finance");
      expect(list).not.toContain("Agents personels");
    }
    for (const list of Object.values(ofB)) {
      expect(list).toContain("Finance");
      expect(list).not.toContain("Agents personels");
    }
    // nothing deleted: the records stay on disk, unclaimed, with the former owner kept
    const after = JSON.parse(readFileSync(channelsFile, "utf8")).sections as Array<{ id: string; name: string; ownerPrincipalId: string; formerOwnerPrincipalId?: string }>;
    expect(after.find((row) => row.id === "sec_00000000-0000-4000-8000-0000000000aa")).toMatchObject({ ownerPrincipalId: "unclaimed", formerOwnerPrincipalId: ids.anne });
    expect(after.find((row) => row.name === "Agents personels")).toMatchObject({ ownerPrincipalId: "unclaimed" });
    expect(after.find((row) => row.name === "Finance" && row.ownerPrincipalId === ids.benoit)).toBeTruthy();
  }, 180_000);

  it("keeps a team's resources and sends the saved section through consecutive plans and undo", async () => {
    const create = async (name: string) => (await api("POST", "/api/bots", a, { name })).body.bot;
    const chief = await create("Lead");
    const peer = await create("Ada");
    expect((await api("POST", "/api/sidebar-sections", a, { name: "Work", botIds: [chief.id, peer.id] })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${chief.id}`, a, { chiefOfStaff: true })).status).toBe(200);
    const room = (await api("POST", "/api/groups", a, { name: "Review", memberIds: [chief.id, peer.id], section: "Work" })).body.group;
    const routine = (await api("POST", "/api/routines", a, { name: "Review", prompt: "Review notes.", botId: peer.id,
      enabled: false, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 })).body.routine;
    const hook = (await api("POST", "/api/webhooks", a, { name: "Updates", prompt: "Review.", botId: peer.id, enabled: false })).body.webhook;
    expect(routine?.id).toBeTruthy();
    expect(hook?.id).toBeTruthy();
    const uploaded = await fetch(BASE + "/api/files?name=notes.txt", {
      method: "POST", headers: { cookie: a.cookie!, "content-type": "text/plain" }, body: "Review notes",
    });
    expect(uploaded.ok).toBe(true);
    const file = await uploaded.json() as { path: string };
    const url = "https://example.test/brief";
    const text = `Read ${url}\n\n<attached-file path="${file.path}" name="notes.txt" />`;
    const sent = await api("POST", `/api/bots/${peer.id}/messages`, a, { threadId: peer.threadId, text });
    expect(sent.status, sent.text).toBe(202);
    const get = async (path: string) => (await api("GET", "/api/" + path, a)).body;
    const messages = async (id: string) => (await get(`threads/${id}/messages?limit=100`)).messages;
    await expect.poll(async () => (await get("bots")).bots.find((bot: any) => bot.id === peer.id)?.busy).toBeFalsy();
    const history = (await messages(peer.threadId)).find((message: any) => message.text?.includes(url));
    expect(history?.id).toBeTruthy();
    const team = (await get("org/sections")).sections.find((row: any) => row.name === "Work");
    // Older shared teams still have members. The current UI creates personal teams.
    await stop();
    const channels = new SectionChannels({ path: join(data, "section-channels.json") });
    channels.setMembers(team.id, [{ target: "user:" + ids.benoit, role: "participant" }], "use");
    const placements = join(data, "remote-host-teams.json");
    const host = "h_" + "a".repeat(32);
    new RemoteHostTeams(placements).assign(ids.anne!, host, "Work", team.id);
    await start();
    a = await signIn(A);
    b = await signIn(B);
    const token = await mintInternalCapability(BASE, capabilityKey, { botId: chief.id, threadId: chief.threadId, kind: "agents" });
    const run = async (from: string, to: string, undo = false) => {
      const live = await streamSections(a);
      const change = undo ? { undoDepartments: true } : { renameTeams: [{ from, to }] };
      const response = await fetch(BASE + "/api/internal/team-setup-requests", {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan: { reason: "Tidy", operations: [], ...change } }),
      });
      expect(response.status).toBe(201);
      const { requestId } = await response.json() as { requestId: string };
      const card = (await messages(chief.threadId)).find((m: any) => m.card?.requestId === requestId)?.card;
      expect(card?.subtitle).toContain("Team members will see the new team name.");
      if (!card?.answered) await api("POST", `/api/bots/${chief.id}/respond`, a, { threadId: chief.threadId, requestId, behavior: "allow" });
      const snapshot = await get("bots");
      expect(snapshot.sections).toContain(to);
      expect(snapshot.sections).not.toContain(from);
      expect(await live.next).toEqual(snapshot.sections);
      expect((await teamsOf(b)).bots).toContain(to);
      expect(new RemoteHostTeams(placements).forPrincipal(ids.anne!).get(host)?.section).toBe(to);
      expect(snapshot.groups.find((group: any) => group.id === room.id)?.section).toBe(to);
      expect(snapshot.bots.find((bot: any) => bot.id === peer.id)?.section).toBe(to);
      expect((await get("org/sections")).sections.find((row: any) => row.id === team.id)?.name).toBe(to);
      expect((await get("routines")).routines.find((row: any) => row.id === routine.id)?.botId).toBe(peer.id);
      expect((await get("webhooks")).webhooks.find((row: any) => row.id === hook.id)?.botId).toBe(peer.id);
      expect((await get(`bots/${peer.id}/links`)).links.some((link: any) => link.url === url)).toBe(true);
      expect((await get(`threads/${peer.threadId}/files`)).files.some((entry: any) => entry.name === "notes.txt")).toBe(true);
      expect((await messages(peer.threadId)).find((m: any) => m.id === history.id)?.text).toBe(history.text);
    };
    await run("Work", "Studio");
    await run("Studio", "Design");
    await run("Design", "Studio", true);
  }, 120_000);
});
