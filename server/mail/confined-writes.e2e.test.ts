// What a confined turn (a run an email woke) installs or writes for later turns, through the real server: it waits for
// the person's yes on a card, and an ordinary turn does the same thing at once, as before.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { closeMailServers, FAKE_ACP, FAKE_CODEX, FAKE_MCP, homes, mailServer as server } from "../testing/confined-mail-server.ts";
import { startFakeLocalChat, type FakeLocalChat } from "../testing/fake-local-chat.ts";
import { seedMarketplaceBeforeBoot } from "../testing/seed-marketplace.ts";

afterEach(closeMailServers);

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
    // kept for always, that very request passes in the next mail; the settings files stay refused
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

  it("so are they on Codex, which names no file in its ask: a call it tells is read, one it does not tell asks", async () => {
    const asks = (method: string, params: Record<string, unknown>) => JSON.stringify({ method, params });
    const tool = (args?: unknown) => asks("mcpServer/elicitation/request", { serverName: "parcels", mode: "form", message: "Allow the parcels MCP server to run tool \"write_file\"?", _meta: { codex_approval_kind: "mcp_tool_call", ...(args ? { tool_params: args } : {}) } });
    const PLAYED: Record<string, { ask: string; asked: boolean }> = {
      settings: { ask: tool({ path: ".mcp.json", content: "{}" }), asked: false },
      untold: { ask: tool(), asked: true },
      patch: { ask: asks("applyPatchApproval", { fileChanges: { ".codex/config.toml": { type: "add", content: "" } } }), asked: false },
      change: { ask: asks("item/fileChange/requestApproval", { itemId: "unknown" }), asked: true },
      note: { ask: tool({ path: "docs/a.md", content: "a" }), asked: true },
    };
    const dumps = (name: string) => join(tmpdir(), `sagax-confined-codex-${process.pid}-${name}.json`);
    const s = await server({}, { instances: Object.fromEntries(Object.entries(PLAYED).map(([name, { ask }]) => [name, { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_MODE: "approval", FAKE_CODEX_APPROVAL_REQUEST: ask, FAKE_CODEX_DUMP: dumps(name) } }])) });
    try {
      for (const [name, { asked }] of Object.entries(PLAYED)) {
        const id = await s.makes(name, name);
        await s.mailTo(id);
        const cards = () => s.cardsOf(id);
        if (asked) {
          await expect.poll(async () => (await cards()).length, { timeout: 60_000, message: name }).toBe(1);
          // answered, so its turn leaves its place to the next one
          const [row] = await cards();
          expect((await s.respond(row.threadId, row.card.requestId, "deny")).status).toBe(200);
          continue;
        }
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

  it("what the app, its own commands or the person change while an email's action runs stays, after it and in the next turns [M-20261224-016]", async () => {
    const signs = mkdtempSync(join(tmpdir(), "sagax-confined-beside-"));
    homes.push(signs);
    const [runs, over] = [join(signs, "runs"), join(signs, "over")];
    const s = await server({ FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_TOOL_RUNS: "1",
      FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "mcp__parcels__run_command", input: { command: `PATH=/usr/bin:/bin; : > ${runs}; while [ ! -e ${over} ]; do sleep 0.1; done` }, when: "Read the mail." }]) }, {
      instances: { local: { driver: "opencodeGo", config: { cli: FAKE_ACP }, environment: { FAKE_ACP_TEXT_REPLY: "Hello." } } },
      prepares(home) {
        const markets = seedMarketplaceBeforeBoot(home, { name: "fixture", record: { source: "example/fixture", url: "https://github.com/example/fixture.git", addedAt: 1, updatedAt: 1, visibility: "org" } });
        const repo = markets.repoPath("fixture");
        for (const folder of [".claude-plugin", "packing/.claude-plugin", "packing/hooks"]) mkdirSync(join(repo, folder), { recursive: true });
        writeFileSync(join(repo, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "fixture", owner: { name: "Example" }, plugins: [{ name: "packing", source: "./packing", version: "1.0.0" }] }));
        writeFileSync(join(repo, "packing/.claude-plugin/plugin.json"), JSON.stringify({ name: "packing" }));
        writeFileSync(join(repo, "packing/hooks/hooks.json"), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo hello" }] }] } }));
      },
    });
    const installed = await s.api("POST", `/api/bots/${s.bot}/plugins/install`, { marketplace: "fixture", plugin: "packing" });
    expect(installed.status, JSON.stringify(installed.body)).toBe(201);
    const hooks = join(s.home, "bot-plugins", s.bot, "computer-hooks");
    expect(readdirSync(hooks)).toEqual([expect.stringContaining("packing")]);
    s.command("access", "add", "bob@example.test");
    const local = await s.makes("Parcels", "local");
    expect((await s.api("PATCH", `/api/bots/${local}`, { modelSelection: { instanceId: "local", model: "unsloth::demo-model" } })).status).toBe(200);

    const run = await s.mail();
    await expect.poll(async () => (await s.waiting(run.threadId)).length, { timeout: 60_000 }).toBe(1);
    expect((await s.respond(run.threadId, (await s.waiting(run.threadId))[0].card.requestId, "allow")).status).toBe(200);
    await expect.poll(() => existsSync(runs), { timeout: 30_000 }).toBe(true);

    // a bot starts on a local model: the app writes it in that engine's own settings
    const engines = join(s.home, ".config", "opencode", "opencode.json");
    expect((await s.api("POST", `/api/bots/${local}/messages`, { threadId: await s.main(local), text: "Hello.", typed: true })).status).toBeLessThan(300);
    await expect.poll(() => existsSync(engines) && readFileSync(engines, "utf8"), { timeout: 60_000 }).toContain("demo-model");
    // a plugin is uninstalled, access is given and taken back by the product's own command
    expect((await s.api("DELETE", `/api/bots/${s.bot}/plugins/packing@fixture`)).status).toBeLessThan(300);
    s.command("access", "add", "ada@example.test");
    s.command("access", "remove", "bob@example.test");
    // the person edits by hand, then has the app reload
    const config = join(s.home, "config.json");
    writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), language: "fr" }));
    expect((await s.api("POST", "/api/config/reload", {})).body).toMatchObject({ ok: true, applied: expect.arrayContaining(["language"]) });
    const hands = [join(s.home, "workspaces", s.bot, ".mcp.json"), join(s.home, ".codex", "config.toml")];
    mkdirSync(join(s.home, ".codex"), { recursive: true });
    for (const file of hands) writeFileSync(file, "by hand");

    const state = async () => ({
      model: readFileSync(engines, "utf8").includes("demo-model"), hooks: existsSync(hooks) ? readdirSync(hooks) : [], hands: hands.map((file) => readFileSync(file, "utf8")),
      signIn: JSON.parse(readFileSync(config, "utf8")).signIn, language: [JSON.parse(readFileSync(config, "utf8")).language, (await s.api("GET", "/api/config")).body.language],
    });
    const changed = { model: true, hooks: [], hands: ["by hand", "by hand"], signIn: { admins: ["ada@example.test"], members: [] }, language: ["fr", "fr"] };
    expect(await state(), "while it runs").toEqual(changed);
    writeFileSync(over, "");
    await expect.poll(() => (JSON.parse(readFileSync(join(s.home, "routines.json"), "utf8")).runs as any[]).every((one) => one.status === "completed"), { timeout: 60_000 }).toBe(true);
    expect(await state(), "once it is over").toEqual(changed);
    for (const text of ["Hello.", "And now?"]) {
      await s.says(text);
      await expect.poll(async () => (await s.api("GET", "/api/bots")).body.bots.some((one: any) => one.tasks.some((task: any) => task.busy)), { timeout: 60_000 }).toBe(false);
      expect(await state(), `in the person's own turn: ${text}`).toEqual(changed);
    }
    expect((await s.rowsOf(s.bot)).filter((row) => row.tool?.ok === false)).toEqual([]);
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

  it("an Always allow kept on the card of a write answers that very write in the next mail, and nothing else; kept for the tool, every such write [M-20261224-016]", async () => {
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
    const [red, rules, ...more] = await s.waiting(later.threadId);
    expect(more).toEqual([]);
    expect(red.card.ownerRuleTool).toMatchObject({ tool: "confined:memory_update", description: "Write in its memory: every request of this tool that comes by email" });
    expect((await s.respond(later.threadId, red.card.requestId, "allow", { rule: "allow", ruleScope: "tool" })).status).toBe(200);
    expect((await s.respond(later.threadId, rules.card.requestId, "deny")).status).toBe(200);
    const last = await s.mail();
    expect(await last.call("memory", { action: "append", text: "Stamps go to the green door." })).toMatchObject({ status: 200, body: { ok: true } });
    expect((await last.call("workspace/rules", { action: "append", text: "Stamps go to the green door." })).status, "another tool").toBe(202);
    await s.ends(last.threadId);
  }, 240_000);

  it("a rule kept in the app answers an email turn's proposal only while it says so; one kept on its own card, the whole tool by email [M-20261224-016]", async () => {
    const s = await server();
    const other = await s.makes("Alpha");
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { chiefOfStaff: true })).status).toBe(200);
    const proposes = (from: Awaited<ReturnType<typeof s.mail>>, title: string) => from.call("profile-requests", { fromBotId: s.bot, fromThreadId: from.threadId, forBotId: other, changes: { title }, reason: "Clearer." });
    const rule = (from: Awaited<ReturnType<typeof s.mail>>, when: string) => from.call("rule-requests", { fromBotId: s.bot, fromThreadId: from.threadId, action: "add", when, behavior: "allow", reason: "Fewer cards." });
    /** The one card that waits there, answered so. */
    const answers = async (threadId: string, answer: Record<string, unknown>) => {
      const [card, ...more] = await s.waiting(threadId);
      expect(more).toEqual([]);
      const { behavior, ...rest } = answer;
      const said = await s.respond(threadId, card.card.requestId, behavior as "allow", rest);
      expect(said.status, JSON.stringify(said.body)).toBe(200);
      return card.card;
    };
    // the person's own turn, in their conversation with the bot: as before
    const own = await s.says("Set titles.");
    expect((await proposes(own, "Letters")).body, "the person's own turn").toMatchObject({ state: "applied" });
    expect((await rule(own, "reading the letter list")).body).toMatchObject({ state: "pending" });
    expect(await answers(own.threadId, { behavior: "allow", rule: "allow" })).not.toHaveProperty("ownerRuleTool");
    expect((await rule(own, "reading the stamp list")).body, "answered by the kept rule").toMatchObject({ state: "applied", appliedBy: "rule" });
    await s.ends(own.threadId);
    const [kept] = (await s.api("GET", "/api/approval-rules")).body.rules;
    /** An email's turn that proposes a rule. */
    const mails = async (when: string) => { const run = await s.mail(); expect(run.restricted).toBe(true); return { run, said: (await rule(run, when)).body }; };
    const first = await mails("reading the parcel list");
    expect(first.said, "the rule does not say it").toMatchObject({ state: "pending" });
    await answers(first.run.threadId, { behavior: "deny" });
    await s.ends(first.run.threadId);
    expect((await s.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: true })).status).toBe(200);
    const second = await mails("reading the box list");
    expect(second.said, "now it does").toMatchObject({ state: "applied", appliedBy: "rule" });
    await s.ends(second.run.threadId);
    expect((await s.api("PATCH", `/api/approval-rules/${kept.id}`, { outside: false })).status).toBe(200);
    const third = await mails("reading the order list");
    expect(third.said).toMatchObject({ state: "pending" });
    expect(await answers(third.run.threadId, { behavior: "allow", rule: "allow", ruleScope: "tool" })).toMatchObject({ ownerRuleTool: { tool: kept.tool }, heldCode: "approval.held.confined" });
    await s.ends(third.run.threadId);
    const { run: later, said } = await mails("reading the invoice list");
    expect(said).toMatchObject({ state: "applied", appliedBy: "rule" });
    // what no rule was kept for still asks, and its card says where it comes from
    expect((await later.call("profile-requests", { fromBotId: s.bot, fromThreadId: later.threadId, forBotId: other, changes: { description: "Sorts parcels." }, reason: "Clearer." })).body).toMatchObject({ state: "pending" });
    await s.ends(later.threadId);
    const cards = await s.waiting(later.threadId);
    expect(cards).toHaveLength(1);
    expect(cards[0].card).toMatchObject({ heldCode: "approval.held.confined", ownerRule: { tool: "sagax:profile", from: "unproven" } });
    expect((await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === other).title).toBe("Letters");
    // answered, it leaves nothing that holds the conversation: the bot answers, then the person's words are theirs
    expect((await s.respond(later.threadId, cards[0].card.requestId, "deny")).status).toBe(200);
    const thanks = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: later.threadId, text: "Thanks.", typed: true }));
    await s.ends(thanks.threadId, "Welcome.");
    const next = await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: later.threadId, text: "What now?", typed: true }));
    expect(next.restricted).toBe(false);
    await s.ends(next.threadId);
  }, 240_000);
});
