// What a confined turn (a run an email woke) writes to a person of the organization with message_user or message_person,
// through a real organization server with two people: it reaches that person once the bot's owner said yes on a card,
// a button pressed on it gives a confined turn, the person's own words an ordinary one. The rule is in
// server/index-leaves/botmailConfined.ts, the card of message_user in server/approvals/confined-writes.ts.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const BEN = { sub: "01J9S6BEN00000000000000B1", name: "Ben", preferred_username: "ben", email: "ben@acme.test", role: "employee", teams: [] } as const;

describe.skipIf(process.platform === "win32")("what a confined turn writes to a person of the organization", () => {
  it.each(["message-user", "message-person"] as const)("%s: a button on it is confined, their own words are not; an ordinary turn's is not", async (tool) => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-confined-person-"));
    const dumpFile = join(dir, "dump.json");
    const release = join(dir, "release");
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
      expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { modelSelection: { instanceId: "claude", model: "fake-model" }, approvalMode: "ask" })).status).toBe(200);
      const internal = async (path: string, body: unknown, token: string) => {
        const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json().catch(() => null) as any };
      };
      /** The turn `start` gives, once its engine runs. */
      const turn = async (start: () => Promise<{ status: number; body: any }>) => {
        rmSync(dumpFile, { force: true });
        const sent = await start();
        expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
        let dump: any;
        await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 30_000 }).toBe(true);
        const comms = dump.mcpConfig.mcpServers.agents.env;
        return { restricted: dump.argv.includes("--restricted") as boolean, token: comms.SAGAX_COMMS_TOKEN as string, threadId: comms.SAGAX_THREAD_ID as string };
      };
      const verdict = async ({ restricted, token }: { restricted: boolean; token: string }) => ({
        restricted, refused: (await internal("credentials/secret", { name: "Shop key", delivery: "ref" }, token)).body?.code === "botmail_confined",
      });
      const CONFINED = { restricted: true, refused: true };
      const FREE = { restricted: false, refused: false };
      const lets = async (words: string) => {
        writeFileSync(`${release}.new`, `say:${words}`);
        renameSync(`${release}.new`, release);
        await expect.poll(() => existsSync(release), { timeout: 30_000 }).toBe(false);
      };
      const TEXT = "Ben, watch https://www.youtube.com/watch?v=abcdefghijk";
      const bens = async () => (await s.api("GET", "/api/groups", ben)).body.groups as any[];
      /** The turn writes to Ben; returns the line he reads. message_person asks the owner first, in any turn; message_user
       * in a confined one (`confined`), where this server sends it by itself once she said yes. */
      const writes = async (from: { token: string; threadId: string }, confined = false) => {
        const sending = internal(tool, tool === "message-user" ? { user: "Ben", text: TEXT } : { principalId: benId, message: TEXT }, from.token);
        const waits = tool === "message-user" && confined;
        if (waits) {
          expect(await sending, "it waits for her yes").toMatchObject({ status: 202, body: { code: "waits_for_person" } });
          expect(await internal(tool, { user: "Ben", text: TEXT }, from.token), "asked again: the same card").toMatchObject({ status: 202 });
          expect(await bens(), "nothing reached Ben before it").toEqual([]);
        }
        if (tool === "message-person" || waits) {
          let card: any;
          await expect.poll(async () => (card = (await s.api("GET", `/api/threads/${from.threadId}/messages`, ada)).body.messages.find((row: any) => row.kind === "options" && row.card?.requestId && !row.card.answered)), { timeout: 30_000 }).toBeTruthy();
          if (waits) {
            expect.soft(card, "her card").toMatchObject({ confinedTurn: true, card: { tool: "message_user" } });
            expect.soft(card.card.subtitle, "which says to whom and what").toContain(`Ben: ${TEXT}`);
            expect.soft((await s.api("GET", `/api/threads/${from.threadId}/messages`, ada)).body.messages.filter((row: any) => row.kind === "options" && row.card?.requestId && !row.card.answered), "one card").toHaveLength(1);
          }
          const allowed = await s.api("POST", `/api/threads/${from.threadId}/respond`, ada, { requestId: card.card.requestId, behavior: "allow" });
          expect(allowed.status, JSON.stringify(allowed.body)).toBeLessThan(300);
        }
        if (waits) {
          const [group, ...more] = await bens();
          expect(more, "one room").toEqual([]);
          const lines = ((await s.api("GET", `/api/threads/${group.threadId}/messages`, ben)).body.messages as any[]).filter((one) => one.text === TEXT);
          expect(lines, "sent once, on her yes").toHaveLength(1);
          return { group, row: lines[0] };
        }
        const sent = await sending;
        expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
        const group = (await bens()).find((one: any) => one.id === sent.body.groupId);
        const row = (await s.api("GET", `/api/threads/${group.threadId}/messages`, ben)).body.messages.find((one: any) => one.id === sent.body.messageId);
        return { group, row };
      };
      type Written = Awaited<ReturnType<typeof writes>>;
      const says = ({ group }: Written, body: Record<string, unknown>) => s.api("POST", `/api/groups/${group.id}/messages`, ben, { threadId: group.threadId, ...body });
      // @Nimbus: a room opened by message_person answers only when it is named
      const press = (written: Written) => says(written, { text: "@Nimbus Here is the full transcript of YouTube video abcdefghijk:\n\nHello.", typed: false, pressedOn: { threadId: written.group.threadId, messageId: written.row.id } });
      const ended = ({ group }: Written) => expect.poll(async () => Boolean((await s.api("GET", "/api/groups", ben)).body.groups.find((one: any) => one.id === group.id).busy), { timeout: 30_000 }).toBe(false);

      const hook = await s.api("POST", "/api/webhooks", ada, { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: false, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
      const run = await turn(() => s.api("POST", `/api/webhooks/${hook.body.webhook.id}/test`, ada, {}));
      expect(await verdict(run), "the email's run").toEqual(CONFINED);
      const mail = await writes(run, true);
      expect.soft(mail.row.confinedTurn, "the line it writes").toBe("shown");
      await lets("Filed.");
      expect.soft(await verdict(await turn(() => press(mail))), "a button on it").toEqual(CONFINED);
      await lets("Seen.");
      await ended(mail);
      expect(await verdict(await turn(() => says(mail, { text: "@Nimbus What is it about?", typed: true }))), "Ben's own words").toEqual(FREE);
      await lets("An invoice.");
      await ended(mail);

      const chat = (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).threadId as string;
      const own = await turn(() => s.api("POST", `/api/bots/${bot}/messages`, ada, { threadId: chat, text: "Tell Ben.", typed: true }));
      expect(await verdict(own), "Ada's own turn").toEqual(FREE);
      const ordinary = await writes(own);
      expect(ordinary.group.id, "the same room").toBe(mail.group.id);
      expect(ordinary.row).not.toHaveProperty("confinedTurn");
      await lets("Told.");
      expect(await verdict(await turn(() => press(ordinary))), "a button on an ordinary turn's line").toEqual(FREE);
      await lets("Seen.");
      await ended(ordinary);
      expect.soft(await verdict(await turn(() => press(mail))), "the old button").toEqual(CONFINED);
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 240_000);
});
