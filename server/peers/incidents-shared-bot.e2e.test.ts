// D-20261210-003. On an organization server a run fails in a person's
// private conversation with a bot another person shared with them. The
// incident report (the thread's title, the person's request, the bot's last
// reply, a link to the thread) is that person's to read: it goes to THEIR Primary
// Bot, or to them as the incident notification when they have none. The
// bot's owner hears nothing of it: no "Team incidents" thread, no line, no
// notification. A failure in the owner's own conversation with the same bot
// still reaches the owner's Primary Bot, as before.
//
// The real organization server (an isolated fixture: its own temporary home,
// a fake Perspicax and a fake engine that crashes exactly the runs armed).
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";
import { openSse } from "../testing/sse.ts";

const owner = { sub: "incident-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "incident-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;
const model = { modelSelection: { instanceId: "claude", model: "fake-model" } };
const REQUEST = "The harbor survey is due on the ninth";

/** Two people on one organization server. The fake engine crashes the next
 * real turn each time `arm()` is called; every other turn runs slow, dumps
 * what it was given to `<thread>.json` and stays live. */
async function world() {
  const dir = mkdtempSync(join(tmpdir(), "incident-shared-"));
  const flag = join(dir, "crash-next");
  const wrapper = join(dir, "cli.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    'import { existsSync, readFileSync, rmSync } from "node:fs";',
    'import { join } from "node:path";',
    'const at = process.argv.indexOf("--mcp-config");',
    'const thread = at < 0 ? "probe" : JSON.parse(readFileSync(process.argv[at + 1], "utf8")).mcpServers?.agents?.env?.SAGAX_THREAD_ID ?? "probe";',
    `const flag = ${JSON.stringify(flag)};`,
    'let mode = "happy";',
    'if (thread !== "probe") { mode = existsSync(flag) ? "exit-early" : "slow"; rmSync(flag, { force: true }); }',
    "process.env.FAKE_CLAUDE_MODE = mode;",
    `process.env.FAKE_CLAUDE_SLOW_FINISH_GATE = join(${JSON.stringify(dir)}, thread + ".gate");`,
    `process.env.FAKE_CLAUDE_DUMP = join(${JSON.stringify(dir)}, thread + ".json");`,
    `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), "server/testing/fake-claude-cli.ts")).href)});`,
  ].join("\n"), { mode: 0o700 });
  const org = await startOrgServer({
    user: owner, directory: [owner, other],
    env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key" },
    instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: wrapper, fullAuto: false, requireApiKey: true } } },
  });
  const { api, signIn, base } = org;
  const a = await signIn(owner);
  const b = await signIn(other);
  await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
  const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
  const beck = people.find((person) => person.login === "beck")!;
  const newBot = async (who: Auth, name: string, primary = false) => {
    const bot = (await api("POST", "/api/bots", who, { name, ...model })).body.bot as { id: string; threadId: string };
    expect((await api("PATCH", `/api/bots/${bot.id}`, who, { ...model, ...(primary ? { chiefOfStaff: true } : {}) })).status).toBe(200);
    return bot;
  };
  const chief = await newBot(a, "Chief", true);
  const shared = await newBot(a, "Shared");
  expect((await api("PUT", `/api/bots/${shared.id}/grants`, a, { target: `user:${beck.principalId}`, level: "use" })).status).toBe(200);
  type Task = { threadId: string; title?: string };
  const botsOf = async (who: Auth) => (await api("GET", "/api/bots", who)).body.bots as Array<{ id: string; tasks?: Task[] }>;
  const messages = async (who: Auth, threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=100`, who)).body.messages as any[];
  /** Everything a person reads in the conversations of the bots they see. */
  const reads = async (who: Auth) => {
    const out: unknown[] = [];
    for (const bot of await botsOf(who)) for (const task of bot.tasks ?? []) out.push(task.title, await messages(who, task.threadId));
    return JSON.stringify(out);
  };
  const incidentsOf = async (who: Auth, botId: string) => (await botsOf(who)).find((bot) => bot.id === botId)?.tasks?.find((task) => task.title === "Team incidents")?.threadId;
  /** A run that crashes in `who`'s own conversation with the shared bot. */
  const crash = async (who: Auth, text: string) => {
    writeFileSync(flag, "1");
    const sent = await api("POST", `/api/bots/${shared.id}/messages`, who, { sendId: randomUUID(), text });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    const threadId = sent.body.threadId as string;
    await expect.poll(async () => (await messages(who, threadId)).some((m) => m.kind === "activity" && /exit_before_result|error/i.test(m.tool?.name ?? "")), { timeout: 20_000 }).toBe(true);
    return threadId;
  };
  const dump = async (threadId: string) => {
    const file = join(dir, `${threadId}.json`);
    await expect.poll(() => existsSync(file), { timeout: 20_000 }).toBe(true);
    return JSON.parse(readFileSync(file, "utf8"));
  };
  return { org, api, base, a, b, chief, shared, beck, crashNext: () => writeFileSync(flag, "1"), newBot, botsOf, messages, reads, incidentsOf, crash, dump, close: async () => { await org.close(); removeTempDir(dir); } };
}

it.skipIf(process.platform === "win32")("a failed run in a person's conversation with a shared bot is reported to that person's Primary Bot, never the owner's", async () => {
  const w = await world();
  try {
    const { api, a, b, chief, shared } = w;
    const helper = await w.newBot(b, "Helper", true);
    const theirs = await w.crash(b, REQUEST);
    expect((await api("GET", `/api/threads/${theirs}/messages`, a)).status, "the owner cannot open the person's conversation").toBe(404);

    // the person's own Primary Bot gets the report: the line with a link to their thread, and a turn of its own
    await expect.poll(() => w.incidentsOf(b, helper.id), { timeout: 20_000 }).toBeTruthy();
    const incidents = (await w.incidentsOf(b, helper.id))!;
    await expect.poll(async () => (await w.messages(b, incidents)).some((m) => m.kind === "activity" && (m.tool?.name ?? "").startsWith("Incident: Shared's run ")
      && m.threadRef?.threadId === theirs && m.threadRef?.botId === shared.id), { timeout: 10_000 }).toBe(true);
    const turn = await w.dump(incidents);
    expect(JSON.stringify(turn)).toContain("Incident report from Sagax");
    expect(JSON.stringify(turn)).toContain(`The request there was: \\"${REQUEST}\\"`);
    // D-20261210-012: that Primary Bot cannot run a thread of a bot that is only shared with its person, so its
    // report asks for no retry and gives no thread id to retry (the assertion on that id went with it)
    expect(JSON.stringify(turn)).not.toContain(`retry_thread with bot_id \\"${shared.id}\\"`);
    expect(JSON.stringify(turn)).toContain("the run failed in their conversation with Shared and that they can ask again there");

    // the owner's Primary Bot gains nothing: no incident thread, and nothing the owner reads names the person's conversation
    expect(await w.incidentsOf(a, chief.id)).toBeUndefined();
    expect((await w.botsOf(a)).find((bot) => bot.id === chief.id)?.tasks?.some((task) => task.title === "Ops incidents")).not.toBe(true);
    const ownerReads = await w.reads(a);
    expect(ownerReads).not.toContain("harbor survey");
    expect(ownerReads).not.toContain(theirs);
    expect(ownerReads).not.toContain("Incident:");

    // the owner's own failure on the same bot is reported to the owner's Primary Bot, as before
    const mine = await w.crash(a, "Count the lighthouse lamps");
    await expect.poll(() => w.incidentsOf(a, chief.id), { timeout: 20_000 }).toBeTruthy();
    const ownersIncidents = (await w.incidentsOf(a, chief.id))!;
    await expect.poll(async () => (await w.messages(a, ownersIncidents)).some((m) => m.kind === "activity" && (m.tool?.name ?? "").startsWith("Incident: Shared's run ")
      && m.threadRef?.threadId === mine), { timeout: 10_000 }).toBe(true);
    const ownersTurn = JSON.stringify(await w.dump(ownersIncidents));
    expect(ownersTurn).toContain("Count the lighthouse lamps");
    expect(ownersTurn).toContain(`retry_thread with bot_id \\"${shared.id}\\" and thread_id \\"${mine}\\"`);
    expect(ownersTurn).not.toContain("they can ask again there");
    // and the person reads nothing of the owner's
    const personReads = await w.reads(b);
    expect(personReads).not.toContain("lighthouse lamps");
    expect(personReads).not.toContain(mine);
  } finally {
    await w.close();
  }
}, 120_000);

it.skipIf(process.platform === "win32")("a person without a Primary Bot is told by the incident notification, and the owner hears nothing", async () => {
  const w = await world();
  try {
    const { api, base, a, b, chief, shared } = w;
    const ownerStream = await openSse(`${base}/api/events`, { cookie: a.cookie });
    const personStream = await openSse(`${base}/api/events`, { cookie: b.cookie });
    try {
      const theirs = await w.crash(b, REQUEST);
      const told = await personStream.until((frame) => frame.kind === "notify" && frame.notification?.kind === "incident" && frame.notification?.threadId === theirs, 20_000);
      expect(told.notification.botId).toBe(shared.id);
      // a silence is only worth something beside the noise: a change of the owner's own bot reaches the owner's
      // stream after the failure, so the stream was live when a frame about the person's run would have been sent
      const name = `Barrier ${randomUUID().slice(0, 8)}`;
      expect((await api("PATCH", `/api/bots/${chief.id}`, a, { name })).status).toBe(200);
      await ownerStream.until((frame) => frame.kind === "bot" && frame.bot?.name === name, 10_000);
      const heard = JSON.stringify(ownerStream.frames.filter((frame) => frame.kind === "notify" || frame.kind === "message"));
      expect(heard).not.toContain(theirs);
      expect(heard).not.toContain("harbor survey");
      expect(ownerStream.frames.some((frame) => frame.kind === "notify" && frame.notification?.kind === "incident")).toBe(false);
      expect(await w.incidentsOf(a, chief.id)).toBeUndefined();
      const ownerReads = await w.reads(a);
      expect(ownerReads).not.toContain("harbor survey");
      expect(ownerReads).not.toContain(theirs);
    } finally {
      ownerStream.close();
      personStream.close();
    }
  } finally {
    await w.close();
  }
}, 120_000);

// The owner places the shared bot, then leaves. A real failing room turn
// must still carry the admitted writer through to the report (#7396).
it.skipIf(process.platform === "win32")("the writer hears of the room failure after the bot owner leaves", async () => {
  const w = await world();
  try {
    const { api, a, b, shared, chief } = w;
    const helper = await w.newBot(b, "Helper", true);
    const name = "Moon harbor";
    const made = await api("POST", "/api/groups", a, {
      name, memberIds: [shared.id], humanIds: [w.beck.principalId],
      setup: { defaultResponder: { kind: "member", botId: shared.id } },
    });
    expect(made.status).toBe(201);
    const room = made.body.group;
    expect((await api("POST", `/api/groups/${room.id}/leave`, a, {})).status).toBe(200);
    w.crashNext();
    expect((await api("POST", `/api/groups/${room.id}/messages`, b, {
      threadId: room.threadId, text: REQUEST, sendId: randomUUID(),
    })).status).toBe(202);
    await expect.poll(() => w.incidentsOf(b, helper.id), { timeout: 20_000 }).toBeTruthy();
    const incidents = (await w.incidentsOf(b, helper.id))!;
    expect((await w.messages(b, incidents)).some((line) => line.threadRef?.threadId === room.threadId)).toBe(true);
    expect(await w.incidentsOf(a, chief.id)).toBeUndefined();
    const outside = await w.reads(a);
    for (const detail of [name, room.threadId, REQUEST]) expect(outside.includes(detail)).toBe(false);
  } finally {
    await w.close();
  }
}, 60_000);
