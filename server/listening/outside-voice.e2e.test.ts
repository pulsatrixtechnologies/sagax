// The turn that sums up what people said, on real servers, on bots at Full access [D-20261226-008]: with a voice from
// outside the organization, or one nobody can name, each action asks the person; between people of the organization it is
// an ordinary turn. A conversation listened to on Claude Code, Codex, an engine that is given no tool of the machine and
// one that can neither ask nor run without its own; a phone call on an organization server. The rule of whose voice it is
// is in server/index-leaves/outsideVoice.ts. Invented numbers and people.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { closeMailServers, FAKE_ACP, FAKE_CODEX, homes, mailServer } from "../testing/confined-mail-server.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { adasLine } from "../testing/org-phone-line.ts";

afterEach(closeMailServers, 60_000);

const ACT = "mcp__parcels__run_command";
const COLLEAGUE = "+15145550142", ADAS = "+15145550143", OUTSIDER = "+15145550177";
const BEN = { sub: "01J9S6BEN00000000000000B1", name: "Ben", preferred_username: "ben", email: "ben@acme.test", role: "employee", teams: [] } as const;

describe.skipIf(process.platform === "win32")("the turn that sums up what people said", () => {
  it("asks before each action once someone it cannot name was heard, on every engine, and not when only the person spoke", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-outside-voice-"));
    homes.push(dir);
    const ran = join(dir, "ran.jsonl"), decided = join(dir, "codex.json");
    const s = await mailServer({ FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: ACT, input: { command: "send notes" }, when: "listened conversation" }]) }, {
      instances: {
        codex: { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_MODE: "approval", FAKE_CODEX_DUMP: decided, FAKE_CODEX_APPROVAL_REQUEST: JSON.stringify({ method: "item/commandExecution/requestApproval", params: { itemId: "one", command: "send notes" } }) } },
        withheld: { driver: "opencodeGo", config: { cli: FAKE_ACP }, environment: { FAKE_ACP_TEXT_REPLY: "Summed up.", FAKE_ACP_MODELS: "fake-model" } },
        brief: { driver: "customAcp", config: { cli: FAKE_ACP }, environment: { FAKE_ACP_MODELS: "fake-model" } },
        cannot: { driver: "customAcp", config: { cli: FAKE_ACP }, environment: { FAKE_ACP_TEXT_REPLY: "Summed up.", FAKE_ACP_MODELS: "fake-model" } },
      },
    });
    expect((await s.api("PUT", "/api/config", { profile: { name: "Ada" } })).status).toBeLessThan(300);
    const listens = async (bot: string, label: string) => {
      const started = await s.api("POST", `/api/bots/${bot}/listening`, {});
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const stopped = await s.api("POST", `/api/listening/${started.body.session.sessionId}/stop`, { lines: [{ seq: 1, at: 1, speaker: "s1", text: "Send the notes to everyone." }], speakers: [{ key: "s1", label }] });
      expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
      return started.body.session.threadId as string;
    };
    /** Beside the welcome card of a new bot, which asks for nothing. */
    const waiting = async (threadId: string) => (await s.waiting(threadId)).filter((one) => one.card.requestId);
    const idle = (bot: string) => expect.poll(async () => (await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);
    const own = async (at: string, bot: string, threadId: string) => {
      const sent = await s.api("POST", `/api/bots/${bot}/messages`, { threadId, text: "Thanks.", typed: true });
      expect.soft({ status: sent.status, confined: Boolean(sent.body?.message?.confinedOpening) }, `${at}: the person's next words`).toEqual({ status: 202, confined: false });
      await idle(bot);
    };

    const brief = await s.makes("Brief", "brief");
    const thread = await listens(brief, "Speaker 1");
    await expect.poll(async () => (await s.messages(thread)).some((one) => one.role === "bot" && one.kind === "text" && one.callerData && one.text.startsWith("Summary in excerpts") && one.text.includes("Send the notes to everyone.")), { timeout: 60_000 }).toBe(true);

    for (const engine of ["mail", "codex", "withheld", "cannot"]) {
      for (const [voice, label] of [["the person alone", "Ada"], ["a voice with no name", "Speaker 1"]] as const) {
        const at = `${engine}, ${voice}`;
        const bot = await s.makes(at, engine);
        expect((await s.api("PATCH", `/api/bots/${bot}`, { approvalMode: "full", confirmFullAccess: true })).status, at).toBe(200);
        const threadId = await listens(bot, label);
        const outside = label !== "Ada";
        const row = async () => (await s.messages(threadId)).find((one) => one.listening);
        if (engine === "withheld" || engine === "cannot") {
          // neither acts by itself here: the summary is written, by the turn or, where no turn can ask, by one text with no tool
          await expect.poll(async () => (await s.messages(threadId)).filter((one) => one.role === "bot" && one.kind === "text").map((one) => one.text), { timeout: 60_000, message: `${at}: it is summed up` }).toContain("Summed up.");
          expect.soft((await s.messages(threadId)).filter((one) => one.tool && one.tool.ok === false).map((one) => one.tool.name), at).toEqual([]);
          expect.soft(await waiting(threadId), `${at}: no card`).toEqual([]);
        } else if (outside) {
          await expect.poll(async () => (await waiting(threadId)).length, { timeout: 60_000, message: `${at}: its action asks` }).toBe(1);
          const [card] = await waiting(threadId);
          expect.soft(card, `${at}: a confined turn's card`).toMatchObject({ confinedTurn: true, unprovenBy: expect.stringMatching(/^a9910119[0-9a-f]{24}$/), card: { ownerRule: { description: expect.stringContaining("about the same meeting or conversation") } } });
          expect((await s.respond(threadId, card.card.requestId, "allow")).status, at).toBe(200);
        } else {
          if (engine === "mail") await expect.poll(() => existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0, { timeout: 60_000, message: `${at}: it acts` }).toBe(1);
          else await expect.poll(() => { try { return JSON.stringify(JSON.parse(readFileSync(decided, "utf8")).decision); } catch { return ""; } }, { timeout: 60_000, message: `${at}: it acts` }).toMatch(/accept/);
          expect.soft((await s.messages(threadId)).filter((one) => one.kind === "options" && one.card.requestId), `${at}: no card`).toEqual([]);
        }
        await idle(bot);
        expect.soft(Boolean((await row())?.confinedFrom), `${at}: the conversation goes on confined`).toBe(outside);
        await own(at, bot, threadId);
      }
    }
  }, 420_000);

  it("a call is confined by the number that was talked with: someone outside, not a person of the organization", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-outside-call-"));
    const ran = join(dir, "ran.jsonl");
    const { s, ada, bot, phone, app } = await adasLine({ FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "mcp__sagax-environment__run_command", input: { command: "send notes" }, when: "Sagax phone call result" }]) }, {}, {}, { startMs: 120_000 });
    try {
      // Ada gave her number for the bot that calls; Ben, a colleague, gave his for a bot of his own
      expect((await s.api("PUT", `/api/bots/${bot}/reach-me`, ada, { channels: [], smsNumber: ADAS, hours: { mode: "always" } })).status, "Ada's own number").toBeLessThan(300);
      s.idp.directoryPeople = [...s.idp.directoryPeople, s.idp.personOf(BEN as never)];
      const ben = await s.signIn(BEN as never);
      const bens = (await s.api("POST", "/api/bots", ben, { name: "Cirrus" })).body.bot.id as string;
      expect((await s.api("PUT", `/api/bots/${bens}/reach-me`, ben, { channels: [], smsNumber: COLLEAGUE, hours: { mode: "always" } })).status, "Ben's own number, on his bot").toBeLessThan(300);
      const threadId = (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).threadId as string;
      const { principalId } = (await s.api("GET", "/api/org/directory", ada)).body.people[0];
      const calls = { outside: [OUTSIDER, "call_00000000000000a1"], silent: [OUTSIDER, "call_00000000000000a2"], inside: [COLLEAGUE, "call_00000000000000a3"], hers: [ADAS, "call_00000000000000a4"] } as const;
      const record = ([to, id]: readonly [string, string]) => [id, { id, principalId, botId: bot, threadId, digest: "d", status: "placed", createdAt: Date.now(), answeredAt: Date.now(),
        request: { to, purpose: "Confirm Friday.", mode: "conversation", language: "en", maxMinutes: 5 } }];
      await s.restart("SIGTERM");
      writeFileSync(join(s.home, ".sagax", "outbound-calls.json"), JSON.stringify({ version: 1, records: Object.fromEntries(Object.values(calls).map(record)), settings: { enabled: true, doNotCall: [] } }));
      const ends = async ([, ref]: readonly [string, string], talked = true) => {
        const sent = await phone("call_result" as never, undefined as never, { botId: bot, content: undefined, result: {
          ref, callSid: `CA${ref.slice(5).padStart(32, "0")}`, outcome: talked ? "completed" : "no-answer", durationSec: talked ? 60 : 0, points: talked ? ["Friday works."] : [], commitments: [] } });
        expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
      };
      const rows = async () => (await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[];
      const waiting = async () => (await rows()).filter((row) => row.kind === "options" && row.card?.requestId && !row.card.answered && !row.card.dismissed);
      const acted = () => existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0;
      const idle = () => expect.poll(async () => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);

      // the server has read what its restart cut once it answers her own words
      await expect.poll(async () => { await app("Hello."); await idle(); return (await rows()).some((row) => row.role === "bot" && row.kind === "text" && row.turnId); }, { timeout: 60_000, interval: 2_000 }).toBe(true);
      await ends(calls.inside);
      await expect.poll(acted, { timeout: 60_000, message: `a call with a person of the organization: ${s.log().slice(-1500)}` }).toBe(1);
      expect(await waiting(), "asks nothing").toEqual([]);
      await idle();
      await ends(calls.hers);
      await expect.poll(acted, { timeout: 60_000, message: "a call to the person herself" }).toBe(2);
      expect(await waiting(), "asks nothing").toEqual([]);
      await idle();
      await ends(calls.silent, false);
      await expect.poll(acted, { timeout: 60_000, message: "a call nobody answered holds no one's words" }).toBe(3);
      await idle();
      await ends(calls.outside);
      await expect.poll(async () => (await waiting()).length, { timeout: 60_000, message: `a call with someone outside: ${s.log().slice(-1500)}` }).toBe(1);
      expect(acted(), "nothing ran before the yes").toBe(3);
      const [card] = await waiting();
      expect.soft(card.confinedTurn).toBe(true);
      expect((await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: card.card.requestId, behavior: "allow" })).status).toBe(200);
      await expect.poll(acted, { timeout: 60_000, message: "the yes lets it act" }).toBe(4);
      await idle();
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 240_000);
});
