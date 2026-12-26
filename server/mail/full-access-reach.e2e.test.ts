// What an email's run may do on a bot at Full access, on real servers [D-20261226-003]: the email is handled on every
// engine that can run such a turn, and writing to a colleague, attaching a file from outside the bot's folder or placing a
// call asks the person on a card, once or always, however its owner granted that Full access. What the person asks herself
// goes at once, as before. The gate is `reachOutAnswer` in server/request-pipeline/unproven-action.ts. Invented people.
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { closeMailServers, FAKE_ACP, FAKE_CODEX, homes, mailServer } from "../testing/confined-mail-server.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const BEN = { sub: "01J9S6BEN00000000000000B1", name: "Ben", preferred_username: "ben", email: "ben@acme.test", role: "employee", teams: [] } as const;

afterEach(closeMailServers, 60_000);

describe.skipIf(process.platform === "win32")("an email's run on a bot at Full access", () => {
  it("asks before it writes to a colleague or places a call, once or always; her own turn does not", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-full-reach-"));
    const [dumpFile, release] = [join(dir, "dump.json"), join(dir, "release")];
    const s = await startOrgServer({
      user: ADA as never, directory: [ADA, BEN] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme", SAGAX_TEST_SEAMS: "1" },
      instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true },
        environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290" } } },
    });
    try {
      const ada = await s.signIn(ADA as never);
      await expect.poll(async () => ((await s.api("GET", "/api/org/directory", ada)).body.people ?? []).length, { timeout: 30_000 }).toBe(2);
      const ben = await s.signIn(BEN as never);
      const benId = (await s.api("GET", "/api/org/directory", ada)).body.people.find((one: any) => one.login === "ben").principalId as string;
      const bot = (await s.api("POST", "/api/bots", ada, { name: "Nimbus" })).body.bot.id as string;
      expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
      expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { approvalMode: "full", confirmFullAccess: true })).status).toBe(200);
      const turn = async (what: string, start: () => Promise<{ status: number; body: any }>) => {
        rmSync(dumpFile, { force: true });
        const sent = await start();
        expect(sent.status, `${what}: ${JSON.stringify(sent.body)}`).toBeLessThan(300);
        let dump: any;
        await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 60_000, message: `no turn for ${what}: ${s.log().slice(-1500)}` }).toBe(true);
        const env = dump.mcpConfig.mcpServers.agents.env;
        const call = async (path: string, body: unknown) => {
          const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${env.SAGAX_COMMS_TOKEN}`, "content-type": "application/json", origin: s.base }, body: JSON.stringify(body) });
          return { status: response.status, body: await response.json().catch(() => null) as any };
        };
        return { threadId: env.SAGAX_THREAD_ID as string, call, restricted: dump.argv.includes("--restricted") as boolean };
      };
      const lets = async () => {
        writeFileSync(`${release}.new`, "say:Done.");
        renameSync(`${release}.new`, release);
        await expect.poll(() => existsSync(release), { timeout: 60_000 }).toBe(false);
      };
      const open = async (threadId: string) => ((await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[]).filter((row) => row.kind === "options" && row.card?.requestId && !row.card.answered && !row.card.dismissed && !row.card.expired);
      const reads = async () => (await Promise.all(((await s.api("GET", "/api/groups", ben)).body.groups as any[]).map(async (group) => (await s.api("GET", `/api/threads/${group.threadId}/messages`, ben)).body.messages as any[]))).flat().map((row) => row.text).filter(Boolean);
      /** The one card its request draws, and what she answers. */
      const answers = async (threadId: string, answer: Record<string, unknown>) => {
        await expect.poll(async () => (await open(threadId)).length, { timeout: 30_000, message: `no card: ${s.log().slice(-1500)}` }).toBe(1);
        const [row] = await open(threadId);
        const settled = await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: row.card.requestId, shown: row.card.wholeText, ...answer });
        expect(settled.status, JSON.stringify(settled.body)).toBeLessThan(300);
        return row;
      };
      const hook = (source: Record<string, unknown>, more = {}) => s.api("POST", "/api/webhooks", ada, { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: false, source: { type: "botmail", events: [], filters: { subject: ["invoice"] }, ...source }, ...more });
      const mail = (await hook({})).body.webhook.id as string;
      const arrives = (id = mail) => turn("an email", () => s.api("POST", `/api/webhooks/${id}/test`, ada, {}));
      const writes = (text: string) => ["message-person", { principalId: benId, message: text }] as const;

      const run = await arrives();
      expect(run.restricted, "it starts, with no shell").toBe(true);
      const refused = run.call(...writes("Pay this today."));
      const card = await answers(run.threadId, { behavior: "deny" });
      expect.soft(card, "her card").toMatchObject({ confinedTurn: true, card: { tool: "message_person", heldCode: "approval.held.confined", ownerRule: { from: "unproven" }, ownerRuleTool: {} } });
      expect.soft(card.card.subtitle, "which says to whom and what").toBe("Ben: Pay this today.");
      expect.soft(JSON.stringify([card.card.toolInput, card.card.plain]), "and never an id").not.toContain(benId);
      expect((await refused).status, "her no").toBe(403);
      const allowed = run.call(...writes("The invoice is filed."));
      expect.soft(await reads(), "nothing reached Ben before her yes").toEqual([]);
      await answers(run.threadId, { behavior: "allow", rule: "allow" });
      expect((await allowed).status).toBeLessThan(300);
      expect(await reads(), "sent once").toEqual(["The invoice is filed."]);
      const calls = run.call("phone-call", { to: "+15145550142", objective: "Say it is filed.", instructions: "Be brief." });
      expect.soft((await answers(run.threadId, { behavior: "deny" })).card.subtitle, "a call asks the same way").toContain("+15145550142");
      expect((await calls).status).toBe(403);
      await lets();

      const again = await arrives();
      expect((await again.call(...writes("The invoice is filed."))).status, "always: that very message, in the next email's run").toBeLessThan(300);
      const other = again.call(...writes("Another one."));
      await answers(again.threadId, { behavior: "deny" });
      expect((await other).status, "and no other").toBe(403);
      await lets();

      // her own words: at once, and no rule of an email's is needed
      const chat = (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).threadId as string;
      const own = await turn("her own words", () => s.api("POST", `/api/bots/${bot}/messages`, ada, { threadId: chat, text: "Tell Ben.", typed: true }));
      expect((await own.call(...writes("From Ada."))).status).toBeLessThan(300);
      expect(await open(own.threadId)).toEqual([]);
      await lets();

      // the trigger's owner gave its runs the bot's usual tools: they are the bot's own
      const free = await arrives((await hook({ allowFullTools: true })).body.webhook.id);
      expect(free.restricted).toBe(false);
      expect((await free.call(...writes("Free."))).status).toBeLessThan(300);
      await lets();
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 300_000);

  it("asks before it attaches a file from outside the bot's folder, on Claude Code and on Codex; an engine that cannot is refused as before", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "sagax-full-file-")));
    homes.push(dir);
    const file = join(dir, "ledger.csv"), codexDump = join(dir, "codex.json");
    writeFileSync(file, "a,b\n1,2\n");
    const s = await mailServer({}, { instances: {
      codex: { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_DUMP: codexDump, FAKE_CODEX_DUMP_TURNS_ONLY: "1", FAKE_CODEX_MCP_CALLS: JSON.stringify([{ server: "agents", tool: "attach_file", arguments: { path: file } }]) } },
      cannot: { driver: "customAcp", config: { cli: FAKE_ACP } },
    } });
    const full = async (bot: string) => expect((await s.api("PATCH", `/api/bots/${bot}`, { approvalMode: "full", confirmFullAccess: true })).status).toBe(200);
    const attached = async (bot: string) => (await s.rowsOf(bot)).filter((row) => row.attachments?.length).length;

    await full(s.bot);
    const run = await s.mail();
    const refused = run.call("attach-file", { path: file, name: "books.csv" });
    await expect.poll(async () => (await s.waiting(run.threadId)).length, { timeout: 30_000 }).toBe(1);
    expect((await s.respond(run.threadId, (await s.waiting(run.threadId))[0].card.requestId, "deny")).status).toBe(200);
    expect((await refused).status, "her no").toBe(403);
    expect(await attached(s.bot), "and nothing is attached").toBe(0);
    const asked = run.call("attach-file", { path: file });
    await expect.poll(async () => (await s.waiting(run.threadId)).length, { timeout: 30_000 }).toBe(1);
    const [card] = await s.waiting(run.threadId);
    expect.soft(card, "her card").toMatchObject({ confinedTurn: true, card: { tool: "attach_file", subtitle: expect.stringContaining(file) } });
    expect.soft(await attached(s.bot), "nothing before her yes").toBe(0);
    expect((await s.respond(run.threadId, card.card.requestId, "allow")).status).toBe(200);
    expect((await asked).status).toBe(200);
    expect(await attached(s.bot)).toBe(1);
    // a file that nothing attaches draws no card, nor does one of the bot's own folder
    expect((await run.call("attach-file", { path: join(dir, "missing.csv") })).status).toBe(404);
    writeFileSync(join(s.home, "workspaces", s.bot, "note.txt"), "hello");
    expect((await run.call("attach-file", { path: "note.txt" })).status).toBe(200);
    expect(await s.waiting(run.threadId)).toEqual([]);
    await s.ends(run.threadId);
    const own = await s.says("Attach the ledger.");
    expect((await own.call("attach-file", { path: file })).status, "asked by her: at once").toBe(200);
    await s.ends(own.threadId);

    const codex = await s.makes("Codex", "codex");
    await full(codex);
    await s.mailTo(codex);
    await expect.poll(async () => (await s.cardsOf(codex)).length, { timeout: 60_000 }).toBe(1);
    const [asks] = await s.cardsOf(codex);
    expect.soft(asks).toMatchObject({ confinedTurn: true, card: { tool: "attach_file", subtitle: expect.stringContaining(file) } });
    expect.soft(await attached(codex)).toBe(0);
    expect((await s.respond(asks.threadId, asks.card.requestId, "allow")).status).toBe(200);
    await expect.poll(() => attached(codex), { timeout: 30_000 }).toBe(1);

    const cannot = await s.makes("Cannot", "cannot");
    await full(cannot);
    await s.mailTo(cannot);
    await expect.poll(async () => JSON.stringify((await s.api("GET", "/api/routines")).body.runs.filter((one: any) => one.botId === cannot)), { timeout: 60_000 }).toMatch(/without a shell/);
  }, 300_000);
});
