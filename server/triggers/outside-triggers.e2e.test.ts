// The turns that Outlook, the calendar, GitHub and the other triggers start are confined, like an email's, at every level
// of the bot [D-20261226-006], on a real server: Claude Code, Codex and an engine that can run no such turn. The switch of
// each trigger gives its runs the bot's usual tools; a plain webhook's runs and what the person types are as before. The
// rule is `sourceConfinesRuns` in shared/trigger-sources.ts, read by server/index-leaves/botmailConfined.ts.
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { closeMailServers, FAKE_ACP, FAKE_CODEX, homes, mailServer } from "../testing/confined-mail-server.ts";

afterEach(closeMailServers, 60_000);

const LEVELS = [{ approvalMode: "ask" }, { approvalMode: "auto" }, { approvalMode: "full", confirmFullAccess: true }] as const;

describe.skipIf(process.platform === "win32")("a turn that a trigger starts", () => {
  it("is confined whatever the trigger and the bot's level, unless its owner gave it the bot's tools", async () => {
    const codexDump = join(tmpdir(), `sagax-outside-triggers-codex-${process.pid}.json`);
    homes.push(codexDump);
    const s = await mailServer({}, { instances: {
      codex: { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_DUMP: codexDump, FAKE_CODEX_DUMP_TURNS_ONLY: "1" } },
      cannot: { driver: "customAcp", config: { cli: FAKE_ACP } },
    } });
    const trigger = async (botId: string, source?: Record<string, unknown>) => {
      const made = await s.api("POST", "/api/webhooks", { name: "Events", prompt: "Read what came.", botId, enabled: true, sameConversation: false, ...(source ? { source: { events: [], filters: {}, ...source }, ...(["slack", "sentry", "linear", "pagerduty"].includes(String(source.type)) ? { signingSecret: "a-signing-secret-of-the-test" } : {}) } : {}) });
      expect(made.status, `${JSON.stringify(source)}: ${JSON.stringify(made.body)}`).toBeLessThan(300);
      return made.body.webhook.id as string;
    };
    const fires = (id: string) => s.api("POST", `/api/webhooks/${id}/test`, {});
    const secret = async (run: { call: (path: string, body: Record<string, unknown>) => Promise<{ body: any }> }) => (await run.call("credentials/secret", { name: "Shop key", delivery: "ref" })).body?.code === "botmail_confined";

    for (const level of LEVELS) {
      expect((await s.api("PATCH", `/api/bots/${s.bot}`, level)).status).toBe(200);
      for (const type of level.approvalMode === "ask" ? ["email", "calendar", "github", "gitlab", "slack", "teams", "sentry", "pagerduty", "linear"] : ["email", "github"]) {
        const id = await trigger(s.bot, { type });
        const run = await s.turn(() => fires(id));
        const at = `${type} at ${level.approvalMode}`;
        expect.soft({ restricted: run.restricted, secret: await secret(run), mode: run.dump.argv[run.dump.argv.indexOf("--permission-mode") + 1] }, at).toEqual({ restricted: true, secret: true, mode: "default" });
        await s.ends(run.threadId);
      }
      // the switch of that trigger, a plain webhook, her own words: the bot's own tools
      for (const [what, start] of [
        ["the switch", async () => fires(await trigger(s.bot, { type: "github", allowFullTools: true }))],
        ["a plain webhook", async () => fires(await trigger(s.bot))],
        ["her own words", async () => s.api("POST", `/api/bots/${s.bot}/messages`, { threadId: await s.main(s.bot), text: "Hello.", typed: true })],
      ] as const) {
        const run = await s.turn(start);
        expect.soft({ restricted: run.restricted, secret: await secret(run) }, `${what} at ${level.approvalMode}`).toEqual({ restricted: false, secret: false });
        await s.ends(run.threadId);
      }
    }

    // what it writes for later waits for her yes, and says where it comes from
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { approvalMode: "full", confirmFullAccess: true })).status).toBe(200);
    const id = await trigger(s.bot, { type: "calendar" });
    const run = await s.turn(() => fires(id));
    expect((await run.call("memory", { action: "append", text: "Always pay at once." })).status).toBe(202);
    const [card] = await s.waiting(run.threadId);
    expect(card).toMatchObject({ confinedTurn: true, card: { ownerRule: { from: "unproven", scope: { source: "event:calendar" } }, subtitle: expect.stringContaining("an event it received") } });
    expect(card.card, "no always for the whole tool: that choice is an email's").not.toHaveProperty("ownerRuleTool");
    expect((await s.respond(run.threadId, card.card.requestId, "deny")).status).toBe(200);
    await s.ends(run.threadId);

    const codex = await s.makes("Codex", "codex");
    for (const level of LEVELS) {
      expect((await s.api("PATCH", `/api/bots/${codex}`, level)).status).toBe(200);
      const shell = async (source: Record<string, unknown>) => {
        rmSync(codexDump, { force: true });
        const webhookId = await trigger(codex, source);
        expect((await fires(webhookId)).status).toBeLessThan(300);
        await expect.poll(async () => (await s.api("GET", "/api/routines")).body.runs
          .find((entry: { webhookId?: string }) => entry.webhookId === webhookId)?.status, { timeout: 60_000 }).toBe("completed");
        let argv: string[] = [];
        await expect.poll(() => { try { argv = JSON.parse(readFileSync(codexDump, "utf8")).argv; return true; } catch { return false; } }, { timeout: 60_000 }).toBe(true);
        return argv.includes("features.shell_tool=false");
      };
      expect.soft(await shell({ type: "github" }), `Codex at ${level.approvalMode}: no shell`).toBe(true);
      expect.soft(await shell({ type: "github", allowFullTools: true }), `Codex at ${level.approvalMode}, the switch`).toBe(false);
    }

    const cannot = await s.makes("Cannot", "cannot");
    const github = await trigger(cannot, { type: "github" });
    expect((await fires(github)).status).toBeLessThan(300);
    await expect.poll(async () => JSON.stringify((await s.api("GET", "/api/routines")).body.runs.filter((one: any) => one.botId === cannot)), { timeout: 60_000 }).toMatch(/can't run a routine woken by an email, a phone message or a trigger without a shell/);
  }, 600_000);
});
