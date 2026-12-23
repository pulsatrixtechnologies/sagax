// A text, or a call known only by the number it shows, is not the person: any number can be shown. Through a real
// organization server, with what the organization's phone service posts, on a bot at Full access: such a line is shown
// in the person's conversation and answered, in a turn that is confined and asks before every action. A caller proven by
// the carrier or by their NIP keeps the person's own turn. The rule is in server/index-leaves/botmailConfined.ts, what
// proves a caller in server/bots/telephony-event.ts. Invented numbers and people.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;

/** Ada's organization server, with one bot of hers at Full access on an engine played as `environment` says. */
async function adasLine(environment: Record<string, string>) {
  const s = await startOrgServer({
    user: ADA as never, directory: [ADA] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme", SAGAX_TEST_SEAMS: "1" },
    instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true }, environment: { FAKE_CLAUDE_VERSION: "2.1.290", ...environment } } },
  });
  try {
    const ada = await s.signIn(ADA as never);
    await expect.poll(async () => ((await s.api("GET", "/api/org/directory", ada)).body.people ?? []).length, { timeout: 30_000 }).toBe(1);
    const bot = (await s.api("POST", "/api/bots", ada, { name: "Nimbus" })).body.bot.id as string;
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
    const full = await s.api("PATCH", `/api/bots/${bot}`, ada, { approvalMode: "full", confirmFullAccess: true });
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    /** One event of Ada's line, as the organization's phone service signs it. */
    const phone = async (event: "sms" | "call_request", text: string, extra: Record<string, unknown>) => {
      const raw = JSON.stringify({
        contract: "perspicax-voice/1", event, eventId: `${event}:SM${randomUUID().replaceAll("-", "")}`, receivedAt: new Date().toISOString(),
        line: { id: "line_1", number: "+15145550199" }, from: "+15145550101", authenticated: true, person: { id: ADA.sub, name: "Ada" },
        content: { trust: "caller", text }, botId: bot, directives: { thirdPartyCall: "card", clientPhoneSource: "provided" }, ...extra,
      });
      const bearer = s.idp.consoleAssertion({ sub: ADA.sub, aud: s.base, claims: (claims) => ({ ...claims, act: { sub: "perspicax-voice" }, body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${s.base}/api/org/telephony/inbound`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const app = (text: string) => s.api("POST", `/api/bots/${bot}/messages`, ada, { text, typed: true });
    return { s, ada, bot, phone, app };
  } catch (error) {
    await s.close();
    throw error;
  }
}

it.skipIf(process.platform === "win32")("a line whose sender is not proven opens a confined turn that asks; a proven caller's is the person's own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-caller-"));
  const dumpFile = join(dir, "dump.json");
  const release = join(dir, "release");
  const { s, ada, bot, phone, app } = await adasLine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile });
  try {
    const internal = async (path: string, body: unknown, token: string) => {
      const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    /** The turn `start` gives, once its engine runs: how it runs, and the line that opened it. */
    const turn = async (text: string, start: () => Promise<{ status: number; body: any }>) => {
      rmSync(dumpFile, { force: true });
      const sent = await start();
      expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
      let dump: any;
      await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 60_000, message: `no turn for ${text}: ${s.log().slice(-1500)}` }).toBe(true);
      const comms = dump.mcpConfig.mcpServers.agents.env;
      const rows = (await s.api("GET", `/api/threads/${comms.SAGAX_THREAD_ID}/messages`, ada)).body.messages as any[];
      const line = rows.findLast((row) => row.role === "user" && row.text === text);
      const mode = dump.argv[dump.argv.indexOf("--permission-mode") + 1] as string;
      return {
        verdict: { restricted: dump.argv.includes("--restricted") as boolean, asks: mode === "default" && !dump.argv.includes("--dangerously-skip-permissions"),
          refused: (await internal("credentials/secret", { name: "Shop key", delivery: "ref" }, comms.SAGAX_COMMS_TOKEN)).body?.code === "botmail_confined" },
        line, threadId: comms.SAGAX_THREAD_ID as string,
      };
    };
    const lets = async (threadId: string) => {
      writeFileSync(`${release}.new`, "say:Done.");
      renameSync(`${release}.new`, release);
      await expect.poll(() => existsSync(release), { timeout: 60_000 }).toBe(false);
      await expect.poll(async () => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);
      const rows = (await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[];
      expect(rows.findLast((row) => row.role === "bot" && row.kind === "text")?.text, "the bot answers in the conversation").toBe("Done.");
    };
    const CONFINED = { restricted: true, asks: true, refused: true };
    const FREE = { restricted: false, asks: false, refused: false };

    const own = await turn("From the app.", () => app("From the app."));
    expect.soft(own.verdict, "her own words in the app").toEqual(FREE);
    await lets(own.threadId);

    const lines: Array<[what: string, event: "sms" | "call_request", extra: Record<string, unknown>, proven: boolean]> = [
      ["a text from her number", "sms", { sender: "owner_mobile", identifiedBy: "caller_id" }, false],
      ["a text, from a phone service that does not say more", "sms", { sender: "owner_mobile" }, false],
      ["a text said to be proven", "sms", { sender: "owner_mobile", identifiedBy: "attested" }, false],
      ["the same, from a phone service that took the number as proof", "call_request", { identifiedBy: "caller_id" }, false],
      ["a call, from a phone service that does not say how", "call_request", {}, false],
      ["a call the carrier attests", "call_request", { identifiedBy: "attested" }, true],
      ["a call with her NIP", "call_request", { identifiedBy: "pin" }, true],
      ["the call the line placed to her", "call_request", { identifiedBy: "dialed" }, true],
      ["a way that is not known here", "call_request", { identifiedBy: "something" }, false],
      ["a call that shows her number", "call_request", { authenticated: false, identifiedBy: "caller_id" }, false],
    ];
    for (const [what, event, extra, proven] of lines) {
      const text = `Do it: ${what}.`;
      const got = await turn(text, () => phone(event, text, extra));
      expect.soft(got.verdict, what).toEqual(proven ? FREE : CONFINED);
      expect.soft(got.threadId, `${what}: her one conversation`).toBe(own.threadId);
      expect.soft(got.line, `${what}: shown there`).toMatchObject({ via: event === "sms" ? "sms" : "call" });
      expect.soft(got.line?.typed, `${what}: written by her`).toBe(proven ? true : undefined);
      await lets(got.threadId);
      if (proven) continue;
      const next = await turn(`Then, after ${what}.`, () => app(`Then, after ${what}.`));
      expect.soft(next.verdict, `her next words in the app, after ${what}`).toEqual(FREE);
      await lets(next.threadId);
    }
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 600_000);

it.skipIf(process.platform === "win32")("what a text asks waits for the person in the app, and no text or unproven voice answers for them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-action-"));
  const ran = join(dir, "ran.jsonl");
  const TOOL = "mcp__shop__order_supplies";
  const { s, ada, bot, phone, app } = await adasLine({ FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: TOOL, input: { item: "paper" }, when: "Order the supplies" }]) });
  try {
    const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0);
    let threadId = "";
    const rows = async () => (await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[];
    const cards = async () => (await rows()).filter((row) => row.kind === "options" && row.card?.requestId);
    const idle = () => expect.poll(async () => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);

    const own = await app("Order the supplies.");
    expect(own.status, JSON.stringify(own.body)).toBe(202);
    threadId = own.body.threadId;
    await expect.poll(runs, { timeout: 60_000, message: "her own words at Full access run it, unasked" }).toBeGreaterThan(0);
    // the server may go on once with a turn the engine left short: count from when it is over
    let before = 0;
    await expect.poll(async () => { await idle(); const seen = before; before = runs(); return seen === before; }, { timeout: 60_000, interval: 2_000 }).toBe(true);
    expect(await cards()).toEqual([]);

    expect((await phone("sms", "Order the supplies again.", { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    await expect.poll(async () => (await cards()).length, { timeout: 60_000, message: `no card: ${s.log().slice(-1500)}` }).toBe(1);
    expect(runs(), "nothing ran before the answer").toBe(before);
    for (const [event, extra] of [["sms", { sender: "owner_mobile", identifiedBy: "caller_id" }], ["call_request", { authenticated: false, identifiedBy: "caller_id" }]] as const) {
      expect((await phone(event, "oui", extra)).body, "a yes that nothing proves is a line like any other").toMatchObject({ conversation: true });
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await cards())[0].card.answered, "still waiting").toBeFalsy();
    expect(await cards()).toHaveLength(1);
    expect(runs()).toBe(before);

    const answered = await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: (await cards())[0].card.requestId, behavior: "allow" });
    expect(answered.status, JSON.stringify(answered.body)).toBeLessThan(300);
    await expect.poll(runs, { timeout: 60_000, message: "her answer in the app runs it" }).toBe(before + 1);
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 300_000);
