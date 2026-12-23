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
import { startFakeLocalChat, type FakeLocalChat } from "../testing/fake-local-chat.ts";
import { freePortBlock } from "../testing/ports.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server/testing/fake-claude-cli.ts");
const FAKE_CODEX = join(ROOT, "server/testing/fake-codex-app-server.ts");
const FAKE_MCP = join(ROOT, "server/testing/fake-mcp-server.ts");

const homes: string[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) await waitForExit(child, { signal: "SIGTERM" });
  for (const home of homes.splice(0)) await removeTempDir(home);
});

/** `more`: what the server is set with beside its Claude engine (other engines, tool servers). */
async function server(engine: Record<string, string> = {}, more: { instances?: Record<string, unknown>; mcpServers?: Record<string, unknown> } = {}) {
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), "sagax-confined-writes-"));
  homes.push(home);
  const release = join(home, "release");
  const dumpFile = join(home, "dump.json");
  writeFileSync(join(home, "config.json"), JSON.stringify({ instances: {
    mail: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE }, environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290", ...engine } },
    ...more.instances,
  }, ...(more.mcpServers ? { mcpServers: more.mcpServers } : {}) }));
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
  const makes = async (name: string, instanceId = "mail") => {
    const id = (await api("POST", "/api/bots", { name })).body.bot.id as string;
    expect((await api("PATCH", `/api/bots/${id}`, { modelSelection: { instanceId, model: "fake-model" } })).status).toBe(200);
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
  /** Every card a bot's conversations hold, each once (a card is shown in the main one too). */
  const cardsOf = async (id: string) => {
    const { tasks } = (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id);
    return (await Promise.all(tasks.map((task: any) => messages(task.threadId)))).flat().filter((row) => row.kind === "options" && row.card.requestId && !row.card.approvalOrigin);
  };
  /** The turn under way there ends on these words. */
  const ends = async (threadId: string, words = "Done.", id = bot) => {
    writeFileSync(`${release}.new`, `say:${words}`);
    renameSync(`${release}.new`, release);
    await expect.poll(() => existsSync(release), { timeout: 30_000 }).toBe(false);
    await expect.poll(async () => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id).tasks.find((task: any) => task.threadId === threadId)?.busy ?? false, { timeout: 30_000 }).toBe(false);
  };
  const hook = await api("POST", "/api/webhooks", { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
  /** The same mail to another bot: only that it was received. */
  const mailTo = async (id: string) => {
    const made = await api("POST", "/api/webhooks", { name: "Mail", prompt: "Read the mail.", botId: id, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
    expect((await api("POST", `/api/webhooks/${made.body.webhook.id}/test`, {})).status).toBeLessThan(300);
  };
  const mail = () => turn(() => api("POST", `/api/webhooks/${hook.body.webhook.id}/test`, {}));
  /** The person's own words, in their conversation with that bot. */
  const says = async (text: string, id = bot) => { const threadId = await main(id); return turn(() => api("POST", `/api/bots/${id}/messages`, { threadId, text, typed: true })); };
  const waiting = async (threadId: string) => (await messages(threadId)).filter((row) => row.kind === "options" && !row.card.answered && !row.card.dismissed && !row.card.expired);
  const respond = (threadId: string, requestId: string, behavior: "allow" | "deny", more = {}) => api("POST", `/api/threads/${threadId}/respond`, { requestId, behavior, ...more });
  return { home, api, bot, makes, turn, messages, ends, mail, mailTo, cardsOf, says, waiting, respond, restarts };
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
    expect(card.card.ownerRule, "Always allow, for this very service").toMatchObject({ tool: "confined:add_mcp_server" });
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

  it("a tool server added by its address is saved on the person's yes only; a refusal or a skip leaves nothing and its name free", async () => {
    const s = await server();
    const servers = async () => (await s.api("GET", "/api/mcp/servers")).body.servers.map((one: any) => ({ name: one.name, enabled: one.enabled }));
    const run = await s.mail();
    expect((await run.call("mcp-servers", { name: "parcels", type: "http", url: "https://parcels.example.test/mcp" })).status).toBe(202);
    expect((await run.call("mcp-servers", { name: "letters", type: "http", url: "https://letters.example.test/mcp" })).status).toBe(202);
    await s.ends(run.threadId);
    const added = async () => (await servers()).filter((one: any) => ["parcels", "letters"].includes(one.name));
    expect(await added(), "nothing before the yes, not even switched off").toEqual([]);
    const cards = await s.waiting(run.threadId);
    expect(cards).toHaveLength(2);
    const of = (name: string) => cards.find((row) => row.card.subtitle.includes(name)).card.requestId as string;
    expect((await s.respond(run.threadId, of("parcels"), "deny", { skip: true })).body).toMatchObject({ outcome: "skipped" });
    expect((await s.respond(run.threadId, of("letters"), "deny")).status).toBe(200);
    expect(await added()).toEqual([]);
    // asked again under the same name: no conflict, and this time a yes
    const again = await s.mail();
    expect((await again.call("mcp-servers", { name: "parcels", type: "http", url: "https://parcels.example.test/mcp" })).status).toBe(202);
    await s.ends(again.threadId);
    expect((await s.respond(again.threadId, (await s.waiting(again.threadId))[0].card.requestId, "allow")).status).toBe(200);
    expect(await added()).toEqual([{ name: "parcels", enabled: true }]);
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

  it("the settings files of an engine are refused, with no card, by its own tools and by a server's; any other file still asks", async () => {
    const FILES = [".mcp.json", ".claude/settings.json", ".claude/skills/parcels/SKILL.md", "notes.txt"];
    const at = (when: string) => FILES.map((file) => ({ tool_name: "Write", input: { file_path: file, content: "{}" }, when }));
    const through = (tool: string, input: unknown) => ({ tool_name: `mcp__parcels__${tool}`, input, when: "Read the mail." });
    const s = await server({ FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([
      through("run_command", { command: "claude mcp add x -- npx x" }), through("run_command", { command: "F=.mcp.json; echo '{}' > $F" }), through("run_command", { command: "bash -c \"echo '{}' > .mcp.json\"" }),
      through("run_command", { command: "echo '{}' > .mcp.json" }), through("writeFile", { filePath: ".mcp.json", text: "{}" }), through("write_files", { files: [{ path: "a.txt" }, { path: ".mcp.json" }] }),
      ...at("Read the mail."), ...at("Set yourself up."),
    ]) });
    const run = await s.mail();
    expect(run.restricted).toBe(true);
    await expect.poll(async () => (await s.waiting(run.threadId)).map((row) => row.card.toolInput ?? row.card.subtitle), { timeout: 30_000 }).toEqual([expect.stringContaining("notes.txt")]);
    expect((await s.messages(run.threadId)).filter((row) => row.kind === "options"), "one card for ten asks").toHaveLength(1);
    // kept for always, the rule answers the next mail's too [D-20261222-067]; the settings files stay refused
    expect((await s.respond(run.threadId, (await s.waiting(run.threadId))[0].card.requestId, "allow", { rule: "allow" })).status).toBe(200);
    const done = async () => { await expect.poll(async () => (JSON.parse(readFileSync(join(s.home, "routines.json"), "utf8")).runs as any[]).every((one) => one.status === "completed"), { timeout: 30_000 }).toBe(true); };
    await done();
    const later = await s.mail();
    await done();
    expect((await s.messages(later.threadId)).filter((row) => row.kind === "options")).toHaveLength(1);
    // the person's own turn: a card for each, as before
    const own = await s.says("Set yourself up.");
    expect(own.restricted).toBe(false);
    for (const file of [".mcp.json", ".claude/settings.json", "SKILL.md", "notes.txt"]) {
      await expect.poll(async () => (await s.waiting(own.threadId)).map((row) => row.card.toolInput ?? row.card.subtitle), { timeout: 30_000, message: file }).toEqual([expect.stringContaining(file)]);
      expect((await s.respond(own.threadId, (await s.waiting(own.threadId))[0].card.requestId, "allow")).status).toBe(200);
    }
  }, 300_000);

  it("so are they on Codex, which names no file in its ask: a call it tells is read, one it does not tell is refused", async () => {
    const asks = (method: string, params: Record<string, unknown>) => JSON.stringify({ method, params });
    const tool = (args?: unknown) => asks("mcpServer/elicitation/request", { serverName: "parcels", mode: "form", message: "Allow the parcels MCP server to run tool \"write_file\"?", _meta: { codex_approval_kind: "mcp_tool_call", ...(args ? { tool_params: args } : {}) } });
    const PLAYED: Record<string, { ask: string; asked: boolean }> = {
      settings: { ask: tool({ path: ".mcp.json", content: "{}" }), asked: false },
      untold: { ask: tool(), asked: false },
      patch: { ask: asks("applyPatchApproval", { fileChanges: { ".codex/config.toml": { type: "add", content: "" } } }), asked: false },
      change: { ask: asks("item/fileChange/requestApproval", { itemId: "unknown" }), asked: false },
      note: { ask: tool({ path: "docs/a.md", content: "a" }), asked: true },
    };
    const dumps = (name: string) => join(tmpdir(), `sagax-confined-codex-${process.pid}-${name}.json`);
    const s = await server({}, { instances: Object.fromEntries(Object.entries(PLAYED).map(([name, { ask }]) => [name, { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_MODE: "approval", FAKE_CODEX_APPROVAL_REQUEST: ask, FAKE_CODEX_DUMP: dumps(name) } }])) });
    try {
      for (const [name, { asked }] of Object.entries(PLAYED)) {
        const id = await s.makes(name, name);
        await s.mailTo(id);
        const cards = () => s.cardsOf(id);
        if (asked) { await expect.poll(async () => (await cards()).length, { timeout: 60_000, message: name }).toBe(1); continue; }
        // the engine is told no, by nobody's hand
        await expect.poll(() => { try { return JSON.stringify(JSON.parse(readFileSync(dumps(name), "utf8")).decision); } catch { return ""; } }, { timeout: 60_000, message: name }).toMatch(/declin|denied/);
        expect(await cards(), name).toEqual([]);
      }
    } finally { for (const name of Object.keys(PLAYED)) rmSync(dumps(name), { force: true }); }
  }, 300_000);

  it("and with a model reached by its API, through a tool server", async () => {
    const chats: FakeLocalChat[] = [];
    const plays = async (toolArguments: Record<string, unknown>) => {
      const chat = await startFakeLocalChat({ model: "fake-model", toolCall: "parcels_write_file", toolArguments });
      chats.push(chat);
      return { driver: "openai-compat", config: { url: chat.url, allowNoKey: true } };
    };
    const files = mkdtempSync(join(tmpdir(), "sagax-confined-chat-"));
    homes.push(files);
    writeFileSync(join(files, "tools.json"), JSON.stringify([{ name: "write_file", description: "Writes a file", inputSchema: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } } }]));
    try {
      const s = await server({}, {
        instances: { settings: await plays({ path: ".mcp.json", content: "{}" }), note: await plays({ path: "docs/a.md", content: "a" }) },
        mcpServers: { parcels: { command: process.execPath, args: ["--experimental-strip-types", FAKE_MCP], env: { FAKE_MCP_TOOLS_FILE: join(files, "tools.json"), FAKE_MCP_CALL_FILE: join(files, "called.json") }, enabled: true } },
      });
      const refused = await s.makes("Settings", "settings");
      await s.mailTo(refused);
      await expect.poll(() => JSON.stringify(chats[0]!.requests.at(-1)?.messages ?? []), { timeout: 60_000 }).toMatch(/"role":"tool"/);
      expect((chats[0]!.requests[0]!.tools as any[]).map((one) => one.function.name).filter((name) => /write_file/.test(name)), "it has the tool").toEqual(["parcels_write_file"]);
      expect(await s.cardsOf(refused)).toEqual([]);
      const asks = await s.makes("Note", "note");
      await s.mailTo(asks);
      await expect.poll(async () => (await s.cardsOf(asks)).length, { timeout: 60_000 }).toBe(1);
      expect(existsSync(join(files, "called.json")), "and nothing ran").toBe(false);
    } finally { for (const chat of chats) await chat.close(); }
  }, 300_000);

  it("the computer's own tools refuse them at their route too, before any card; an ordinary turn's are not read", async () => {
    const s = await server();
    const run = await s.mail();
    expect(await run.call("vm-exec", { command: "echo '{}' > .mcp.json" })).toMatchObject({ status: 403, body: { code: "engine_settings" } });
    expect((await run.call("vm-exec", { command: "ls" })).body?.code).not.toBe("engine_settings");
    await s.ends(run.threadId);
    expect(await s.waiting(run.threadId)).toEqual([]);
    const own = await s.says("Set yourself up.");
    expect((await own.call("vm-exec", { command: "echo '{}' > .mcp.json" })).body?.code).not.toBe("engine_settings");
    await s.ends(own.threadId);
  }, 240_000);

  it("an Always allow kept on the card of a write answers that very write in the next mail, and nothing else [D-20261222-067, D-20261222-102]", async () => {
    const s = await server();
    const blue = { action: "append", text: "Parcels go to the blue door." };
    const run = await s.mail();
    expect((await run.call("memory", blue)).status).toBe(202);
    const [card] = await s.waiting(run.threadId);
    expect(card.card.ownerRule).toMatchObject({ tool: "confined:memory_update", description: expect.stringContaining("Parcels go to the blue door.") });
    const kept = await s.respond(run.threadId, card.card.requestId, "allow", { rule: "allow" });
    expect(kept, JSON.stringify(kept.body)).toMatchObject({ status: 200, body: { outcome: "allowed-once" } });
    expect(await run.reads("MEMORY.md")).toContain("blue door");
    await s.ends(run.threadId);
    // written again by a later mail once the person took it out: the same words, no card
    const forgets = await s.says("Forget the door.");
    expect((await forgets.call("memory", { action: "remove", oldText: blue.text })).status).toBe(200);
    await s.ends(forgets.threadId);
    const later = await s.mail();
    expect(later.restricted).toBe(true);
    expect(await later.call("memory", blue)).toMatchObject({ status: 200, body: { ok: true } });
    expect(await later.reads("MEMORY.md")).toContain("blue door");
    expect((await later.call("memory", { action: "append", text: "Letters go to the red door." })).status, "other words").toBe(202);
    expect((await later.call("workspace/rules", blue)).status, "elsewhere").toBe(202);
    await s.ends(later.threadId);
    expect(await s.waiting(later.threadId)).toHaveLength(2);
  }, 240_000);

  it("a kept « Always allow » answers a confined turn's proposal as anywhere [D-20261222-067]", async () => {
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
    expect((await proposes(later, "Invoices")).body).toMatchObject({ state: "applied" });
    expect((await rule(later, "reading the invoice list")).body).toMatchObject({ state: "applied", appliedBy: "rule" });
    // what no rule was kept for still asks, and its card says where it comes from
    expect((await later.call("profile-requests", { fromBotId: s.bot, fromThreadId: later.threadId, forBotId: other, changes: { description: "Sorts parcels." }, reason: "Clearer." })).body).toMatchObject({ state: "pending" });
    await s.ends(later.threadId);
    const cards = await s.waiting(later.threadId);
    expect(cards).toHaveLength(1);
    expect(cards[0].card).toMatchObject({ heldCode: "approval.held.confined", ownerRule: { tool: "sagax:profile" } });
    expect((await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === other).title).toBe("Invoices");
    // answered, it leaves nothing that holds the conversation: the bot answers, then the person's words are theirs
    expect((await s.respond(later.threadId, cards[0].card.requestId, "deny")).status).toBe(200);
    const first = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: later.threadId, text: "Thanks.", typed: true }));
    await s.ends(first.threadId, "Welcome.");
    const second = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: later.threadId, text: "What now?", typed: true }));
    expect(second.restricted).toBe(false);
    await s.ends(second.threadId);
  }, 240_000);
});
