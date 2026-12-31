// A conversation a bot opens while it works in a room belongs to the person who
// asked for that work, whoever wrote in the room since, and so do the cards it
// leaves open (server/turns/room-work-asker.ts).
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { freePortBlock } from "../testing/ports.ts";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ADA: FakeOidcUser = { sub: "01J9S6ADA00000000000000A2", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
const BEN: FakeOidcUser = { sub: "01J9S6BEN00000000000000B2", name: "Ben", preferred_username: "ben", email: "ben@acme.test", role: "employee", teams: [] };

let base = "";
let child: ChildProcess | undefined;
let home = "";
let log = "";
let idp: FakeOidcProvider;

type Auth = { cookie: string };
type Row = { id: string; role: string; kind?: string; text?: string; secret?: { target?: string; dismissed?: boolean }; roomWork?: unknown; goalRun?: { status: string }; threadRef?: { botId: string; threadId: string } };
const api = async (method: string, path: string, auth: Auth, body?: unknown): Promise<{ status: number; body: any; text: string }> => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { cookie: auth.cookie, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text };
};
const ok = async (call: ReturnType<typeof api>) => {
  const got = await call;
  expect(got.status, got.text).toBeLessThan(300);
  return got.body;
};
const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;

async function waitFor<T>(what: string, read: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}. server log:\n${log.slice(-3000)}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function signIn(user: FakeOidcUser): Promise<Auth> {
  idp.user = { ...user };
  const begin = await fetch(`${base}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(begin.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(begin.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  const session = callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="));
  return { cookie: cookiePair(session!) };
}

async function start(port: number): Promise<void> {
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: join(SERVER_DIR, ".."),
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
      SAGAX_IDENTITY: "perspicax", SAGAX_PERSPICAX_ISSUER: idp.issuer, SAGAX_PUBLIC_URL: base,
      SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"), SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
      SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme",
      SAGAX_CONTENT_ENCRYPTION: "off", // one test rewrites a stored row
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (c) => (log += c));
  child.stderr!.on("data", (c) => (log += c));
  await waitFor("the server", async () => (await fetch(`${base}/api/health`).catch(() => null))?.ok);
}

posixOnly("Organization: what a room's work opens and asks", () => {
  let port = 0;
  let ada: Auth;
  let ben: Auth;
  let atlas: { id: string };
  let nimbus: { id: string };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ADA });
    idp.directoryPeople = [ADA, BEN].map((user) => idp.personOf(user));
    port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    home = mkdtempSync(join(tmpdir(), "org-room-work-owner-"));
    mkdirSync(join(home, ".sagax"), { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: base, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true } } },
    }));
    await start(port);
    ada = await signIn(ADA);
    const people = await waitFor("the members", async () => {
      const got = (await api("GET", "/api/org/directory", ada)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return got?.length === 2 && got;
    });
    for (const person of people) ids[person.login] = person.principalId;
    ben = await signIn(BEN);
    const make = async (name: string) => {
      const { bot } = await ok(api("POST", "/api/bots", ada, { name }));
      await ok(api("PATCH", `/api/bots/${bot.id}`, ada, { modelSelection: { instanceId: "claude", model: "fake-model" } }));
      return bot as { id: string };
    };
    [atlas, nimbus] = [await make("Atlas"), await make("Nimbus")];
    // both members may use both bots
    for (const bot of [atlas, nimbus]) await ok(api("PUT", `/api/bots/${bot.id}/grants`, ada, { target: `user:${ids.ben}`, level: "use" }));
    child!.kill("SIGTERM");
    await waitForExit(child!);
    const file = join(home, ".sagax", "config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    // asked for the report, Atlas asks for a key and ends its turn; told of the answer, it sends the work on;
    // asked for the voices, it asks for two keys; asked to take its time, its turn lasts
    config.instances.claude.environment = { ...config.instances.claude.environment, FAKE_CLAUDE_MCP_PAUSE_MS: "2500", FAKE_CLAUDE_MCP_CALLS: JSON.stringify([
      { server: "agents", tool: "request_credential", when: "File the report", arguments: { credential_id: "ttsKey", reason: "The report is read aloud." } },
      { server: "agents", tool: "send_to_bot", when: "declined to provide ElevenLabs", arguments: { bot_id: nimbus.id, title: "Monthly report", message: "Prepare the monthly figures." } },
      { server: "agents", tool: "request_credential", when: "Set up the voices", unless: ["Take your time", "declined to provide"], arguments: { credential_id: "ttsKey", reason: "The first voice." } },
      { server: "agents", tool: "request_credential", when: "Set up the voices", unless: ["Take your time", "declined to provide"], arguments: { credential_id: "fishAudioKey", reason: "The second voice." } },
      { server: "agents", tool: "request_credential", when: "Read the launch aloud", unless: ["Take your time", "declined to provide"], arguments: { credential_id: "ttsKey", reason: "The launch is read aloud." } },
      ...[1, 2, 3].map(() => ({ server: "agents", tool: "list_bots", when: "Take your time", arguments: {} })),
    ]) };
    writeFileSync(file, JSON.stringify(config));
    await start(port);
  }, 90_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  const newRoom = async (name: string) => (await ok(api("POST", "/api/groups", ada, {
    name, memberIds: [atlas.id], humanIds: [ids.ada, ids.ben], setup: { bulletin: "", defaultResponder: { kind: "mentions" } },
  }))).group as { id: string; threadId: string };
  const say = (room: { id: string }, who: Auth, text: string) => ok(api("POST", `/api/groups/${room.id}/messages`, who, { text }));
  const rows = async (room: { threadId: string }) => (await ok(api("GET", `/api/threads/${room.threadId}/messages?limit=80`, ada))).messages as Row[];
  const opened = async (room: { threadId: string }) => (await rows(room)).flatMap((row) => (row.threadRef?.botId === nimbus.id ? [row.threadRef.threadId] : []));
  const reads = async (who: Auth, threadId: string) => (await api("GET", `/api/threads/${threadId}/messages`, who)).status;

  /** `who` asks for the report, `meanwhile` happens while its card waits, `who` answers; the conversation opened with Nimbus. */
  async function askedBy(room: { id: string; threadId: string }, who: Auth, meanwhile?: () => Promise<unknown>): Promise<string> {
    const before = await opened(room);
    await say(room, who, "@Atlas File the report");
    const card = await waitFor("the card", async () => {
      const got = await rows(room);
      // the card of this request: an earlier turn may have left one open
      return got.slice(got.findLastIndex((row) => row.text === "@Atlas File the report")).find((row) => row.secret && !row.secret.dismissed);
    });
    await meanwhile?.();
    await ok(api("POST", `/api/bots/${atlas.id}/secret-cards/${card.id}/dismiss`, who, { threadId: room.threadId }));
    return waitFor("the conversation with Nimbus", async () => (await opened(room)).find((id) => !before.includes(id)));
  }

  it("is read by the member who asked, also when another one wrote there since", async () => {
    const room = await newRoom("Reports");
    const threadId = await askedBy(room, ada, async () => {
      await say(room, ben, "Thanks everyone");
      expect((await rows(room)).at(-1)?.text).toBe("Thanks everyone");
    });
    expect({ ada: await reads(ada, threadId), ben: await reads(ben, threadId) }).toEqual({ ada: 200, ben: 404 });
  }, 90_000);

  it("is read by the member who asked when nobody else wrote", async () => {
    const threadId = await askedBy(await newRoom("Quiet reports"), ada);
    expect({ ada: await reads(ada, threadId), ben: await reads(ben, threadId) }).toEqual({ ada: 200, ben: 404 });
  }, 90_000);

  it("follows each member's own request when two ask one after the other", async () => {
    const room = await newRoom("Shared reports");
    const first = await askedBy(room, ada, () => say(room, ben, "Mine comes next"));
    const second = await askedBy(room, ben, () => say(room, ada, "Go ahead"));
    expect({ ada: await reads(ada, first), ben: await reads(ben, first) }).toEqual({ ada: 200, ben: 404 });
    expect({ ada: await reads(ada, second), ben: await reads(ben, second) }).toEqual({ ada: 404, ben: 200 });
  }, 120_000);

  /** The open key cards of this room that Atlas posted. */
  const keys = async (room: { threadId: string }) => (await rows(room)).filter((row) => row.secret && !row.secret.dismissed && !(row.secret as { superseded?: boolean }).superseded);
  const idle = (room: { id: string }) => waitFor("the room to be free", async () => {
    const state = (await ok(api("GET", "/api/bots?messages=0", ada)));
    return !state.groups.find((group: { id: string }) => group.id === room.id)?.working && !state.bots.find((bot: { id: string }) => bot.id === atlas.id)?.busy;
  });
  const listed = async (who: Auth, cardId: string) => ((await ok(api("GET", "/api/approvals", who))).pending as Array<{ messageId?: string }>).some((row) => row.messageId === cardId);
  const inbox = async (cardId: string) => ({ ada: await listed(ada, cardId), ben: await listed(ben, cardId) });
  /** Whose inbox has this card while a turn Ada asked for runs, and after it. */
  async function whileAdaAsks(room: { id: string; threadId: string }, cardId: string) {
    const told = (await rows(room)).length;
    await say(room, ada, "@Atlas Take your time");
    await waitFor("Ada's turn", async () => (await ok(api("GET", "/api/bots?messages=0", ada))).bots.find((bot: { id: string }) => bot.id === atlas.id)?.busy);
    const seen: Array<{ ada: boolean; ben: boolean }> = [];
    // read until her turn has answered
    await waitFor("her answer", async () => {
      const done = (await rows(room)).slice(told).some((row) => row.role === "bot" && row.kind === "text" && row.text?.includes("mcp:list_bots"));
      if (!done) seen.push(await inbox(cardId));
      return done;
    });
    expect(seen.length).toBeGreaterThan(3);
    await idle(room);
    return { during: [...new Set(seen.map((one) => JSON.stringify(one)))].map((one) => JSON.parse(one)), after: await inbox(cardId) };
  }

  it("a second card of a finished request stays with the member who asked, also after an update", async () => {
    const room = await newRoom("Voices");
    await say(room, ben, "@Atlas Set up the voices");
    const cards = await waitFor("both cards", async () => { const open = await keys(room); return open.length === 2 && open; });
    await idle(room);
    const [left, answered] = ["ttsKey", "fishAudioKey"].map((target) => cards.find((card) => card.secret!.target === target)!);
    const before = (await rows(room)).length;
    await ok(api("POST", `/api/bots/${atlas.id}/secret-cards/${answered!.id}/dismiss`, ben, { threadId: room.threadId }));
    await waitFor("the work to go on", async () => (await rows(room)).slice(before).some((row) => row.role === "bot" && row.kind === "text"));
    await idle(room);
    expect(left!.roomWork).toEqual({ askedIn: expect.any(String) });
    expect(await inbox(left!.id)).toEqual({ ada: false, ben: true });
    expect(await whileAdaAsks(room, left!.id)).toEqual({ during: [{ ada: false, ben: true }], after: { ada: false, ben: true } });

    // the same card, as a release before this one wrote it
    child!.kill("SIGTERM");
    await waitForExit(child!);
    const db = new DatabaseSync(join(home, ".sagax", "messages.db"));
    const { changes } = db.prepare("UPDATE messages SET json = json_remove(json, '$.roomWork') WHERE thread_id = ? AND id = ? AND json_extract(json, '$.roomWork') IS NOT NULL").run(room.threadId, left!.id);
    db.close();
    expect(changes).toBe(1);
    await start(port);
    expect(await whileAdaAsks(room, left!.id)).toEqual({ during: [{ ada: false, ben: true }], after: { ada: false, ben: true } });
  }, 180_000);

  it("a card a goal's step leaves open stays with the member who asked for the goal", async () => {
    const room = await newRoom("Launch");
    await ok(api("POST", `/api/groups/${room.id}/messages`, ben, { text: "@Atlas Read the launch aloud", mode: "goal" }));
    await waitFor("the goal to end", async () => {
      const goal = (await rows(room)).find((row) => row.kind === "goal.run")?.goalRun;
      return goal && goal.status !== "working";
    }, 60_000);
    await idle(room);
    const card = (await keys(room)).at(-1)!;
    expect(await inbox(card.id)).toEqual({ ada: false, ben: true });
    expect(await whileAdaAsks(room, card.id)).toEqual({ during: [{ ada: false, ben: true }], after: { ada: false, ben: true } });
  }, 180_000);
});
