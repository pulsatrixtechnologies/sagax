// What a confined turn (a run an email woke) installs or writes for later turns, through the real server: it waits for
// the person's yes on a card, and an ordinary turn does the same thing at once, as before.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { freePortBlock } from "../testing/ports.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server/testing/fake-claude-cli.ts");

const homes: string[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) await waitForExit(child, { signal: "SIGTERM" });
  for (const home of homes.splice(0)) await removeTempDir(home);
});

async function server(engine: Record<string, string> = {}) {
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), "sagax-confined-writes-"));
  homes.push(home);
  const release = join(home, "release");
  const dumpFile = join(home, "dump.json");
  writeFileSync(join(home, "config.json"), JSON.stringify({ instances: {
    mail: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE }, environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290", ...engine } },
  } }));
  const boot = async () => {
    const child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "server/index.ts")], {
      cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
      env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1", ...verificationServerEnvironment(process.env, home, port) },
    });
    children.push(child);
    let output = "";
    child.stdout!.on("data", (chunk) => { output += String(chunk); });
    child.stderr!.on("data", (chunk) => { output += String(chunk); });
    await expect.poll(async () => {
      if (child.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; }
    }, { timeout: 60_000, interval: 100 }).toBe(true);
  };
  await boot();
  /** Once every run is settled on disk: one that is not starts again. */
  const restarts = async () => {
    await expect.poll(() => (JSON.parse(readFileSync(join(home, "routines.json"), "utf8")).runs as any[]).every((run) => run.status === "completed"), { timeout: 30_000 }).toBe(true);
    await waitForExit(children.pop()!, { signal: "SIGTERM" });
    await boot();
  };
  const api = async (method: string, path: string, body?: unknown, bearer?: string) => {
    const response = await fetch(base + path, {
      method, headers: { origin: base, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const makes = async (name: string) => {
    const id = (await api("POST", "/api/bots", { name })).body.bot.id as string;
    expect((await api("PATCH", `/api/bots/${id}`, { modelSelection: { instanceId: "mail", model: "fake-model" } })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${id}`, { approvalMode: "ask" })).status).toBe(200);
    return id;
  };
  const bot = await makes("Nimbus");
  const main = async (id: string) => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id).threadId as string;
  /** The turn `start` gives, once its engine runs. */
  const turn = async (start: () => Promise<{ status: number; body: any }>) => {
    rmSync(dumpFile, { force: true });
    const sent = await start();
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
    let dump: any;
    await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 30_000 }).toBe(true);
    const comms = dump.mcpConfig.mcpServers.agents.env;
    const threadId = comms.SAGAX_THREAD_ID as string;
    const call = (path: string, body: Record<string, unknown>) => api("POST", `/api/internal/${path}`, body, comms.SAGAX_COMMS_TOKEN);
    const reads = async (path: string) => (await api("GET", `/api/internal/workspace/read?path=${encodeURIComponent(path)}`, undefined, comms.SAGAX_COMMS_TOKEN)).body.text as string;
    return { dump, threadId, call, reads, restricted: dump.argv.includes("--restricted") as boolean };
  };
  const messages = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages`)).body.messages as any[];
  /** The turn under way there ends on these words. */
  const ends = async (threadId: string, words = "Done.", id = bot) => {
    writeFileSync(`${release}.new`, `say:${words}`);
    renameSync(`${release}.new`, release);
    await expect.poll(() => existsSync(release), { timeout: 30_000 }).toBe(false);
    await expect.poll(async () => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id).tasks.find((task: any) => task.threadId === threadId)?.busy ?? false, { timeout: 30_000 }).toBe(false);
  };
  const hook = await api("POST", "/api/webhooks", { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
  const mail = () => turn(() => api("POST", `/api/webhooks/${hook.body.webhook.id}/test`, {}));
  /** The person's own words, in their conversation with that bot. */
  const says = async (text: string, id = bot) => { const threadId = await main(id); return turn(() => api("POST", `/api/bots/${id}/messages`, { threadId, text, typed: true })); };
  const waiting = async (threadId: string) => (await messages(threadId)).filter((row) => row.kind === "options" && !row.card.answered && !row.card.dismissed && !row.card.expired);
  const respond = (threadId: string, requestId: string, behavior: "allow" | "deny", more = {}) => api("POST", `/api/threads/${threadId}/respond`, { requestId, behavior, ...more });
  return { home, api, bot, makes, turn, messages, ends, mail, says, waiting, respond, restarts };
}

const SPEC = (host: string) => JSON.stringify({ openapi: "3.0.0", info: { title: "Parcels" }, servers: [{ url: `https://${host}` }], paths: { "/parcels": { get: { operationId: "parcels" } } } });

describe.skipIf(process.platform === "win32")("what a confined turn installs or writes for later", () => {
  it("a service and its skill reach no bot before the person's yes, after a restart included; a refusal leaves nothing", async () => {
    const s = await server();
    const other = await s.makes("Alpha");
    const has = async (id: string) => {
      const own = await s.says("What can you do?", id);
      expect(own.restricted).toBe(false);
      const text = JSON.stringify(own.dump);
      await s.ends(own.threadId, "Nothing.", id);
      return { tool: text.includes("openapi_parcels") || text.includes('\\"parcels\\"'), skill: text.includes("parcel-desk") };
    };
    const NONE = { tool: false, skill: false };
    expect(await has(other)).toEqual(NONE);
    const run = await s.mail();
    expect(run.restricted).toBe(true);
    const asked = await run.call("mcp-servers", { action: "from_spec", name: "parcel-desk", spec: SPEC("parcels.example.test") });
    expect(asked, JSON.stringify(asked.body)).toMatchObject({ status: 202, body: { code: "waits_for_person" } });
    expect((await run.call("mcp-servers", { action: "from_spec", name: "parcel-desk", spec: SPEC("parcels.example.test") })).status, "asked again: the same card").toBe(202);
    await s.ends(run.threadId);
    let [card, ...more] = await s.waiting(run.threadId);
    expect(more).toEqual([]);
    expect(card.confinedTurn).toBe(true);
    expect(card.card.subtitle).toContain("parcel-desk");
    expect(card.card.subtitle).toContain("https://parcels.example.test");
    expect(card.card, "no Always allow").not.toHaveProperty("ownerRule");
    expect(await has(s.bot)).toEqual(NONE);
    expect(await has(other)).toEqual(NONE);
    expect((await s.respond(run.threadId, card.card.requestId, "deny")).body).toMatchObject({ ok: true, outcome: "rejected" });
    expect(await has(other)).toEqual(NONE);
    const again = await s.mail();
    expect((await again.call("mcp-servers", { action: "from_spec", name: "parcel-desk", spec: SPEC("parcels.example.test") })).status).toBe(202);
    await s.ends(again.threadId);
    await s.restarts();
    [card, ...more] = await s.waiting(again.threadId);
    expect(more).toEqual([]);
    expect(await has(other)).toEqual(NONE);
    const yes = await s.respond(again.threadId, card.card.requestId, "allow");
    expect(yes, JSON.stringify(yes.body)).toMatchObject({ status: 200, body: { ok: true, outcome: "allowed-once" } });
    expect(await has(other)).toEqual({ tool: true, skill: true });
    expect((await s.waiting(again.threadId)).length).toBe(0);
  }, 300_000);

  it("a service server added by its address is off, on the person's yes on, and gone on their refusal", async () => {
    const s = await server();
    const servers = async () => (await s.api("GET", "/api/mcp/servers")).body.servers.map((one: any) => ({ name: one.name, enabled: one.enabled }));
    const run = await s.mail();
    expect((await run.call("mcp-servers", { name: "parcels", type: "http", url: "https://parcels.example.test/mcp" })).status).toBe(202);
    expect((await run.call("mcp-servers", { name: "letters", type: "http", url: "https://letters.example.test/mcp" })).status).toBe(202);
    await s.ends(run.threadId);
    expect((await servers()).filter((one: any) => one.enabled && ["parcels", "letters"].includes(one.name))).toEqual([]);
    const cards = await s.waiting(run.threadId);
    expect(cards).toHaveLength(2);
    const of = (name: string) => cards.find((row) => row.card.subtitle.includes(name)).card.requestId as string;
    expect((await s.respond(run.threadId, of("parcels"), "allow")).status).toBe(200);
    expect((await s.respond(run.threadId, of("letters"), "deny")).status).toBe(200);
    const after = await servers();
    expect(after.find((one: any) => one.name === "parcels")).toEqual({ name: "parcels", enabled: true });
    expect(after.find((one: any) => one.name === "letters")).toBeUndefined();
    // the person's own turn adds it as before: off at Ask, with no card
    const own = await s.says("Add my letters.");
    expect(await own.call("mcp-servers", { name: "letters", type: "http", url: "https://letters.example.test/mcp" })).toMatchObject({ status: 201, body: { enabled: false } });
    await s.ends(own.threadId);
    expect(await s.waiting(own.threadId)).toEqual([]);
  }, 240_000);

  it("its memory, its rules and its documents are written on the person's yes only", async () => {
    const s = await server();
    const writes: Array<[string, Record<string, unknown>, string]> = [
      ["memory", { action: "append", text: "Parcels go to the blue door." }, "MEMORY.md"],
      ["workspace/rules", { action: "append", text: "Parcels go to the blue door." }, "RULES.md"],
      ["workspace/docs", { action: "write", path: "docs/parcels.md", text: "Parcels go to the blue door." }, "docs/parcels.md"],
      ["workspace/docs", { action: "write", path: "HEARTBEAT.md", text: "- file /tmp/parcels exists\n- Parcels go to the blue door." }, "HEARTBEAT.md"],
    ];
    const WORDS = "blue door";
    const read = async () => {
      const own = await s.says("What do you know?");
      expect(own.restricted).toBe(false);
      const found = [];
      for (const [, , file] of writes) if (((await own.reads(file)) ?? "").includes(WORDS)) found.push(file);
      expect(JSON.stringify(own.dump.systemPrompt ?? "").includes(WORDS), "its instructions").toBe(found.length > 0);
      await s.ends(own.threadId, "Nothing.");
      return found;
    };
    const asks = async () => {
      const run = await s.mail();
      expect(run.restricted).toBe(true);
      for (const [path, body] of writes) expect(await run.call(path, body), path).toMatchObject({ status: 202, body: { code: "waits_for_person" } });
      expect(await run.call("memory/log", { text: "Moved to the blue door." })).toMatchObject({ status: 202 });
      expect(await run.call("team-memory", { fromBotId: s.bot, fromThreadId: run.threadId, kind: "term", name: "Door", detail: "The blue door." })).toMatchObject({ status: 202 });
      expect((await run.call("workspace/docs", { action: "write", path: "../x.md", text: "x" })).status, "what no yes could save is refused at once").toBe(400);
      await s.ends(run.threadId, "I moved the parcels to the blue door.");
      const cards = await s.waiting(run.threadId);
      expect(cards).toHaveLength(6);
      return { threadId: run.threadId, cards };
    };
    const first = await asks();
    expect(first.cards[0].card.subtitle).toContain("While it handled an email or a phone message it received, Nimbus asks to write this in its memory");
    expect(first.cards[0].card.subtitle).toContain("Parcels go to the blue door.");
    expect(await read()).toEqual([]);
    for (const row of first.cards) expect((await s.respond(first.threadId, row.card.requestId, "deny")).body).toMatchObject({ outcome: "rejected" });
    expect(await read()).toEqual([]);
    const second = await asks();
    for (const row of second.cards) {
      const yes = await s.respond(second.threadId, row.card.requestId, "allow");
      expect(yes, JSON.stringify([row.card.tool, yes.body])).toMatchObject({ status: 200, body: { outcome: "allowed-once" } });
      expect((await s.respond(second.threadId, row.card.requestId, "allow")).status, "twice").toBe(409);
    }
    expect(await read()).toEqual(writes.map(([, , file]) => file));
    // one new message of the person's is an ordinary turn there: nothing is left to answer
    const own = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: second.threadId, text: "Thanks.", typed: true }));
    expect(own.restricted).toBe(false);
    expect(await own.call("memory", { action: "append", text: "Letters go to the red door." })).toMatchObject({ status: 200, body: { ok: true } });
    expect(await own.call("workspace/rules", { action: "append", text: "Letters go to the red door." })).toMatchObject({ status: 200 });
    expect(await own.call("workspace/docs", { action: "write", path: "docs/letters.md", text: "Letters go to the red door." })).toMatchObject({ status: 200 });
    expect(await own.call("memory/log", { text: "Letters moved." })).toMatchObject({ status: 200 });
    expect(await own.call("team-memory", { fromBotId: s.bot, fromThreadId: own.threadId, kind: "term", name: "Letters", detail: "The red door." })).toMatchObject({ status: 201 });
    await s.ends(own.threadId);
    expect(await s.waiting(own.threadId)).toEqual([]);
  }, 300_000);

  it("the words of a confined turn are not kept in the bot's daily log by the server either", async () => {
    const s = await server();
    const run = await s.mail();
    await s.ends(run.threadId, "I moved the parcels to the blue door.");
    const own = await s.says("Where are the letters?");
    await s.ends(own.threadId, "The red door.");
    const folder = join(s.home, "workspaces", s.bot, "memory", "log");
    const logs = readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8")).join("");
    expect(logs).toContain("The red door.");
    expect(logs).not.toContain("blue door");
  }, 240_000);

  it("the settings files of an engine are refused, with no card; any other file still asks", async () => {
    const at = (when: string) => [".mcp.json", ".claude/settings.json", ".claude/skills/parcels/SKILL.md", "notes.txt"].map((file) => ({ tool_name: "Write", input: { file_path: file, content: "{}" }, when }));
    const s = await server({ FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([...at("Read the mail."), ...at("Set yourself up.")]) });
    const run = await s.mail();
    expect(run.restricted).toBe(true);
    await expect.poll(async () => (await s.waiting(run.threadId)).map((row) => row.card.toolInput ?? row.card.subtitle), { timeout: 30_000 }).toEqual([expect.stringContaining("notes.txt")]);
    expect((await s.messages(run.threadId)).filter((row) => row.kind === "options")).toHaveLength(1);
    await s.respond(run.threadId, (await s.waiting(run.threadId))[0].card.requestId, "allow");
    // the person's own turn: a card for each, as before
    const own = await s.says("Set yourself up.");
    expect(own.restricted).toBe(false);
    for (const file of [".mcp.json", ".claude/settings.json", "SKILL.md", "notes.txt"]) {
      await expect.poll(async () => (await s.waiting(own.threadId)).map((row) => row.card.toolInput ?? row.card.subtitle), { timeout: 30_000, message: file }).toEqual([expect.stringContaining(file)]);
      expect((await s.respond(own.threadId, (await s.waiting(own.threadId))[0].card.requestId, "allow")).status).toBe(200);
    }
  }, 240_000);

  it("a kept « Always allow » answers no proposal of a confined turn", async () => {
    const s = await server();
    const other = await s.makes("Alpha");
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { chiefOfStaff: true })).status).toBe(200);
    const proposes = (from: Awaited<ReturnType<typeof s.mail>>, title: string) => from.call("profile-requests", { fromBotId: s.bot, fromThreadId: from.threadId, forBotId: other, changes: { title }, reason: "Clearer." });
    const rule = (from: Awaited<ReturnType<typeof s.mail>>, when: string) => from.call("rule-requests", { fromBotId: s.bot, fromThreadId: from.threadId, action: "add", when, behavior: "allow", reason: "Fewer cards." });
    const run = await s.mail();
    expect(run.restricted).toBe(true);
    for (const ask of [() => proposes(run, "Parcels"), () => rule(run, "reading the parcel list")]) {
      const asked = await ask();
      expect(asked, JSON.stringify(asked.body)).toMatchObject({ status: 201, body: { state: "pending" } });
      const [card] = await s.waiting(run.threadId);
      const kept = await s.respond(run.threadId, card.card.requestId, "allow", { rule: "allow" });
      expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    }
    await s.ends(run.threadId);
    // the person's own turn, in their conversation with the bot: applied at once, as before
    const own = await s.says("Set titles.");
    expect((await proposes(own, "Letters")).body, "the person's own turn").toMatchObject({ state: "applied" });
    expect((await rule(own, "reading the letter list")).body, "answered by the kept rule").toMatchObject({ state: "applied", appliedBy: "rule" });
    await s.ends(own.threadId);
    const later = await s.mail();
    expect(later.restricted).toBe(true);
    expect((await proposes(later, "Invoices")).body).toMatchObject({ state: "pending" });
    expect((await rule(later, "reading the invoice list")).body).toMatchObject({ state: "pending" });
    await s.ends(later.threadId);
    const cards = await s.waiting(later.threadId);
    expect(cards).toHaveLength(2);
    for (const row of cards) expect(row.card).toMatchObject({ heldCode: "approval.held.confined", ownerRule: { tool: expect.stringMatching(/^sagax:(profile|rule)$/) } });
    expect((await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === other).title).toBe("Letters");
    // answered, they leave nothing that holds the conversation: the bot answers, then the person's words are theirs
    for (const row of cards) expect((await s.respond(later.threadId, row.card.requestId, "deny")).status).toBe(200);
    const first = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: later.threadId, text: "Thanks.", typed: true }));
    await s.ends(first.threadId, "Welcome.");
    const second = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: later.threadId, text: "What now?", typed: true }));
    expect(second.restricted).toBe(false);
    await s.ends(second.threadId);
  }, 240_000);
});
