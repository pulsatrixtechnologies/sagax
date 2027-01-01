// Work handed on from a room is given only the recent work that everyone who
// reads that room could already open, whichever way the work went, and a
// private hand-off keeps all of it. Real server, scripted engine that says
// again whatever its prompt told it.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const posixOnly = describe.skipIf(process.platform === "win32");
const ADA: FakeOidcUser = { sub: "01J9ICADA00000000000000A", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "employee" };
const BEA: FakeOidcUser = { sub: "01J9ICBEA00000000000000B", email: "bea@example.test", name: "Bea", preferred_username: "bea", role: "employee" };
/** Said in Ada's private chats with her teammates, and nowhere else. */
const NOTE = "PRIVATE-NOTE";
/** The title of another of them. */
const TITLE = "SECRET-TITLE";
/** Said again in every answer, except in work that is asked to keep quiet. */
const REPEAT = `${NOTE}(?!.*QUIETWORK(?!.*WORKHERE))`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const agents = (tool: string, when: string, args: Record<string, unknown>, unless: string[] = []) =>
  ({ server: "agents", tool, when, unless: ["WORKHERE", ...unless], arguments: args });
/** The bots' scripted calls. A marker in the message picks one. */
const calls = (peer: string, relay: string) => [
  agents("send_to_bot", "SENDONE", { bot_id: peer, title: "Work", message: "WORKHERE please", reply: "none" }),
  agents("send_to_bot", "SENDBACK", { bot_id: peer, title: "Work", message: "WORKHERE please", reply: "resume" }),
  agents("coordinate_bots", "CONSULT", { bot_ids: ["Peer"], message: "WORKHERE please" }),
  agents("send_to_bot", "TWOHOPS", { bot_id: relay, title: "Relay", message: "CONSULT please", reply: "none" }, ["CONSULT"]),
  agents("delegate_bot", "GOALQUIET", { bot_id: peer, message: "QUIETWORK please" }, ["GOALTELL"]),
  agents("delegate_bot", "GOALTELL", { bot_id: peer, message: "WORKHERE please" }),
  agents("delegate_bot", "GOALSLOW", { bot_id: peer, message: "SLOWWORK please" }, ["SLOWWORK"]),
  agents("list_threads", "LISTTITLES", {}),
  agents("send_to_bot", "SENDLIST", { bot_id: peer, title: "Listing", message: "LISTTITLES and notes please", reply: "none" }, ["LISTTITLES"]),
  agents("session_search", "and notes", { query: "harbour" }),
  agents("send_to_bot", "SENDSLOW", { bot_id: peer, title: "Slow", message: "SLOWWORK please", reply: "none" }, ["SLOWWORK"]),
  // two calls with a pause in between: someone can join meanwhile
  // (its words, not as written there: an answer that finds nothing says them again)
  ...[1, 2].map(() => agents("session_search", "SLOWWORK", { query: "private note" }, ["GOALTELL"])),
  { server: "agents", tool: "session_search", when: "LOOKUP", arguments: { query: "private note" } },
];

let base = "", home = "", turnsPath = "", log = "";
let ada = "", bea = "", adaId = "", beaId = "";
let idp: FakeOidcProvider, child: ChildProcess, start: () => Promise<void>;
let peer: any, relay: any;
const configure = (scripted: unknown[]) => writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
  organization: { memberBotsUseOrgKey: true },
  instances: { eng: { driver: "claudeAgent", access: "api",
    environment: { FAKE_CLAUDE_MCP_CALLS: JSON.stringify(scripted), FAKE_CLAUDE_MCP_TEXT_LIMIT: "3000", FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_MCP_SAY: `${TITLE}|${NOTE}`, FAKE_CLAUDE_MCP_SAY_FIRST: `${NOTE}(?=[^]*SLOWWORK)`, FAKE_CLAUDE_REPEAT: REPEAT, FAKE_CLAUDE_MCP_PAUSE_MS: "2500", FAKE_CLAUDE_DUMP_LOG: turnsPath },
    config: { cli: join(SERVER_DIR, "testing", "fake-claude-cli.ts"), fullAuto: true, requireApiKey: true } } },
}));
const stop = async () => { child.kill("SIGTERM"); await waitForExit(child); };

const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;
async function api(method: string, path: string, cookie = ada, body?: unknown): Promise<{ status: number; body: any; text: string }> {
  const res = await fetch(`${base}${path}`, {
    method, headers: { origin: base, cookie, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text };
}
async function signIn(user: FakeOidcUser): Promise<string> {
  idp.user = { ...user };
  const begun = await fetch(`${base}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(begun.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(begun.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  return cookiePair(callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="))!);
}
async function until<T>(read: () => Promise<T> | T, why: () => string | Promise<string>, ms = 45_000): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(await why());
    await sleep(150);
  }
}
/** The hand-offs the server has not finished, read from its own record: one
 * that waits to start or to go on shows there while every bot is idle. */
function unfinished(): number {
  const db = new DatabaseSync(join(home, ".sagax", "runtime.db"), { readOnly: true });
  try {
    return Number(db.prepare("SELECT count(*) AS n FROM assignments WHERE status NOT IN ('completed', 'failed', 'cancelled', 'expired')").get()!.n);
  } finally { db.close(); }
}
/** No work of Ada's bots running, and none waiting to. */
async function quiet(): Promise<void> {
  for (let still = 0; still < 5;) {
    await sleep(120);
    const { bots = [] } = (await api("GET", "/api/bots")).body;
    still = bots.some((bot: any) => bot.busy || bot.tasks?.some((task: any) => task.busy)) || unfinished() ? 0 : still + 1;
  }
}
async function bot(name: string): Promise<any> {
  const created = (await api("POST", "/api/bots", ada, { name })).body.bot;
  // no later look of its own at what it was sent: private work, not this one
  expect((await api("PATCH", `/api/bots/${created.id}`, ada, { proactiveMode: "off", modelSelection: { instanceId: "eng", model: "fake-model" } })).status).toBe(200);
  expect((await api("PATCH", `/api/bots/${created.id}/tasks/${created.threadId}`, ada, { approvalMode: "auto" })).status).toBe(200);
  return created;
}
/** A room with a bot of its own. Every bot's prompt names its teammates: a
 * name with a marker in it would set off that call in each later turn. */
async function room(name: string, humanIds: string[], member?: any): Promise<any> {
  const first = member ?? await bot(`In ${name}`);
  const made = await api("POST", "/api/groups", ada, { name, memberIds: [first.id], humanIds, setup: { bulletin: "", defaultResponder: { kind: "member", botId: first.id } } });
  expect(made.status, made.text).toBeLessThan(300);
  return made.body.group;
}
/** The room's rows once every send shown there says how it ended. */
async function settled(threadId: string, cookie: string): Promise<string> {
  let text = "";
  await until(async () => {
    text = await messages(threadId, cookie);
    return !JSON.parse(text).messages.some((row: any) => row.sendReceipt && !["done", "failed"].includes(row.sendReceipt.state));
  }, () => `a send never settled: ${text.slice(-2000)}`);
  return text;
}
const messages = async (threadId: string, cookie = ada) => (await api("GET", `/api/threads/${threadId}/messages?limit=100`, cookie)).text;

interface Turn { text: string; given: string; goesOn: boolean }
/** Every turn the engine ran: what it was asked, and everything it was given. */
const turns = (): Turn[] => existsSync(turnsPath) ? readFileSync(turnsPath, "utf8").trim().split("\n").filter(Boolean).map((line, index, all) => {
  const { prompt, systemPrompt, pid, argv } = JSON.parse(line);
  // the engine session of an earlier turn: resumed, or its process still running
  const goesOn = argv.includes("--resume") || all.slice(0, index).some((earlier) => JSON.parse(earlier).pid === pid);
  return { goesOn, text: JSON.stringify(prompt), given: JSON.stringify([systemPrompt, prompt]) };
}) : [];
/** The teammate turns `send` leads to, once everything is idle again. */
async function worked(send: () => Promise<{ status: number; text: string }>, marker = "WORKHERE"): Promise<Turn[]> {
  await quiet();
  const before = turns().length;
  const sent = await send();
  expect(sent.status, sent.text).toBeLessThan(300);
  const mine = () => turns().slice(before).filter((turn) => turn.text.includes(marker));
  await until(() => mine().length, () => `no turn: ${log.slice(-3000)}`);
  await quiet();
  return mine();
}
/** The conversations other bots opened with the teammate, newest first. */
const peerWork = async (): Promise<any[]> => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === peer.id).tasks
  .filter((task: any) => task.title === "Work").sort((a: any, b: any) => b.createdAt - a.createdAt);
const ask = (threadId: string, group: any, text: string) => () => api("POST", `/api/groups/${group.id}/messages`, ada, { text, threadId });
const tell = (to: any, text: string) => () => api("POST", `/api/bots/${to.id}/messages`, ada, { text, threadId: to.threadId });

posixOnly("recent work of handed-on work", () => {
  beforeAll(async () => {
    idp = await startFakeOidcProvider({ user: ADA });
    idp.directoryPeople = [ADA, BEA].map((user) => idp.personOf(user));
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    home = mkdtempSync(join(tmpdir(), "sagax-recent-rooms-"));
    turnsPath = join(home, "turns.jsonl");
    mkdirSync(join(home, ".sagax"), { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: base, link_token: idp.linkToken,
    }), { mode: 0o640 });
    start = async () => {
      child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
        cwd: join(SERVER_DIR, ".."), stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...(process.env.PATH ? { PATH: process.env.PATH } : {}), HOME: home, USERPROFILE: home,
          SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_TEST_FIXED_WORKSPACE: "1",
          SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_PUBLIC_URL: base,
          SAGAX_IDENTITY: "perspicax", SAGAX_PERSPICAX_ISSUER: idp.issuer, SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
          SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"), SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme",
        },
      });
      child.stdout!.on("data", (chunk) => (log += chunk));
      child.stderr!.on("data", (chunk) => (log += chunk));
      await until(() => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2_000) }).then((res) => res.ok, () => false), () => `server never came up:\n${log.slice(-4000)}`, 120_000);
    };
    configure([]);
    await start();
    ada = await signIn(ADA);
    bea = await signIn(BEA);
    const people = await until(async () => { const { body } = await api("GET", "/api/org/directory"); return body.people?.length >= 2 && body.people; }, () => "no directory");
    [adaId, beaId] = ["Ada", "Bea"].map((name) => people.find((person: any) => person.name === name).principalId) as [string, string];
    peer = await bot("Peer");
    relay = await bot("Relay");
    // the private chats the recent work block would quote
    for (const one of [peer, relay]) await worked(tell(one, `Keep ${NOTE} for me`), NOTE);
    expect((await api("POST", `/api/bots/${peer.id}/tasks`, ada, { title: `${TITLE} plan`, activate: false })).status).toBeLessThan(300);
    await stop();
    configure(calls(peer.id, relay.id));
    await start();
  }, 180_000);
  afterAll(async () => {
    if (child) await stop();
    await idp?.close();
    if (home) await removeTempDir(home);
  });

  it.each(["SENDONE", "SENDBACK", "TWOHOPS"])("keeps a private chat out of %s from a room other people read", async (marker) => {
    const shared = await room(`Shared ${marker.toLowerCase()}`, [adaId, beaId]);
    for (const turn of await worked(ask(shared.threadId, shared, `${marker} now`))) expect(turn.given).not.toContain(NOTE);
    expect(await settled(shared.threadId, bea)).not.toContain(NOTE);
  }, 120_000);

  it("keeps it out of work handed on from a thread of that room", async () => {
    const shared = await room("Threads", [adaId, beaId]);
    const made = await api("POST", `/api/groups/${shared.id}/tasks`, ada, { title: "Side" });
    expect(made.status, made.text).toBeLessThan(300);
    const threadId = made.body.task?.threadId ?? made.body.threadId;
    for (const turn of await worked(ask(threadId, shared, "SENDONE now"))) expect(turn.given).not.toContain(NOTE);
    expect(await settled(threadId, bea)).not.toContain(NOTE);
  }, 120_000);

  it("keeps it out of a search that handed-on work makes", async () => {
    const shared = await room("Search", [adaId, beaId]);
    await worked(ask(shared.threadId, shared, "SENDONE now"));
    const work = (await peerWork())[0];
    const before = turns().length;
    await worked(() => api("POST", `/api/bots/${peer.id}/messages`, ada, { text: "LOOKUP now", threadId: work.threadId }), "LOOKUP");
    expect(turns().length).toBeGreaterThan(before);
    expect(await messages(work.threadId)).toContain("session_search:ok");
    expect(await messages(work.threadId)).not.toContain(NOTE);
  }, 120_000);

  it("keeps all of it in a private hand-off, and in one from a room the person alone reads", async () => {
    // newest first, and the block is short: said again after the other tests' work
    await worked(tell(peer, `Still keep ${NOTE}`), NOTE);
    const mine = await bot("Mine");
    for (const turn of await worked(tell(mine, "SENDONE now"))) expect(turn.given).toContain(NOTE);
    const again = { text: "WORKHERE once more", threadId: (await peerWork())[0].threadId };
    expect((await worked(() => api("POST", `/api/bots/${peer.id}/messages`, ada, again)))[0]!.goesOn).toBe(true);
    const alone = await room("Alone", [adaId]);
    for (const turn of await worked(ask(alone.threadId, alone, "SENDONE now"))) expect(turn.given).toContain(NOTE);
    // Bea joins: the teammate goes on in the same conversation, without it
    expect((await api("PATCH", `/api/groups/${alone.id}`, ada, { humanIds: [adaId, beaId] })).status).toBe(200);
    const work = (await peerWork())[0];
    const later = await worked(() => api("POST", `/api/bots/${peer.id}/messages`, ada, { text: "WORKHERE once more", threadId: work.threadId }));
    // what the work itself answered before is that room's past; the private chat is not
    for (const turn of later) expect(turn.given).not.toMatch(new RegExp(`keep ${NOTE}`, "i"));
    expect(later[0]!.goesOn).toBe(false);
  }, 300_000);

  const goal = (group: any, text: string) => () => api("POST", `/api/groups/${group.id}/messages`, ada, { text, threadId: group.threadId, mode: "goal" });

  it("lets a room with a goal hand on more work after someone joined, on a fresh session", async () => {
    await worked(tell(peer, `Again keep ${NOTE}`), NOTE);
    const alone = await room("Goal", [adaId]);
    for (const text of ["GOALQUIET one", "GOALQUIET two"]) {
      const before = await worked(goal(alone, text), "QUIETWORK");
      expect(before.at(-1)!.given).toContain(NOTE);
    }
    expect(await messages(alone.threadId)).not.toContain(NOTE);
    expect((await api("PATCH", `/api/groups/${alone.id}`, ada, { humanIds: [adaId, beaId] })).status).toBe(200);
    const third = await worked(goal(alone, "GOALTELL three"));
    expect(third[0]!.goesOn).toBe(false);
    for (const turn of third) expect(turn.given).not.toContain(NOTE);
    const seen = await messages(alone.threadId, bea);
    expect(seen).not.toContain("cannot be shared");
    expect(seen).not.toContain(NOTE);
  }, 240_000);

  it("gives a conversation its own past as its readers of now may see it", async () => {
    await worked(tell(peer, `Yet again keep ${NOTE}`), NOTE);
    const alone = await room("Given again", [adaId]);
    await quiet();
    const before = turns().length;
    expect((await goal(alone, "GOALSLOW one")()).status).toBeLessThan(300);
    await until(() => turns().slice(before).some((turn) => turn.text.includes("SLOWWORK")), () => `no turn: ${log.slice(-3000)}`);
    expect((await api("PATCH", `/api/groups/${alone.id}`, ada, { humanIds: [adaId, beaId] })).status).toBe(200);
    await quiet();
    const tasks = (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === peer.id).tasks;
    const held = await Promise.all(tasks.filter((task: any) => task.openedBy?.threadId === alone.threadId).map((task: any) => messages(task.threadId)));
    expect(held.join()).toContain(`FIRST ${NOTE}`);
    expect(await messages(alone.threadId, bea)).toContain("cannot be shared");
    const next = await worked(goal(alone, "GOALTELL two"));
    expect(next[0]!.goesOn).toBe(false);
    for (const turn of next) expect(turn.given).not.toContain(NOTE);
    expect(await messages(alone.threadId, bea)).not.toContain(NOTE);
  }, 120_000);

  it("names none of the teammate's other chats there, in its notes, a list or a search", async () => {
    const notes = join(home, ".sagax", "workspaces", peer.id, "MEMORY.md");
    const kept = existsSync(notes) ? readFileSync(notes, "utf8") : "";
    writeFileSync(notes, `- 2026-12-01 · from chat "${TITLE} plan" · The harbour opens at six\n`);
    try {
      const shared = await room("Titles", [adaId, beaId]);
      const open = await worked(ask(shared.threadId, shared, "SENDLIST now"), "LISTTITLES");
      for (const turn of open) {
        expect(turn.given).toContain("The harbour opens at six");
        expect(turn.given).not.toContain(TITLE);
      }
      const listings = async () => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === peer.id).tasks
        .filter((task: any) => task.title === "Listing").sort((a: any, b: any) => b.createdAt - a.createdAt);
      const said = await messages((await listings())[0].threadId);
      expect(said).toContain("list_threads:ok");
      expect(said).toContain("session_search:ok");
      expect(said).not.toContain(TITLE);
      // the person alone reads: all of it, as it was
      const alone = await room("Titles alone", [adaId]);
      for (const turn of await worked(ask(alone.threadId, alone, "SENDLIST now"), "LISTTITLES")) expect(turn.given).toContain(`${TITLE} plan`);
      expect(await messages((await listings())[0].threadId)).toMatch(new RegExp(`list_threads:ok ${TITLE}.*session_search:ok ${TITLE}`));
    } finally { writeFileSync(notes, kept); }
  }, 120_000);

  it("lets it hand on more work after another room it drew on was archived", async () => {
    const other = await room("Elsewhere", [adaId, beaId], peer);
    await worked(ask(other.threadId, other, `Everyone here keeps ${NOTE}`), NOTE);
    const shared = await room("Goal beside", [adaId, beaId]);
    expect((await worked(goal(shared, "GOALQUIET one"), "QUIETWORK"))[0]!.given).toContain(NOTE);
    await quiet();
    await stop();
    // no screen closes a whole room today; an older file may hold a closed one
    const file = join(home, ".sagax", "groups.json");
    const kept = JSON.parse(readFileSync(file, "utf8"));
    kept.find((group: any) => group.id === other.id).archivedAt = Date.now();
    writeFileSync(file, JSON.stringify(kept));
    await start();
    const later = await worked(goal(shared, "GOALTELL two"));
    expect(later[0]!.goesOn).toBe(false);
    expect(later[0]!.given).not.toContain(NOTE);
    expect(await messages(shared.threadId, bea)).not.toContain("cannot be shared");
  }, 240_000);

  it("lets a one-way send that runs when someone joins finish, and withholds its receipt alone", async () => {
    await worked(tell(peer, `Once more keep ${NOTE}`), NOTE);
    const alone = await room("One way", [adaId]);
    await quiet();
    const before = turns().length;
    expect((await ask(alone.threadId, alone, "SENDSLOW now")()).status).toBeLessThan(300);
    await until(() => turns().slice(before).some((turn) => turn.text.includes("SLOWWORK")), () => `no turn: ${log.slice(-3000)}`);
    expect((await api("PATCH", `/api/groups/${alone.id}`, ada, { humanIds: [adaId, beaId] })).status).toBe(200);
    await quiet();
    const work = (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === peer.id).tasks.find((task: any) => task.title === "Slow");
    const own = await messages(work.threadId);
    expect(own).toContain(`REPEATED ${NOTE}`);
    expect(own).not.toContain("Send failed");
    const seen = await settled(alone.threadId, bea);
    expect(seen).toContain("cannot be shared in a room with other people");
    expect(seen).not.toContain(NOTE);
  }, 240_000);

  it("keeps it out of a routine that posts to a room", async () => {
    const shared = await room("Reports", [adaId, beaId], peer);
    const made = await api("POST", "/api/routines", ada, { name: "Report", botId: peer.id, prompt: "ROUTINEWORK now", enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 86_400_000 } });
    expect(made.status, made.text).toBeLessThan(300);
    await quiet();
    await stop();
    // only a confirmed card in the room names it as the place; here the file does
    const file = join(home, ".sagax", "routines.json");
    const kept = JSON.parse(readFileSync(file, "utf8"));
    kept.routines.find((routine: any) => routine.id === made.body.routine.id).sourceThreadId = shared.threadId;
    writeFileSync(file, JSON.stringify(kept));
    await start();
    for (const turn of await worked(() => api("POST", `/api/routines/${made.body.routine.id}/run`, ada, {}), "ROUTINEWORK")) expect(turn.given).not.toContain(NOTE);
    expect(await messages(shared.threadId, bea)).not.toContain(NOTE);
  }, 180_000);
});
