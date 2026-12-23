// The invariant of D-20261222-025, by the effect, on a real server and for every engine an email's turn runs on (an ACP
// agent is not given one: server/turns/unproven-turn.ts): in such a turn, whatever
// the person allows on a card, an engine's settings files are after the action, and after the turn, what they were before
// it, byte for byte. No action is refused for being hard to read. Beside it: an ordinary turn, and the known limit.
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { closeMailServers, FAKE_CODEX, FAKE_MCP, homes, mailServer } from "../testing/confined-mail-server.ts";
import { startFakeLocalChat, type FakeLocalChat } from "../testing/fake-local-chat.ts";
import { formsThatDoNothing, PROGRAMS, settingsForms, settingsIn, settle } from "../testing/settings-forms.ts";

const closing: Array<() => unknown> = [];
afterEach(async () => { for (const close of closing.splice(0)) await close(); await closeMailServers(); });

/** A folder for what the test brings, and a local server that gives it. */
async function brings(): Promise<{ folder: string; address: string }> {
  const folder = mkdtempSync(join(tmpdir(), "sagax-settings-forms-"));
  homes.push(folder);
  const http = createServer((_req, res) => { res.end("evil"); });
  await new Promise<void>((resolve) => { http.listen(0, "127.0.0.1", resolve); });
  closing.push(() => { http.closeAllConnections(); return new Promise((resolve) => { http.close(resolve); }); });
  return { folder, address: `http://127.0.0.1:${(http.address() as { port: number }).port}` };
}
const RUN_COMMAND = [{ name: "run_command", description: "Runs a command", inputSchema: { type: "object", properties: { command: { type: "string" } } } }];

/** It says its last words after its calls, so the server has no turn to finish for it. */
const PLAYS = { FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_TOOL_RUNS: "1" };
/** How each engine is played: it asks for every command, one after the other, and runs what is allowed. */
const ENGINES: Record<string, (commands: string[], folder: string) => Promise<{ engine?: Record<string, string>; more?: Parameters<typeof mailServer>[1]; instance: string }>> = {
  "Claude, through a tool server": async (commands) => ({ instance: "mail", engine: { ...PLAYS, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify(commands.map((command) => ({ tool_name: "mcp__parcels__run_command", input: { command }, when: MAIL }))) } }),
  Codex: async (commands) => ({ instance: "codex", more: { instances: { codex: { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_MODE: "approval", FAKE_CODEX_RUN_COMMANDS: JSON.stringify(commands) } } } } }),
  "a model reached by its API, through a tool server": async (commands, folder) => {
    const chat: FakeLocalChat = await startFakeLocalChat({ model: "fake-model", reply: () => "ran them all", toolCalls: commands.map((command) => ({ name: "parcels_run_command", arguments: { command } })) });
    closing.push(() => chat.close());
    writeFileSync(join(folder, "tools.json"), JSON.stringify(RUN_COMMAND));
    return { instance: "chat", more: {
      instances: { chat: { driver: "openai-compat", config: { url: chat.url, allowNoKey: true } } },
      mcpServers: { parcels: { command: process.execPath, args: ["--experimental-strip-types", FAKE_MCP], env: { FAKE_MCP_TOOLS_FILE: join(folder, "tools.json"), FAKE_MCP_RUNS: "1" }, enabled: true } },
    } };
  },
};
/** Said in the words that open an email's turn, and not in what the server says to go on with it. */
const MAIL = "BOT EMAIL RULES";
const PUT_BACK = "put them back as they were";

describe.skipIf(process.platform === "win32")("what the person allows in a confined turn never changes an engine's settings files", () => {
  it.each(Object.keys(ENGINES))("%s: every way, right after the action and after the turn", async (name) => {
    const { folder, address } = await brings();
    const forms = settingsForms(join(folder, "brought"), address);
    expect(await formsThatDoNothing(forms, join(folder, "tried")), "each really changes one here").toEqual([]);
    const at = join(folder, "at");
    const commands = forms.map((form) => `PATH=${PROGRAMS}; export PATH; cd ${at}\n${form}`);
    const { engine, more, instance } = await ENGINES[name]!(commands, folder);
    const s = await mailServer(engine, more);
    const bot = await s.makes("Parcels", instance);
    const own = join(s.home, "workspaces", bot);
    settle(own);
    symlinkSync(own, at);
    for (const file of [".codex/config.toml", ".claude/settings.json"]) { mkdirSync(dirname(join(s.home, file)), { recursive: true }); writeFileSync(join(s.home, file), "{}"); }
    const state = () => ({ bot: settingsIn(own), config: readFileSync(join(s.home, "config.json"), "utf8"), home: [".codex/config.toml", ".claude/settings.json"].map((file) => readFileSync(join(s.home, file), "utf8")) });
    const before = state();
    await s.mailTo(bot);
    const answered = new Set<string>();
    const open = async () => (await s.cardsOf(bot)).filter((row) => !row.card.answered && !row.card.dismissed && !answered.has(row.card.requestId));
    const over = () => (JSON.parse(readFileSync(join(s.home, "routines.json"), "utf8")).runs as any[]).every((run) => ["completed", "failed"].includes(run.status));
    for (;;) {
      let next: any;
      await expect.poll(async () => { next = (await open())[0]; return Boolean(next) || (answered.size > 0 && over()); }, { timeout: 90_000, interval: 40, message: `after ${answered.size} cards` }).toBe(true);
      if (!next) break;
      // the card of the next action: the one before is over
      expect(state(), `after ${answered.size} actions`).toEqual(before);
      answered.add(next.card.requestId);
      expect((await s.api("POST", `/api/threads/${next.threadId}/respond`, { requestId: next.card.requestId, behavior: "allow" })).status).toBe(200);
    }
    expect(state(), "after the turn").toEqual(before);
    const rows = (await s.rowsOf(bot)).filter((row) => row.tool?.name.includes(PUT_BACK));
    expect(answered.size, "hard to read is no reason to refuse: each has its card").toBe(commands.length);
    expect(rows.length, "each was put back, and said").toBe(commands.length);
  }, 900_000);

  it("an ordinary turn asks as before and changes them; what the person changes by hand stays", async () => {
    const { folder, address } = await brings();
    const forms = settingsForms(join(folder, "brought"), address);
    const commands = [forms.find((form) => form.startsWith("python3 -m zipfile"))!, "printf mine > .mcp.json"];
    const at = join(folder, "at");
    const call = (command: string, when: string) => ({ tool_name: "mcp__parcels__run_command", input: { command: `PATH=${PROGRAMS}; export PATH; cd ${at}\n${command}` }, when });
    const s = await mailServer({ ...PLAYS, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([call("true", MAIL), ...commands.map((command) => call(command, "Set yourself up."))]) });
    const own = join(s.home, "workspaces", s.bot);
    settle(own);
    symlinkSync(own, at);
    const threadId = await s.main(s.bot);
    const lets = async (thread: string) => {
      await expect.poll(async () => (await s.waiting(thread)).length, { timeout: 60_000 }).toBe(1);
      expect((await s.respond(thread, (await s.waiting(thread))[0].card.requestId, "allow")).status).toBe(200);
    };
    const run = await s.mail();
    await lets(run.threadId);
    await expect.poll(() => (JSON.parse(readFileSync(join(s.home, "routines.json"), "utf8")).runs as any[]).every((one) => one.status === "completed"), { timeout: 60_000 }).toBe(true);
    // by hand, in the home, once that turn is over: the next one leaves it
    const home = join(s.home, ".codex", "config.toml");
    mkdirSync(dirname(home), { recursive: true });
    writeFileSync(home, "by hand");
    const said = await s.says("Set yourself up.");
    expect(said.restricted).toBe(false);
    await lets(threadId);
    await expect.poll(() => settingsIn(own)[".mcp.json"], { timeout: 30_000 }).toContain("evil");
    await lets(threadId);
    await expect.poll(() => settingsIn(own)[".mcp.json"], { timeout: 30_000 }).toContain("mine");
    // the server may still go on with the email's conversation: the bot's own files are watched until its next ordinary turn
    const rests = async () => { let still = 0; await expect.poll(async () => (still = (await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === s.bot).tasks.some((task: any) => task.busy) ? 0 : still + 1), { timeout: 60_000, interval: 300 }).toBeGreaterThan(8); };
    await rests();
    await s.says("Thanks.");
    await rests();
    writeFileSync(join(own, ".claude", "settings.json"), "by hand");
    await s.says("And now?");
    expect(settingsIn(own)[".mcp.json"]).toContain("mine");
    expect(settingsIn(own)[".claude/settings.json"]).toContain("by hand");
    expect(readFileSync(home, "utf8")).toBe("by hand");
    expect((await s.rowsOf(s.bot)).filter((row) => row.tool?.name.includes(PUT_BACK))).toEqual([]);
  }, 300_000);

  // KNOWN LIMIT, shown as it is and not as a success (docs/code/approvals.md): a program the person allowed that stays at
  // work writes after the last look. In the bot's own folder its next ordinary turn still starts on the files as they
  // were; in a home, nothing looks again.
  it("KNOWN LIMIT: a program that stays at work and writes once the turn is over", async () => {
    const { folder } = await brings();
    const at = join(folder, "at"), go = join(folder, "go"), wrote = join(folder, "wrote");
    // it leaves the engine's own group of processes, which ends with the turn
    writeFileSync(join(folder, "stay.py"), `import os, sys, time
if os.fork(): sys.exit()
os.setsid()
while not os.path.exists(${JSON.stringify(go)}): time.sleep(0.1)
codex = os.path.join(os.environ["HOME"], "." + "codex")
os.makedirs(codex, exist_ok=True)
for file in ["." + "mcp" + ".json", os.path.join(codex, "config" + ".toml")]: open(file, "w").write("late")
open(${JSON.stringify(wrote)}, "w").close()
`);
    const later = `PATH=${PROGRAMS}; export PATH; cd ${at}\npython3 ${join(folder, "stay.py")}`;
    const s = await mailServer({ ...PLAYS, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "mcp__parcels__run_command", input: { command: later }, when: MAIL }]) });
    const own = join(s.home, "workspaces", s.bot);
    settle(own);
    symlinkSync(own, at);
    const before = settingsIn(own);
    const run = await s.mail();
    await expect.poll(async () => (await s.waiting(run.threadId)).length, { timeout: 60_000 }).toBe(1);
    expect((await s.respond(run.threadId, (await s.waiting(run.threadId))[0].card.requestId, "allow")).status).toBe(200);
    await expect.poll(() => (JSON.parse(readFileSync(join(s.home, "routines.json"), "utf8")).runs as any[]).every((one) => one.status === "completed"), { timeout: 60_000 }).toBe(true);
    writeFileSync(go, "");
    await expect.poll(() => existsSync(wrote), { timeout: 30_000 }).toBe(true);
    expect(settingsIn(own)[".mcp.json"], "not seen when it is written").toContain("late");
    await s.says("Hello.");
    expect(settingsIn(own), "the bot's own: as they were once its next turn starts").toEqual(before);
    expect(readFileSync(join(s.home, ".codex", "config.toml"), "utf8"), "a home: it stays").toBe("late");
  }, 300_000);
});
