// The same as server/mail/confined-pages.e2e.test.ts through a real organization server, where a page is a person's:
// what a page refreshes itself with and a page's deletion, asked by a run an email woke, wait for that person's yes.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const SOURCE = { kind: "tool", tool: "parcels__list", args: { door: "blue" } };

it.skipIf(process.platform === "win32")("on an organization server, a page's source and its deletion wait for its person's yes in an email's run", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-confined-pages-org-"));
  const dumpFile = join(dir, "dump.json");
  const release = join(dir, "release");
  const s = await startOrgServer({
    user: ADA as never, directory: [ADA] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme", SAGAX_TEST_SEAMS: "1" },
    instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true },
      environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290" } } },
  });
  try {
    const ada = await s.signIn(ADA as never);
    await expect.poll(async () => ((await s.api("GET", "/api/org/directory", ada)).body.people ?? []).length, { timeout: 30_000 }).toBe(1);
    const bot = (await s.api("POST", "/api/bots", ada, { name: "Nimbus" })).body.bot.id as string;
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { modelSelection: { instanceId: "claude", model: "fake-model" }, approvalMode: "ask" })).status).toBe(200);
    /** The turn `start` gives, once its engine runs: whether it is confined, and what its page tools answer. */
    const turn = async (start: () => Promise<{ status: number; body: any }>) => {
      rmSync(dumpFile, { force: true });
      const sent = await start();
      expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
      let dump: any;
      await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 60_000, message: s.log().slice(-1500) }).toBe(true);
      const comms = dump.mcpConfig.mcpServers.agents.env;
      const pages = async (tool: string, args: Record<string, unknown>) => {
        const response = await fetch(`${s.base}/api/internal/artifacts`, { method: "POST", headers: { authorization: `Bearer ${comms.SAGAX_COMMS_TOKEN}`, "content-type": "application/json", origin: s.base }, body: JSON.stringify({ tool, args }) });
        return { status: response.status, body: await response.json().catch(() => null) as any };
      };
      return { restricted: dump.argv.includes("--restricted") as boolean, threadId: comms.SAGAX_THREAD_ID as string, pages };
    };
    const ends = async (words: string) => {
      writeFileSync(`${release}.new`, `say:${words}`);
      renameSync(`${release}.new`, release);
      await expect.poll(() => existsSync(release), { timeout: 60_000 }).toBe(false);
      await expect.poll(async () => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);
    };
    const page = async (id: string) => s.api("GET", `/api/bots/${bot}/artifacts/${id}`, ada);
    const waiting = async (threadId: string) => ((await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[]).filter((row) => row.kind === "options" && row.card?.requestId && !row.card.answered);
    const answers = (threadId: string, requestId: string, behavior: "allow" | "deny") => s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId, behavior });
    const WAITS = { status: 202, body: { code: "waits_for_person" } };

    const chat = (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).threadId as string;
    const own = await turn(() => s.api("POST", `/api/bots/${bot}/messages`, ada, { threadId: chat, text: "Make my board.", typed: true }));
    expect(own.restricted).toBe(false);
    const made = await own.pages("save_artifact", { title: "Board", html: "<p>Board</p>" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const board = made.body.artifact.id as string;
    await ends("Made.");

    const hook = await s.api("POST", "/api/webhooks", ada, { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: false, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
    const mail = () => turn(() => s.api("POST", `/api/webhooks/${hook.body.webhook.id}/test`, ada, {}));
    const run = await mail();
    expect(run.restricted).toBe(true);
    expect.soft(await run.pages("update_artifact", { artifact_id: board, source: SOURCE, interval_seconds: 60 }), "a source on her page").toMatchObject(WAITS);
    expect.soft(await run.pages("delete_page", { page_id: board }), "a deletion").toMatchObject(WAITS);
    await ends("Filed.");
    expect((await page(board)).body.artifact?.source, "nothing before her yes").toBeUndefined();

    const cards = await waiting(run.threadId);
    expect(cards.map((row) => row.card.tool).sort()).toEqual(["delete_page", "update_artifact"]);
    const of = (tool: string) => cards.find((row) => row.card.tool === tool).card.requestId as string;
    expect((await answers(run.threadId, of("delete_page"), "deny")).status).toBe(200);
    expect((await page(board)).status, "refused: her page stays").toBe(200);
    expect((await answers(run.threadId, of("update_artifact"), "allow")).status).toBe(200);
    expect((await page(board)).body.artifact).toMatchObject({ source: SOURCE, intervalSeconds: 60 });

    const again = await mail();
    expect(await again.pages("delete_page", { page_id: board })).toMatchObject(WAITS);
    await ends("Filed.");
    const [card, ...more] = await waiting(again.threadId);
    expect(more).toEqual([]);
    expect(card.card.subtitle).toContain("Board");
    expect((await answers(again.threadId, card.card.requestId, "allow")).status).toBe(200);
    expect((await page(board)).status, "her yes: the page is gone").toBe(404);
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 420_000);
