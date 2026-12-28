// Who sees a bot's waits in its panel (GET /api/bots/:id/task-list), on a real
// organization server with the fake provider and the fake engine. Bob owns the
// bot and is an organization admin, Ana and Carl may use it, Dan may not.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { startOrgServer, type Auth, type OrgServer } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-claude-cli.ts");
const person = (name: string, role: "admin" | "employee"): FakeOidcUser =>
  ({ sub: `01J9WP${name.toUpperCase().padEnd(20, "0")}`, email: `${name}@example.test`, name, preferred_username: name, role });
const PEOPLE = { bob: person("bob", "admin"), ana: person("ana", "employee"), carl: person("carl", "employee"), dan: person("dan", "employee") };
type Name = keyof typeof PEOPLE;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(process.platform === "win32")("the waits in a bot's panel on an organization server", () => {
  let server: OrgServer;
  const auth = {} as Record<Name, Auth>;
  let botId = "";
  let seededAt = 0;
  let carlBot = { id: "", threadId: "" };
  const threads = { bob: "", anaOpen: "", anaPrivate: "", anaGone: "", carl: "" };
  const dumpFile = () => join(server.home, "hold-dump.json");
  const doneFile = (key: string) => join(server.home, `${key}.done`);

  async function until<T>(read: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = await read();
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`timed out. server log:\n${server.log().slice(-3000)}`);
      await sleep(150);
    }
  }
  const taskList = (who?: Auth) => server.api("GET", `/api/bots/${botId}/task-list`, who);
  const labels = async (who: Auth) => {
    const got = await taskList(who);
    expect(got.status).toBe(200);
    for (const wait of got.body.waits ?? []) expect(Object.keys(wait).sort()).toEqual(["id", "label"]);
    return ((got.body.waits ?? []) as Array<{ label: string }>).map((wait) => wait.label).sort();
  };
  /** What `act` reads for the person whose turn is held in this thread. */
  async function actAs(who: Auth, bot: string, threadId: string, path: string) {
    writeFileSync(dumpFile(), "");
    const sent = await server.api("POST", `/api/bots/${bot}/messages`, who, { text: "hold", threadId });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    const token = await until(async () => {
      try { return JSON.parse(readFileSync(dumpFile(), "utf8")).mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN as string; } catch { return null; }
    });
    try {
      const res = await fetch(`${server.base}/api/internal/act`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ method: "GET", path }),
      });
      const body = await res.json() as { text?: string };
      return { status: res.status, text: String(body.text ?? ""), raw: JSON.stringify(body) };
    } finally {
      await server.api("POST", `/api/bots/${bot}/interrupt`, who, { threadId });
    }
  }
  async function stream(who: Auth) {
    const { body } = await server.api("POST", "/api/auth/stream-ticket", who, {});
    let text = "";
    const req = request(`${server.base}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { headers: { accept: "text/event-stream" } }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { text += chunk; });
    });
    req.on("error", () => undefined);
    req.end();
    await until(async () => text.includes('"kind":"hello"'));
    return { refreshes: () => text.split("\n").filter((line) => line.includes('"kind":"bot.tasks"')), close: () => req.destroy() };
  }

  // Every case starts and closes its own server: cases stay isolated, and each
  // passes alone and in any order.
  beforeEach(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    const hold = { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: "" }, config: { cli: FAKE_CLAUDE, fullAuto: true, requireApiKey: true } };
    server = await startOrgServer({
      user: PEOPLE.bob, prefix: "sagax-wait-panel-", directory: Object.values(PEOPLE), instances: { hold },
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_NO_OFFICIAL_CATALOGS: "1", SAGAX_DISABLE_LIVE_MODEL_LISTS: "1" },
    });
    for (const name of Object.keys(PEOPLE) as Name[]) auth[name] = await server.signIn(PEOPLE[name]);
    const people = await until(async () => {
      const list = (await server.api("GET", "/api/org/directory", auth.bob)).body.people as Array<{ principalId: string; login: string }> | undefined;
      return list?.length === 4 ? list : null;
    });
    const newBot = async (who: Auth, name: string) => {
      const created = await server.api("POST", "/api/bots", who, { name });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const set = await server.api("PATCH", `/api/bots/${created.body.bot.id}`, who, { modelSelection: { instanceId: "hold", model: "fake-model" } });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      return { id: created.body.bot.id as string, threadId: created.body.bot.threadId as string };
    };
    botId = (await newBot(auth.bob, "Atlas")).id;
    carlBot = await newBot(auth.carl, "Nova");
    for (const login of ["ana", "carl"]) {
      const shared = await server.api("PUT", `/api/bots/${botId}/grants`, auth.bob, { target: `user:${people.find((row) => row.login === login)!.principalId}`, level: "use" });
      expect(shared.status).toBe(200);
    }
    const thread = async (who: Auth, title: string, confidential = false) => {
      const made = await server.api("POST", `/api/bots/${botId}/tasks`, who, { title, ...(confidential ? { confidential } : {}) });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      return made.body.task.threadId as string;
    };
    threads.bob = await thread(auth.bob, "One");
    threads.anaOpen = await thread(auth.ana, "Two");
    threads.anaPrivate = await thread(auth.ana, "Three", true);
    threads.anaGone = await thread(auth.ana, "Four");
    threads.carl = await thread(auth.carl, "Five");
    await sleep(1_000);
    await server.kill("SIGTERM");
    // the waits as the server stores them, each on a file the test creates to end it
    const config = join(server.home, ".sagax", "config.json");
    const saved = JSON.parse(readFileSync(config, "utf8"));
    saved.instances.hold.environment.FAKE_CLAUDE_DUMP = dumpFile();
    writeFileSync(config, JSON.stringify(saved));
    const now = Date.now();
    seededAt = now;
    writeFileSync(join(server.home, ".sagax", "waits.json"), JSON.stringify({ version: 1, waits: Object.entries(threads).map(([key, threadId]) => ({
      id: `wait-${key}`, botId, threadId, label: `label ${key}`, condition: key === "anaOpen" ? { kind: "time_reached", at: now + 1_800_000 } : { kind: "file_exists", path: doneFile(key) },
      createdAt: now, expiresAt: now + 3_600_000, nextCheckAt: now, errors: 0,
    })) }));
    await server.start();
    for (const name of Object.keys(PEOPLE) as Name[]) auth[name] = await server.signIn(PEOPLE[name]);
  }, 180_000);

  afterEach(async () => { await server?.close(); });

  it("gives each person the waits of their own conversations, and no one else's", async () => {
    // the person, in the app: all of theirs, the confidential one included
    expect(await labels(auth.ana)).toEqual(["label anaGone", "label anaOpen", "label anaPrivate"]);
    // another person who uses the bot
    expect(await labels(auth.carl)).toEqual(["label carl"]);
    // the bot's owner, an organization admin
    expect(await labels(auth.bob)).toEqual(["label bob"]);
    // someone without the bot, and no session at all
    expect((await taskList(auth.dan)).status).toBe(404);
    const nobody = await taskList();
    expect(nobody.status).toBe(403);
    expect(JSON.stringify(nobody.body)).not.toContain("label");
  }, 60_000);

  it("gives a bot or an AI client acting for a person what the thread rows give it", async () => {
    const path = `/api/bots/${botId}/task-list`;
    const hers = await actAs(auth.ana, botId, threads.anaOpen, path);
    expect(hers.status, hers.raw).toBe(200);
    expect((JSON.parse(hers.text).waits as Array<{ label: string }>).map((wait) => wait.label).sort()).toEqual(["label anaGone", "label anaOpen"]);
    // another person's bot
    const his = await actAs(auth.carl, carlBot.id, carlBot.threadId, path);
    expect(his.status, his.raw).toBe(200);
    expect((JSON.parse(his.text).waits as Array<{ label: string }>).map((wait) => wait.label)).toEqual(["label carl"]);
    // an AI client: the member API has no task list, and its bot list names no wait
    const client = async (sub: string) => {
      const bearer = server.idp.consoleAssertion({ sub: PEOPLE.ana.sub, aud: server.base, role: "employee", teams: [], claims: (claims: Record<string, unknown>) => ({ ...claims, act: { sub: "perspicax-mcp" } }) });
      const res = await fetch(`${server.base}/api/org/member/${sub}`, { headers: { authorization: `Bearer ${bearer}` } });
      return { status: res.status, text: await res.text() };
    };
    expect((await client(`bots/${botId}/task-list`)).status).toBe(404);
    const listed = await client("bots");
    expect(listed.status, listed.text).toBe(200);
    expect(listed.text).not.toContain("label ana");
  }, 120_000);

  it.each(["anaOpen", "anaGone"] as const)("refreshes the calendar after cancelling %s and keeps the other entries", async (key) => {
    const calendar = async () => {
      const response = await server.api("GET", "/api/calendar-calls", auth.ana);
      expect(response.status).toBe(200);
      return response.body.waits;
    };
    const expected = ["anaOpen", "anaGone", "anaPrivate"].map((name) => ({
      id: `wait-${name}`, botId, label: `label ${name}`,
      kind: name === "anaOpen" ? "check_back" : "wait",
      at: seededAt + (name === "anaOpen" ? 1_800_000 : 3_600_000),
    }));
    const events = await stream(auth.ana);
    try {
      expect(await calendar()).toEqual(expect.arrayContaining(expected));
      expect((await server.api("DELETE", `/api/bots/${botId}/tasks/${threads[key]}`, auth.ana)).status).toBe(200);
      await until(async () => events.refreshes().some(line => line.includes(threads[key])));
      const remaining = await calendar();
      expect(remaining).toHaveLength(2);
      expect(remaining).toEqual(expect.arrayContaining(expected.filter(row => row.id !== `wait-${key}`)));
    } finally {
      events.close();
    }
  });

  it("refreshes only the panel of the person whose wait ended", async () => {
    const streams = { ana: await stream(auth.ana), bob: await stream(auth.bob), carl: await stream(auth.carl) };
    try {
      // Read the conversation's waits before anything is deleted: the server
      // only refreshes the panel of a conversation someone has read.
      expect(await labels(auth.ana)).toEqual(["label anaGone", "label anaOpen", "label anaPrivate"]);
      writeFileSync(doneFile("anaPrivate"), "");
      await until(async () => streams.ana.refreshes().length === 1);
      // a deleted conversation: its person is told, never the bot's owner
      expect((await server.api("DELETE", `/api/bots/${botId}/tasks/${threads.anaGone}`, auth.ana)).status).toBe(200);
      expect(await labels(auth.ana)).toEqual(["label anaOpen"]);
      expect(await labels(auth.bob)).toEqual(["label bob"]);
      await until(async () => streams.ana.refreshes().length === 2);
      await sleep(500);
      expect(streams.bob.refreshes()).toEqual([]);
      expect(streams.carl.refreshes()).toEqual([]);
      for (const line of streams.ana.refreshes()) expect(line).not.toContain("label");
      expect(existsSync(doneFile("bob"))).toBe(false);
    } finally {
      for (const open of Object.values(streams)) open.close();
    }
  }, 90_000);
});
