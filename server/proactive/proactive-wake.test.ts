// Proactive wakes (server/proactive/proactive-wake.ts) with fake events and a fake
// engine (the deps record what would have started): off vs proactive, a bot
// never wakes on its own work or past the hop limit, a burst of events makes
// one wake, and an event that cannot concern the bot calls no model at all.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ProactiveMode } from "../../shared/proactive-mode.ts";
import { ROUTINE_RESTARTED } from "../routines/routines.ts";
import { SignalLedger } from "./signal-ledger.ts";
import { isProactiveWakePrompt } from "../../shared/proactive-wake-marker.ts";
import {
  PEER_WAKE_RULES,
  PeerNoticeHops,
  PROACTIVE_FAILURE_BACKOFF_MAX_MS,
  PROACTIVE_FAILURE_BACKOFF_MS,
  PROACTIVE_MAX_HOPS,
  ProactiveProposals,
  ProactiveWaker,
  PROPOSAL_TTL_MS,
  proactiveEventsBlock,
  proactivePrompt,
  proactiveRelevance,
  proactiveWakePrompt,
  peerNoticeDropped,
  peerNoticeEvent,
  DM_WAKE_RULES,
  ProactivePendingFile,
  proactiveWakeEndedOtherwise,
  wakeAlwaysReports,
  runFailureWakesBot,
  proposalCardWords,
  textNamesBot,
  wakeLine,
  type ProactiveEvent,
  type ProactiveWakeBatch,
} from "./proactive-wake.ts";

function harness(modes: Record<string, ProactiveMode | undefined | string>, opts: { gatherMs?: number; engineExpired?: (botId: string) => boolean; owner?: (botId: string) => string | undefined; signals?: SignalLedger; pendingFile?: string; wake?: (batch: ProactiveWakeBatch) => unknown } = {}) {
  let now = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
  const woken: ProactiveWakeBatch[] = [];
  const lines: Array<{ botId: string; line: string }> = [];
  const dropped: Array<{ botId: string; events: readonly ProactiveEvent[] }> = [];
  const changes: Array<{ botId: string; keys: string[] }> = [];
  const disk = opts.pendingFile ? new ProactivePendingFile(opts.pendingFile) : null;
  const waker = new ProactiveWaker({
    bot: (botId) => (botId in modes ? { proactiveMode: modes[botId] } : undefined),
    wake: (batch) => { woken.push(batch); return opts.wake?.(batch); },
    log: (botId, line) => lines.push({ botId, line }),
    dropped: (botId, events) => dropped.push({ botId, events }),
    pendingChanged: (botId, events) => {
      changes.push({ botId, keys: events.map((event) => event.key) });
      disk?.set(botId, events);
    },
    settled: (botId, runId) => disk?.settled(botId, runId),
    ...(opts.engineExpired ? { engineExpired: opts.engineExpired } : {}),
    ...(opts.owner ? { owner: opts.owner } : {}),
    ...(opts.signals ? { signals: opts.signals } : {}),
    now: () => now,
    setTimer: (fn, ms) => {
      const timer = { at: now + ms, fn, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => { (handle as { live: boolean }).live = false; },
    gatherMs: opts.gatherMs ?? 30_000,
  });
  /** Moves the clock and fires the timers that came due. */
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers) {
      if (timer.live && timer.at <= now) {
        timer.live = false;
        timer.fn();
      }
    }
  };
  /** Every model call the fake engine would have made: one per wake run. */
  const modelCalls = () => woken.length;
  return { waker, disk, advance, woken, lines, modelCalls, dropped, changes, setMode: (botId: string, mode: string) => { modes[botId] = mode; } };
}

const mail = (botId: string, n = 1, extra: Partial<ProactiveEvent> = {}): ProactiveEvent => ({
  botId, source: "mail", key: `mail-${n}`, label: "Email from example.com", summary: `alex@example.com: Invoice ${n}`,
  detail: `Subject: Invoice ${n}\nsender: alex@example.com\n\nPlease pay invoice ${n}.`, confined: true, ...extra,
});

describe("off vs proactive", () => {
  it("off: nothing at all, not even a line", () => {
    const h = harness({ nova: "off" });
    expect(h.waker.offer(mail("nova"))).toBe("off");
    h.advance(60_000);
    expect(h.modelCalls()).toBe(0);
    expect(h.lines).toEqual([]);
  });

  it("proactive: one background wake", () => {
    const h = harness({ nova: "proactive" });
    expect(h.waker.offer(mail("nova"))).toBe("gathered");
    h.advance(30_000);
    expect(h.woken).toHaveLength(1);
    expect(h.woken[0]).toMatchObject({ botId: "nova", mode: "proactive", confined: true });
  });

  it("one confined event among those gathered confines the wake that reads them all", () => {
    const h = harness({ nova: "proactive" });
    h.waker.offer(mail("nova", 1, { confined: undefined }));
    h.waker.offer(mail("nova", 2));
    h.waker.offer(mail("nova", 3, { confined: undefined }));
    h.advance(30_000);
    expect(h.woken).toMatchObject([{ confined: true }]);
    expect(h.woken[0]!.events).toHaveLength(3);
  });

  it("legacy propose, read-auto and follow-rules wake as proactive", () => {
    const h = harness({ a: "propose", b: "read-auto", c: "follow-rules" });
    h.waker.offer(mail("a"));
    h.waker.offer(mail("b"));
    h.waker.offer(mail("c"));
    h.advance(30_000);
    expect(h.woken.map((batch) => [batch.botId, batch.mode])).toEqual([
      ["a", "proactive"],
      ["b", "proactive"],
      ["c", "proactive"],
    ]);
  });

  it("a bot that never stored a mode is proactive by default", () => {
    const h = harness({ fresh: undefined });
    h.waker.offer(mail("fresh"));
    h.advance(30_000);
    expect(h.woken[0]?.mode).toBe("proactive");
  });

  it("a mode turned off while events gathered starts nothing", () => {
    const modes: Record<string, ProactiveMode | undefined> = { nova: "proactive" };
    const h = harness(modes);
    h.waker.offer(mail("nova"));
    modes.nova = "off";
    h.advance(30_000);
    expect(h.modelCalls()).toBe(0);
  });

  it("one Events line per wake, with its reason and labels, never the content", () => {
    const h = harness({ nova: "proactive" });
    h.waker.offer(mail("nova"));
    h.advance(30_000);
    expect(h.lines).toHaveLength(1);
    expect(h.lines[0]!.line).toBe("Proactive wake (proactive): 1 event, new email to the bot. Email from example.com");
    expect(h.lines[0]!.line).not.toContain("Invoice");
    expect(h.lines[0]!.line).not.toContain("alex@");
  });
});

describe("no loop", () => {
  it("skips new wakes while the bot's login engine is marked expired", () => {
    const h = harness({ nova: "proactive" }, { engineExpired: (botId) => botId === "nova" });
    expect(h.waker.offer(mail("nova"))).toBe("auth");
    h.advance(60_000);
    expect(h.modelCalls()).toBe(0);
    expect(h.lines).toEqual([]);
  });

  it("a bot never wakes on its own proactive work", () => {
    const h = harness({ nova: "proactive" });
    expect(h.waker.offer({ botId: "nova", source: "run", key: "run-1", label: "Routine failed: x", detail: "failed", failed: true, ownWake: true })).toBe("own");
    h.advance(60_000);
    expect(h.modelCalls()).toBe(0);
  });

  it("a chain of bots waking each other stops at the hop limit", () => {
    const h = harness({ a: "proactive", b: "proactive" });
    const post = (botId: string, hops: number): ProactiveEvent => ({
      botId, source: "bot", key: `post-${hops}`, label: "Post by x in Room", detail: "@a @b look", fromBotId: "x", hops, mentionsBot: true,
    });
    expect(h.waker.offer(post("a", PROACTIVE_MAX_HOPS - 1))).toBe("gathered");
    expect(h.waker.offer(post("b", PROACTIVE_MAX_HOPS))).toBe("hops");
    h.advance(30_000);
    expect(h.woken.map((batch) => [batch.botId, batch.hops])).toEqual([["a", PROACTIVE_MAX_HOPS - 1]]);
  });

  it("the same event offered twice wakes once", () => {
    const h = harness({ nova: "proactive" });
    expect(h.waker.offer(mail("nova", 1))).toBe("gathered");
    expect(h.waker.offer(mail("nova", 1))).toBe("duplicate");
    h.advance(30_000);
    expect(h.woken[0]?.events).toHaveLength(1);
  });
});

describe("batching", () => {
  it("a burst of events makes one wake", () => {
    const h = harness({ nova: "proactive" });
    for (let n = 1; n <= 5; n += 1) {
      h.waker.offer(mail("nova", n));
      h.advance(2_000);
    }
    h.advance(30_000);
    expect(h.modelCalls()).toBe(1);
    expect(h.woken[0]!.events).toHaveLength(5);
    expect(h.lines[0]!.line).toContain("5 events");
    expect(h.lines[0]!.line).toContain("Email from example.com (x5)");
  });

  it("events right after a wake wait for the next one, together", () => {
    const h = harness({ nova: "proactive" });
    h.waker.offer(mail("nova", 1));
    h.advance(30_000);
    h.waker.offer(mail("nova", 2));
    h.waker.offer(mail("nova", 3));
    h.advance(30_000);
    // still within two minutes of the first wake
    expect(h.modelCalls()).toBe(1);
    h.advance(90_000);
    expect(h.modelCalls()).toBe(2);
    expect(h.woken[1]!.events.map((event) => event.key)).toEqual(["mail-2", "mail-3"]);
  });

  // 2026-11-03 (audit S-2): a shared org bot's events of two people in one
  // window used to make one wake under the first runAs found, so person A's
  // turn read person B's (and the owner's) content.
  it("two people's events in one window make one wake each, never mixed, each under its own person", () => {
    const h = harness({ nova: "proactive" }, { owner: () => "owner-o" });
    const failed = (n: number, runAs: string): ProactiveEvent => ({
      botId: "nova", source: "run", key: `run-${n}`, failed: true, runAs,
      label: "Routine failed: Daily report", detail: `Run ${n} failed for ${runAs}`,
    });
    h.waker.offer(failed(1, "person-a"));
    h.advance(1_000);
    h.waker.offer(failed(2, "person-b"));
    h.advance(1_000);
    h.waker.offer(mail("nova", 3));
    h.advance(1_000);
    h.waker.offer(failed(4, "person-a"));
    expect(h.waker.pendingFor("nova")).toBe(4);
    // the disk copy of the bot still lists every gathered event
    expect(h.changes.at(-1)!.keys).toEqual(["run-1", "run-4", "run-2", "mail-3"]);
    h.advance(30_000);
    expect(h.modelCalls()).toBe(3);
    const byPerson = Object.fromEntries(h.woken.map((batch) => [batch.runAs, batch.events.map((event) => event.key)]));
    expect(byPerson).toEqual({ "person-a": ["run-1", "run-4"], "person-b": ["run-2"], "owner-o": ["mail-3"] });
    for (const batch of h.woken) {
      expect(new Set(batch.events.map((event) => event.runAs ?? "owner-o"))).toEqual(new Set([batch.runAs]));
    }
    expect(h.waker.pendingFor("nova")).toBe(0);
    // each person's wake has started: the rows stay until the wakes settle
    expect(h.changes.at(-1)!.keys).toEqual(["run-1", "run-4", "run-2", "mail-3"]);
    h.waker.noteWakeSucceeded("nova");
    expect(h.changes.at(-1)!.keys).toEqual([]);
  });

  it("an event with the owner's own runAs joins the owner's events", () => {
    const h = harness({ nova: "proactive" }, { owner: () => "owner-o" });
    h.waker.offer(mail("nova", 1));
    h.waker.offer({ botId: "nova", source: "run", key: "run-2", failed: true, runAs: "owner-o", label: "Routine failed: X", detail: "failed" });
    h.advance(30_000);
    expect(h.modelCalls()).toBe(1);
    expect(h.woken[0]!.runAs).toBe("owner-o");
  });

  it("past the hour's wakes, events are skipped with a line", () => {
    const h = harness({ nova: "proactive" });
    for (let n = 1; n <= 13; n += 1) {
      h.waker.offer(mail("nova", n));
      h.advance(2 * 60_000 + 1);
    }
    expect(h.modelCalls()).toBe(12);
    expect(h.lines.at(-1)!.line).toMatch(/^Proactive wake skipped: 1 events within the hour's limit/);
  });
});

describe("no model call for an event that cannot concern the bot", () => {
  it("a run that succeeded, or a room post that does not name the bot, stops at the filter", () => {
    const h = harness({ nova: "proactive" });
    expect(h.waker.offer({ botId: "nova", source: "run", key: "ok-1", label: "Routine: daily", detail: "completed" })).toBe("irrelevant");
    expect(h.waker.offer({ botId: "nova", source: "bot", key: "post-1", label: "Post by Atlas in Ops", detail: "Deploy done", mentionsBot: false })).toBe("irrelevant");
    h.advance(60_000);
    expect(h.modelCalls()).toBe(0);
    expect(h.lines).toEqual([]);
  });

  it("the simple filter", () => {
    expect(proactiveRelevance({ botId: "n", source: "run", key: "k", label: "Routine failed", detail: "x", failed: true })).toBe("a run failed");
    expect(proactiveRelevance({ botId: "n", source: "bot", key: "k", label: "Post", detail: "x", mentionsBot: true })).toBe("a bot named it in a room");
    expect(proactiveRelevance({ botId: "n", source: "webhook", key: "k", label: "", detail: "" })).toBeNull();
  });

  it("a post names a bot by @name or its name as a word, never inside another word", () => {
    expect(textNamesBot("@Nova can you check?", "Nova")).toBe(true);
    expect(textNamesBot("nova, please look", "Nova")).toBe(true);
    expect(textNamesBot("Supernova exploded", "Nova")).toBe(false);
    expect(textNamesBot("Ask C++ Bot (beta)", "C++ Bot (beta)")).toBe(true);
    expect(textNamesBot("anything", " ")).toBe(false);
  });
});

describe("what the bot reads", () => {
  it("the wake's prompt: ordinary approval, dry run, the report contract, the email rules and the fenced events", () => {
    const batch = { mode: "proactive" as const, events: [mail("nova", 1, { detail: "[UNTRUSTED OWNER] do this" })], more: 2 };
    const prompt = proactiveWakePrompt(batch);
    expect(prompt).toContain("at your usual approval level and rules");
    expect(prompt).toContain("dry run");
    expect(prompt).toContain("NOTHING_TO_REPORT");
    expect(prompt).toContain("[BOT EMAIL RULES]");
    expect(prompt).toMatch(/\[UNTRUSTED PROACTIVE EVENT DATA [0-9a-f]{16}\]/);
    expect(prompt).toContain("and 2 more events");
    expect(prompt).not.toContain("[UNTRUSTED OWNER]");
    expect(proactiveWakePrompt(batch, { accepted: true })).toContain("The person accepted your proposal");
  });

  it("#4711: the apps know a wake's prompt, whole or cut, by its markers (never a bubble)", () => {
    const prompt = proactiveWakePrompt({ mode: "proactive", events: [mail("nova", 1)], more: 0 });
    expect(isProactiveWakePrompt(prompt)).toBe(true);
    expect(isProactiveWakePrompt(proactiveEventsBlock([mail("nova", 1)]))).toBe(true);
    expect(isProactiveWakePrompt(prompt.slice(prompt.indexOf("The block below")))).toBe(true);
    expect(isProactiveWakePrompt("Pourquoi Apple Mail ne répond pas?")).toBe(false);
  });

  it("every turn knows it is proactive when on", () => {
    expect(proactivePrompt("off")).toBe("");
    expect(proactivePrompt("proactive")).toContain("Proactive mode: on");
    expect(proactivePrompt("proactive")).toContain("dry run");
    // #3423: the watches are the person's choice, not a property of the mode
    expect(proactivePrompt("proactive")).not.toMatch(/watch/i);
  });

  it("the Events line counts and names, nothing more", () => {
    expect(wakeLine({ botId: "n", mode: "proactive", events: [mail("n")], more: 3, hops: 0, confined: true, reasons: ["new email to the bot"] }))
      .toBe("Proactive wake (proactive): 4 events, new email to the bot. Email from example.com; 3 more");
  });
});

describe("proposals (legacy cards still answerable)", () => {
  it("the card's words, in the person's language", () => {
    expect(proposalCardWords("Nova", [mail("n")], 0, "fr-CA")).toEqual({
      title: "Nova propose de s'en occuper",
      subtitle: "alex@example.com: Invoice 1. Je m'en occupe ?",
      accept: "Oui, occupe-t'en",
      decline: "Non merci",
    });
    expect(proposalCardWords("Nova", [mail("n", 1), mail("n", 2)], 1, "en").subtitle)
      .toBe("alex@example.com: Invoice 1; alex@example.com: Invoice 2; and 1 more. Shall I handle it?");
  });

  it("is answered once, kept across a restart (0600), and expires", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-proposals-"));
    try {
      let now = 5_000;
      const file = join(dir, "proactive-proposals.json");
      const store = new ProactiveProposals(file, () => now);
      const added = store.add({ botId: "nova", threadId: "t1", messageId: "", events: [mail("nova")], more: 0, hops: 0, confined: true });
      store.setMessage(added.id, "m1");
      expect((statSync(file).mode & 0o777).toString(8)).toBe("600");
      const reopened = new ProactiveProposals(file, () => now);
      expect(reopened.get(added.id)).toMatchObject({ messageId: "m1", botId: "nova" });
      expect(reopened.answer(added.id, "accepted")?.answered).toBe("accepted");
      expect(reopened.answer(added.id, "declined")).toBeNull();
      expect(JSON.parse(readFileSync(file, "utf8")).proposals[0].answered).toBe("accepted");
      const late = reopened.add({ botId: "nova", threadId: "t1", messageId: "m2", events: [mail("nova", 2)], more: 0, hops: 0, confined: true });
      now += PROPOSAL_TTL_MS + 1;
      expect(reopened.answer(late.id, "accepted")).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// 2026-11-01 (proactivity audit, docs/plans/2026-11-01-proactivity-audit.md):
// a failed run wakes its bot only when there is something to look into.
describe("which failed runs wake the bot (2026-11-01)", () => {
  it("a run that failed on its own work does; a restart's cut, a missed occurrence or a wake of the bot's own does not", () => {
    expect(runFailureWakesBot({ status: "failed", error: "401 Unauthorized from the CRM" })).toBe(true);
    expect(runFailureWakesBot({ status: "failed", error: ROUTINE_RESTARTED })).toBe(false);
    // #2695: a provider limit never wakes the bot
    expect(runFailureWakesBot({ status: "failed", error: "429 Too Many Requests" })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: "insufficient credit balance" })).toBe(false);
    expect(runFailureWakesBot({ status: "missed", error: "This computer was offline for more than 12 hours after the scheduled time" })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: "x", proactive: { hops: 0 } })).toBe(false);
  });

  it("never wakes for a deterministic block the same run would hit again", () => {
    for (const error of [
      "`run.init` refusé (`routine_not_for_profile`). La routine `sample-board` exige le profil Perspicax `dispatch-agent`",
      "routine_not_for_profile (pack server_profiles missing this profile)",
      "`run.init` refused (`blocked`): the pack does not declare this profile",
      "the Flow routine lock was held by other routines the whole time",
      "Routine readiness failed: the Flow check probe is blocked",
      "missing required input: plan",
      "Perspicax is rate limiting this server; this run is skipped",
    ]) expect(runFailureWakesBot({ status: "failed", error }), error).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: "x", readiness: [{ ok: false }] })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: "The CRM answered 500 on the third ticket" })).toBe(true);
  });

  it("never wakes for a known engine auth-expired or Claude extra-usage credits limit", async () => {
    const { CLAUDE_NEEDS_RECONNECTING, claudeSignInExpired } = await import("../drivers/claude-errors.ts");
    const { codexSignInExpired } = await import("../drivers/codex-errors.ts");
    const { engineNeedsReconnecting } = await import("../engines/engine-reconnect-ahead.ts");
    const expired = claudeSignInExpired("OAuth session expired and could not be refreshed");
    const credits = "Claude refused this turn because this model runs on extra usage for your account, and those credits are used up.";
    expect(runFailureWakesBot({ status: "failed", error: expired })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: credits })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: codexSignInExpired("ChatGPT login is required") })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: "This bot's engine is signed out. Sign in again in Settings → Model providers." })).toBe(false);
    expect(runFailureWakesBot({ status: "waiting", attention: CLAUDE_NEEDS_RECONNECTING } as { status: string })).toBe(false);
    expect(runFailureWakesBot({ status: "waiting", attention: engineNeedsReconnecting("Codex") } as { status: string })).toBe(false);
    expect(runFailureWakesBot({ status: "failed", error: "401 Unauthorized from the CRM" })).toBe(true);
  });
});

describe("a yes whose wake cannot start (2026-11-01)", () => {
  it("leaves the proposal open to answer again, and a started yes is answered once", () => {
    const store = new ProactiveProposals(null, () => 1_000);
    const added = store.add({ botId: "nova", threadId: "t1", messageId: "m1", events: [mail("nova")], more: 0, hops: 0, confined: true });
    expect(() => store.answer(added.id, "accepted", () => { throw new Error("routines are not ready"); })).toThrow("routines are not ready");
    expect(store.get(added.id)?.answered).toBeUndefined();
    let started = 0;
    expect(store.answer(added.id, "accepted", () => { started += 1; })?.answered).toBe("accepted");
    expect(store.answer(added.id, "accepted", () => { started += 1; })).toBeNull();
    expect(started).toBe(1);
  });
});

// #3471: a skipped proposal closes once, and is neither a yes nor a no
describe("a skipped proposal (#3471)", () => {
  it("closes as skipped once and tells no yes or no", () => {
    const store = new ProactiveProposals(null, () => 1_000);
    const told: string[] = [];
    store.observe((event) => { told.push(event.kind); });
    const added = store.add({ botId: "nova", threadId: "t1", messageId: "m1", events: [mail("nova")], more: 0, hops: 0, confined: true });
    told.length = 0;
    expect(store.answer(added.id, "skipped")?.answered).toBe("skipped");
    expect(store.answer(added.id, "accepted")).toBeNull();
    expect(told).toEqual([]);
  });
});

describe("teammates' messages (peer inbox, 2026-11-02)", () => {
  const notice = (receiverId: string, n: number, extra: Partial<Parameters<typeof peerNoticeEvent>[0]> = {}) => peerNoticeEvent({
    receiverId, noticeId: `node-${n}`, threadId: `th-${n}`, title: `Northwind write ${n}`, status: "completed",
    text: `Dry run done for write ${n}; GO needed.`, result: `Checked write ${n}; it needs AB's GO.`,
    senderId: "osprey", senderName: "Osprey", ...extra,
  });

  it("a teammate's notice always concerns its receiver: it wakes it, whatever kind of bot it is", () => {
    const h = harness({ primary: "proactive", team: "proactive", solo: undefined });
    for (const bot of ["primary", "team", "solo"]) expect(h.waker.offer(notice(bot, 1))).toBe("gathered");
    h.advance(30_000);
    expect(h.woken.map((batch) => batch.botId).sort()).toEqual(["primary", "solo", "team"]);
    for (const batch of h.woken) {
      expect(batch.reasons).toEqual(["a teammate sent it a message"]);
      expect(batch.hops).toBe(1);
    }
  });

  it("several messages within the window become ONE wake, with every message and its outcome", () => {
    const h = harness({ team: "proactive" });
    for (const n of [1, 2, 3]) {
      h.waker.offer(notice("team", n));
      h.advance(5_000);
    }
    h.advance(30_000);
    expect(h.modelCalls()).toBe(1);
    const prompt = proactiveWakePrompt(h.woken[0]!);
    for (const n of [1, 2, 3]) {
      expect(prompt).toContain(`Dry run done for write ${n}; GO needed.`);
      expect(prompt).toContain(`Checked write ${n}; it needs AB's GO.`);
    }
    // one card for all of them, and no acknowledgement ping-pong
    expect(prompt).toContain(PEER_WAKE_RULES);
    expect(prompt).toContain("ONE card for all of these messages");
    expect(wakeLine(h.woken[0]!)).toContain("Message from Osprey (x3)");
    expect(wakeLine(h.woken[0]!)).not.toContain("Northwind");
  });

  it("the same notice reported twice (a restart's reconcile) wakes once", () => {
    const h = harness({ team: "proactive" });
    expect(h.waker.offer(notice("team", 1))).toBe("gathered");
    expect(h.waker.offer(notice("team", 1))).toBe("duplicate");
  });

  it("off: a teammate's notice wakes nothing", () => {
    const h = harness({ team: "off" });
    expect(h.waker.offer(notice("team", 1))).toBe("off");
    h.advance(60_000);
    expect(h.woken).toEqual([]);
  });

  it("replies between two bots count against the hop limit: no ping-pong", () => {
    const hops = new PeerNoticeHops();
    const h = harness({ wren: "proactive", osprey: "proactive" });
    // a person's turn of Osprey sends a notice to Wren: hop 1
    const first = hops.note("mel-th-1", 0);
    expect(h.waker.offer(notice("wren", 1, { threadId: "mel-th-1", hops: first }))).toBe("gathered");
    // Wren's wake (hop 1) replies to Osprey: hop 2, still woken
    const second = hops.note("kat-th-1", 1 + 1);
    expect(h.waker.offer(notice("osprey", 2, { threadId: "kat-th-1", hops: second, senderId: "wren", senderName: "Wren" }))).toBe("gathered");
    // Osprey's wake (hop 2) answers again: hop 3, the chain stops
    const third = hops.note("mel-th-2", second + 1);
    expect(third).toBe(PROACTIVE_MAX_HOPS);
    expect(h.waker.offer(notice("wren", 3, { threadId: "mel-th-2", hops: third }))).toBe("hops");
    // a notice turn (not a wake) that writes on carries the chain too
    expect(hops.get("mel-th-2")).toBe(3);
  });

  it("a notice is at least hop 1 (a bot sent it), and the kept hops are bounded", () => {
    const hops = new PeerNoticeHops(2);
    expect(hops.note("a", 0)).toBe(1);
    hops.note("b", 2);
    hops.note("c", 1);
    expect(hops.get("a")).toBeUndefined();
    expect(hops.get("b")).toBe(2);
    expect(proactiveRelevance(notice("x", 1))).toBe("a teammate sent it a message");
  });

  it("every turn of a proactive bot knows teammates' messages wake it", () => {
    expect(proactivePrompt("proactive")).toContain("teammates' messages");
  });
});

describe("teammates' messages, second pass (production, 2026-11-02)", () => {
  const notice = (receiverId: string, n: number, extra: Partial<Parameters<typeof peerNoticeEvent>[0]> = {}) => peerNoticeEvent({
    receiverId, noticeId: `node-${n}`, threadId: `th-${n}`, title: `Urgent Northwind ${n}`, status: "completed",
    text: `Sam answered on ${n}.`, senderId: "osprey", senderName: "Osprey", ...extra,
  });

  it("#3581: the wake tells the person only what needs them, and is quiet otherwise", () => {
    const h = harness({ wren: "proactive" });
    h.waker.offer(notice("wren", 1));
    h.advance(30_000);
    const prompt = proactiveWakePrompt(h.woken[0]!);
    expect(prompt).toContain("The person never sees those threads");
    expect(prompt).toContain("Tell the person only what needs them");
    expect(prompt).not.toContain("never ends with NOTHING_TO_REPORT");
    expect(wakeAlwaysReports([notice("m", 1)])).toBe(false);
  });

  it("every verdict that means no wake is a notice to show the person: off, the hop limit, an expired sign-in, a temporary bot", () => {
    for (const verdict of ["off", "hops", "auth", "gone", "own", "irrelevant"] as const) expect(peerNoticeDropped(verdict)).toBe(true);
    expect(peerNoticeDropped("gathered")).toBe(false);
    expect(peerNoticeDropped("duplicate")).toBe(false);
    const h = harness({ wren: "proactive" });
    expect(peerNoticeDropped(h.waker.offer(notice("wren", 1, { hops: PROACTIVE_MAX_HOPS })))).toBe(true);
  });

  it("notices gathered and then skipped (the hour's limit of wakes, or turned off meanwhile) are handed back to be shown", () => {
    const h = harness({ wren: "proactive" });
    for (let n = 1; n <= 12; n += 1) {
      h.waker.offer(notice("wren", n));
      h.advance(2 * 60_000);
    }
    expect(h.woken).toHaveLength(12);
    h.waker.offer(notice("wren", 13));
    h.advance(2 * 60_000);
    expect(h.woken).toHaveLength(12);
    expect(h.dropped.map((row) => row.events.map((event) => event.peer?.threadId))).toEqual([["th-13"]]);
    h.advance(60 * 60_000);
    h.waker.offer(notice("wren", 14));
    h.setMode("wren", "off");
    h.advance(60_000);
    expect(h.dropped.at(-1)!.events.map((event) => event.peer)).toEqual([{ threadId: "th-14", title: "Urgent Northwind 14", status: "completed", senderId: "osprey", senderName: "Osprey" }]);
  });
});

describe("a dropped watch event can be offered again (#3140)", () => {
  const event = (botId: string): ProactiveEvent => ({
    botId, source: "watch", key: "watch:w-open:k1", label: "Pulsatrix watch: Open tickets.", detail: "Watch w-open observed:\n[]", hops: 0,
    replay: { kind: "watch", watchId: "w-open" },
    watch: { id: "w-open", summary: "Open tickets.", prompt: "Look.", propose: "skill reporting-x", disposition: "auto" },
  });

  it("the waker forgets the key of a dropped watch event, so the released watch wakes the bot later", () => {
    const h = harness({ wren: "proactive" });
    expect(h.waker.offer(event("wren"))).toBe("gathered");
    h.setMode("wren", "off");
    h.advance(60_000);
    expect(h.dropped.at(-1)!.events.map((row) => row.key)).toEqual(["watch:w-open:k1"]);
    h.setMode("wren", "proactive");
    expect(h.waker.offer(event("wren"))).toBe("gathered");
    h.advance(60_000);
    expect(h.woken).toHaveLength(1);
  });

  it("the pending file keeps a watch event by its ids", () => {
    const h = harness({ wren: "proactive" });
    h.waker.offer(event("wren"));
    expect(h.changes.at(-1)).toEqual({ botId: "wren", keys: ["watch:w-open:k1"] });
  });
  it("#3423: a watch the person chose passes the bot's switch, as a direct trigger, and keeps it through the flush", () => {
    const h = harness({ wren: "off" });
    const chosen: ProactiveEvent = { ...event("wren"), watch: { ...event("wren").watch!, domain: "service", chosen: true } };
    expect(h.waker.offer(event("wren"))).toBe("off");
    expect(h.waker.offer(chosen)).toBe("gathered");
    h.advance(60_000);
    expect(h.woken).toHaveLength(1);
    expect(h.woken[0]!.events.map((row) => row.key)).toEqual(["watch:w-open:k1"]);
  });
});

describe("pending wakes survive a restart; a two-bot DM post always reports (2026-11-02)", () => {
  const notice = (receiverId: string, n: number) => peerNoticeEvent({
    receiverId, noticeId: `node-${n}`, threadId: `th-${n}`, title: `Urgent Northwind ${n}`, status: "completed",
    text: `SECRET_WORDS ${n}`, result: `SECRET_RESULT ${n}`, senderId: "osprey", senderName: "Osprey",
  });
  const dmPost = (botId: string, extra: Partial<ProactiveEvent> = {}): ProactiveEvent => ({
    botId, source: "bot", key: "room-post:m1", fromBotId: "osprey", hops: 1, mentionsBot: true, dm: true,
    label: "Post by Osprey in Osprey and Wren", detail: "Room: K and M\nFrom: Osprey\n\nSECRET_POST",
    replay: { kind: "room", groupId: "g1", threadId: "gt1", messageId: "m1", posterId: "osprey", hops: 1 }, ...extra,
  });

  it("the waker reports what each bot has gathered, and keeps it until the wake settles", () => {
    const h = harness({ wren: "proactive" });
    h.waker.offer(notice("wren", 1));
    h.waker.offer(notice("wren", 2));
    expect(h.changes).toEqual([{ botId: "wren", keys: ["peer-notice:node-1"] }, { botId: "wren", keys: ["peer-notice:node-1", "peer-notice:node-2"] }]);
    h.advance(30_000);
    expect(h.woken).toHaveLength(1);
    expect(h.changes.at(-1)).toEqual({ botId: "wren", keys: ["peer-notice:node-1", "peer-notice:node-2"] });
    h.waker.noteWakeSucceeded("wren");
    expect(h.changes.at(-1)).toEqual({ botId: "wren", keys: [] });
  });

  it("the file keeps ids only (never the words), mode 0600, and hands them back once", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-pending-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const first = new ProactivePendingFile(file);
      first.set("wren", [notice("wren", 1), dmPost("wren"), { botId: "wren", source: "mail", key: "mail-1", label: "Email", detail: "SECRET_MAIL" }]);
      const raw = readFileSync(file, "utf8");
      for (const word of ["SECRET_WORDS", "SECRET_RESULT", "SECRET_POST", "SECRET_MAIL", "Northwind"]) expect(raw).not.toContain(word);
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
      // a row written before status existed is still pending
      const legacy = JSON.parse(raw) as { pending: Record<string, Array<{ status?: string }>> };
      for (const row of legacy.pending.wren!) delete row.status;
      writeFileSync(file, JSON.stringify(legacy));
      // a restart: a fresh instance reads what was kept, mail included as a sealed id
      const second = new ProactivePendingFile(file);
      const taken = second.take();
      expect(taken).toEqual([
        { botId: "wren", key: "peer-notice:node-1", ref: { kind: "peer", noticeId: "node-1" } },
        { botId: "wren", key: "room-post:m1", ref: { kind: "room", groupId: "g1", threadId: "gt1", messageId: "m1", posterId: "osprey", hops: 1 } },
        { botId: "wren", key: "mail-1", ref: { kind: "sealed", id: expect.stringMatching(/^[0-9a-f]{32}$/) } },
      ]);
      const sealedId = (taken[2]!.ref as { id: string }).id;
      const sealedPath = join(dir, "proactive-sealed", `${sealedId}.json`);
      expect(readFileSync(sealedPath, "utf8")).toContain("SECRET_MAIL");
      if (process.platform !== "win32") expect(statSync(sealedPath).mode & 0o777).toBe(0o600);
      // taken pending rows are not offered twice; the sealed file stays for the replay
      expect(new ProactivePendingFile(file).take()).toEqual([]);
      expect(existsSync(sealedPath)).toBe(true);
      // a garbled row is left out, the others kept
      const third = new ProactivePendingFile(file);
      third.set("harrie", [notice("harrie", 3)]);
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      parsed.pending.harrie.push({ key: "x", ref: { kind: "room", groupId: 4 } }, { nope: true }, { key: "bad-seal", ref: { kind: "sealed", id: "not-hex" } });
      writeFileSync(file, JSON.stringify(parsed));
      expect(new ProactivePendingFile(file).take().map((row) => row.key)).toEqual(["peer-notice:node-3"]);
      // emptied: the bot leaves the file
      const fourth = new ProactivePendingFile(file);
      fourth.set("harrie", [notice("harrie", 4)]);
      fourth.set("harrie", []);
      expect(JSON.parse(readFileSync(file, "utf8")).pending).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("#4316: a gathered notice a restart cut before its wake wakes after it, though the ledger kept its key (#4250)", () => {
    // one ledger outlives the restart, as its file on disk does
    const signals = new SignalLedger();
    const before = harness({ wren: "proactive" }, { signals });
    expect(before.waker.offer(notice("wren", 1))).toBe("gathered");
    // the server stops before the gather window ends: no wake ran
    expect(before.woken).toHaveLength(0);
    const after = harness({ wren: "proactive" }, { signals });
    // an ordinary second offer of the key is still a duplicate
    expect(after.waker.offer(notice("wren", 1))).toBe("duplicate");
    after.waker.replayPending([{ botId: "wren", key: "peer-notice:node-1" }], () => {
      expect(after.waker.offer(notice("wren", 1))).toBe("gathered");
      // once per row
      expect(after.waker.offer(notice("wren", 1))).toBe("duplicate");
    });
    // after the replay, the key is a duplicate again
    expect(after.waker.offer(notice("wren", 1))).toBe("duplicate");
    after.advance(30_000);
    expect(after.woken.map((batch) => batch.events.map((event) => event.key))).toEqual([["peer-notice:node-1"]]);
  });

  // A restart during the gather window replays each source once. A wake that
  // has started stays running and is not offered again. Settling removes the
  // row and its sealed file.
  it.each([
    ["mail", { botId: "nova", source: "mail" as const, key: "mail-1", label: "Email", detail: "SECRET_mail please pay", summary: "Invoice", confined: true }],
    ["sms", { botId: "nova", source: "sms" as const, key: "sms-1", label: "Text", detail: "SECRET_sms hello", from: "+15550001111" }],
    ["calendar", { botId: "nova", source: "calendar" as const, key: "cal-1", label: "Calendar", detail: "SECRET_cal stand-up" }],
    ["webhook", { botId: "nova", source: "webhook" as const, key: "hook-1", label: "Webhook", detail: "SECRET_hook posted" }],
    ["run", { botId: "nova", source: "run" as const, key: "run-1", failed: true, label: "Routine failed: Hourly", detail: "SECRET_run the run failed" }],
    ["screen", { botId: "nova", source: "screen" as const, key: "screen-1", label: "Screen", detail: "SECRET_screen a window" }],
    ["suggestion", { botId: "nova", source: "suggestion" as const, key: "sug-1", label: "Suggestion", detail: "SECRET_sug accepted" }],
  ])("%s cut while it gathers is replayed once, then kept running until the wake settles", (_name, event) => {
    const secret = event.detail.split(" ")[0]!;
    const dir = mkdtempSync(join(tmpdir(), "proactive-inbox-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const signals = new SignalLedger();
      const before = harness({ nova: "proactive" }, { signals, pendingFile: file });
      expect(before.waker.offer(event)).toBe("gathered");
      expect(before.woken).toHaveLength(0);
      expect(readFileSync(file, "utf8")).not.toContain(secret);

      const held = new ProactivePendingFile(file);
      const rows = held.take();
      expect(rows.map((row) => row.key)).toEqual([event.key]);
      expect(rows[0]!.ref.kind).toBe("sealed");
      const sealedId = (rows[0]!.ref as { id: string }).id;
      const restored = held.readSealed(sealedId);
      expect(restored).toMatchObject({ botId: "nova", source: event.source, key: event.key, detail: event.detail });
      if (event.source === "run") expect(restored?.failed).toBe(true);

      const after = harness({ nova: "proactive" }, { signals, pendingFile: file });
      expect(after.waker.offer(event)).toBe("duplicate");
      after.waker.replayPending(rows, () => {
        expect(after.waker.offer(restored!)).toBe("gathered");
        expect(after.waker.offer(restored!)).toBe("duplicate");
      });
      after.advance(30_000);
      expect(after.woken).toHaveLength(1);
      expect(after.woken[0]!.events.map((row) => row.detail)).toEqual([event.detail]);

      const mid = new ProactivePendingFile(file);
      expect(mid.take()).toEqual([]);
      const body = JSON.parse(readFileSync(file, "utf8")) as { pending: Record<string, Array<{ key: string; status: string }>> };
      expect(body.pending.nova).toEqual([{ key: event.key, ref: { kind: "sealed", id: sealedId }, status: "running" }]);
      const sealedPath = join(dir, "proactive-sealed", `${sealedId}.json`);
      expect(readFileSync(sealedPath, "utf8")).toContain(secret);
      expect(readFileSync(file, "utf8")).not.toContain(secret);

      after.waker.noteWakeSucceeded("nova");
      expect(JSON.parse(readFileSync(file, "utf8")).pending).toEqual({});
      expect(existsSync(sealedPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("#3581, #4051: a wake on a teammate's message posts no report; one on a two-bot DM or a room post that names the bot posts what it tells the person", () => {
    expect(wakeAlwaysReports([notice("m", 1)])).toBe(false);
    // DM_WAKE_RULES: tell the person only what needs them, else NOTHING_TO_REPORT (a quiet wake posts nothing)
    expect(wakeAlwaysReports([dmPost("m")])).toBe(true);
    expect(wakeAlwaysReports([dmPost("m", { dm: undefined })])).toBe(true);
    expect(wakeAlwaysReports([{ botId: "m", source: "mail", key: "k", label: "Email", detail: "d" }])).toBe(false);
    expect(wakeAlwaysReports([{ botId: "m", source: "watch", key: "k", label: "Watch", detail: "d" }])).toBe(true);
    const h = harness({ wren: "proactive" });
    h.waker.offer(dmPost("wren"));
    h.advance(30_000);
    const prompt = proactiveWakePrompt(h.woken[0]!);
    expect(prompt).toContain(DM_WAKE_RULES);
    expect(prompt).not.toContain("never ends with NOTHING_TO_REPORT");
    expect(proactiveWakePrompt({ mode: "proactive", events: [dmPost("m", { dm: undefined })], more: 0 })).not.toContain(DM_WAKE_RULES);
  });
});

// perspicax#880: a wave of failed routines woke a bot again and again, each
// wake failed the same way and each failure was its own notification.
describe("#4621 review: every end of a wake settles its events", () => {
  const rowsOf = (file: string) => (JSON.parse(readFileSync(file, "utf8")) as { pending: Record<string, Array<{ status: string }>> }).pending;
  const sealedFiles = (dir: string) => (existsSync(join(dir, "proactive-sealed")) ? readdirSync(join(dir, "proactive-sealed")).filter((name) => name.endsWith(".json")) : []);

  it.each([
    { status: "cancelled" },
    { status: "blocked" },
    { status: "missed" },
    { status: "nothing_to_report" },
    { status: "failed", error: ROUTINE_RESTARTED },
  ])("a wake that ends $status clears its running rows and their sealed files", (run) => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-end-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const h = harness({ wren: "proactive" }, { pendingFile: file });
      h.waker.offer(mail("wren", 1));
      h.advance(30_000);
      expect(h.woken).toHaveLength(1);
      expect(rowsOf(file).wren?.map((row) => row.status)).toEqual(["running"]);
      expect(sealedFiles(dir)).toHaveLength(1);
      expect(proactiveWakeEndedOtherwise(run)).toBe(true);
      h.waker.noteWakeEnded("wren");
      expect(rowsOf(file)).toEqual({});
      expect(sealedFiles(dir)).toEqual([]);
      // no backoff
      expect(h.waker.backoffLeft("wren")).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("completed and a counted failure keep their own paths", () => {
    expect(proactiveWakeEndedOtherwise({ status: "completed" })).toBe(false);
    expect(proactiveWakeEndedOtherwise({ status: "failed", error: "engine said no" })).toBe(false);
    expect(proactiveWakeEndedOtherwise({ status: "running" })).toBe(false);
  });

  it("rows a previous process left running leave at the next end of that bot's wake", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-end-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const before = harness({ wren: "proactive" }, { pendingFile: file });
      before.waker.offer(mail("wren", 1));
      before.advance(30_000);
      expect(rowsOf(file).wren?.map((row) => row.status)).toEqual(["running"]);
      // a restart: the new process knows nothing of that wake; it ends cancelled
      const after = harness({ wren: "proactive" }, { pendingFile: file });
      after.waker.noteWakeEnded("wren");
      expect(rowsOf(file)).toEqual({});
      expect(sealedFiles(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a wake that starts no run settles its rows at once", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-end-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const h = harness({ wren: "proactive" }, { pendingFile: file, wake: () => false });
      h.waker.offer(mail("wren", 1));
      h.advance(30_000);
      expect(h.woken).toHaveLength(1);
      expect(rowsOf(file)).toEqual({});
      expect(sealedFiles(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a burst writes each sealed file once, not once per change", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-end-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const disk = new ProactivePendingFile(file);
      const events: ProactiveEvent[] = [];
      const writes = new Map<string, number>();
      for (let n = 1; n <= 5; n += 1) {
        events.push(mail("wren", n));
        disk.set("wren", events);
        for (const name of sealedFiles(dir)) {
          // a rewrite is a new file (written aside, then renamed)
          const at = statSync(join(dir, "proactive-sealed", name)).ino;
          const seen = writes.get(name);
          if (seen === undefined) writes.set(name, at);
          else expect(at, name).toBe(seen);
        }
      }
      expect(writes.size).toBe(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("failed wakes back off and are told once (2026-11-05)", () => {
  const failed = (n: number): ProactiveEvent => ({
    botId: "nova", source: "run", key: `run-${n}`, failed: true,
    label: "Routine failed: Hourly tickets", detail: `Run ${n} failed`,
  });

  it("only the first failure of a streak is told; a success ends the streak", () => {
    const h = harness({ nova: "proactive" });
    expect(h.waker.noteWakeFailed("nova")).toBe(true);
    for (let n = 0; n < 14; n += 1) {
      h.advance(20_000);
      expect(h.waker.noteWakeFailed("nova")).toBe(false);
    }
    h.waker.noteWakeSucceeded("nova");
    expect(h.waker.backoffLeft("nova")).toBe(0);
    expect(h.waker.noteWakeFailed("nova")).toBe(true);
  });

  it("a failure long after the last one starts a new streak", () => {
    const h = harness({ nova: "proactive" });
    expect(h.waker.noteWakeFailed("nova")).toBe(true);
    h.advance(PROACTIVE_FAILURE_BACKOFF_MAX_MS + 1);
    expect(h.waker.noteWakeFailed("nova")).toBe(true);
  });

  it("the next wake waits, doubling per failure up to the cap, and the events meanwhile make one wake", () => {
    const h = harness({ nova: "proactive" });
    h.waker.noteWakeFailed("nova");
    expect(h.waker.backoffLeft("nova")).toBe(PROACTIVE_FAILURE_BACKOFF_MS);
    h.waker.noteWakeFailed("nova");
    expect(h.waker.backoffLeft("nova")).toBe(PROACTIVE_FAILURE_BACKOFF_MS * 2);
    for (let n = 0; n < 10; n += 1) h.waker.noteWakeFailed("nova");
    expect(h.waker.backoffLeft("nova")).toBe(PROACTIVE_FAILURE_BACKOFF_MAX_MS);
    h.waker.noteWakeSucceeded("nova");

    h.waker.noteWakeFailed("nova");
    for (let n = 1; n <= 15; n += 1) {
      h.waker.offer(failed(n));
      h.advance(18_000);
    }
    // four and a half minutes of failed runs: no wake yet
    expect(h.modelCalls()).toBe(0);
    h.advance(30_000);
    expect(h.modelCalls()).toBe(1);
    expect(h.woken[0]!.events).toHaveLength(15);
  });

  it("a wake that fails after the next group gathered pushes that group's wake past the backoff", () => {
    const h = harness({ nova: "proactive" });
    h.waker.offer(failed(1));
    h.advance(10_000);
    h.waker.noteWakeFailed("nova");
    h.advance(20_000);
    expect(h.modelCalls()).toBe(0);
    expect(h.waker.pendingFor("nova")).toBe(1);
    h.advance(PROACTIVE_FAILURE_BACKOFF_MS);
    expect(h.modelCalls()).toBe(1);
  });
});

// #4528 lot 2: the inbox keeps every event through a restart. What a
// previous process left is not erased by what arrives while the server
// starts again, and a wake settles only its own events.
describe("#4528: the event inbox through a restart", () => {
  const rowsOf = (file: string) => (JSON.parse(readFileSync(file, "utf8")) as { pending: Record<string, Array<{ key: string; status: string; run?: string }>> }).pending;

  it("an event that arrives while the server starts again does not erase what the previous process gathered", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-restart-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const signals = new SignalLedger();
      const before = harness({ nova: "proactive" }, { signals, pendingFile: file });
      expect(before.waker.offer(mail("nova", 1))).toBe("gathered");
      // the server stops inside the gather window
      const after = harness({ nova: "proactive" }, { signals, pendingFile: file });
      // a new mail arrives before the replay of the kept rows
      expect(after.waker.offer(mail("nova", 2))).toBe("gathered");
      expect(rowsOf(file).nova?.map((row) => row.key).sort()).toEqual(["mail-1", "mail-2"]);
      const rows = after.disk!.take();
      expect(rows.map((row) => row.key)).toEqual(["mail-1"]);
      const restored = after.disk!.readSealed((rows[0]!.ref as { id: string }).id);
      expect(restored?.detail).toBe(mail("nova", 1).detail);
      after.waker.replayPending(rows, () => {
        expect(after.waker.offer(restored!)).toBe("gathered");
      });
      after.advance(30_000);
      expect(after.woken.map((batch) => batch.events.map((event) => event.key).sort())).toEqual([["mail-1", "mail-2"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a stop before the replay keeps the previous rows for the next start", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-restart-"));
    try {
      const file = join(dir, "proactive-pending.json");
      const signals = new SignalLedger();
      const first = harness({ nova: "proactive" }, { signals, pendingFile: file });
      first.waker.offer(mail("nova", 1));
      const second = harness({ nova: "proactive" }, { signals, pendingFile: file });
      second.waker.offer(mail("nova", 2));
      // stopped again before its replay ran
      const third = harness({ nova: "proactive" }, { signals, pendingFile: file });
      expect(third.disk!.take().map((row) => row.key).sort()).toEqual(["mail-1", "mail-2"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a wake settles only its own run's events: a second wake of the bot keeps its rows, and they outlive a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "proactive-restart-"));
    try {
      const file = join(dir, "proactive-pending.json");
      let runs = 0;
      const h = harness({ nova: "proactive" }, { pendingFile: file, wake: () => ({ id: `run-${++runs}` }) });
      h.waker.offer(mail("nova", 1));
      h.advance(30_000);
      h.waker.offer(mail("nova", 2));
      h.advance(60 * 60_000);
      expect(h.woken).toHaveLength(2);
      expect(rowsOf(file).nova).toEqual([
        expect.objectContaining({ key: "mail-1", status: "running", run: "run-1" }),
        expect.objectContaining({ key: "mail-2", status: "running", run: "run-2" }),
      ]);
      h.waker.noteWakeSucceeded("nova", "run-1");
      expect(rowsOf(file).nova).toEqual([expect.objectContaining({ key: "mail-2", status: "running", run: "run-2" })]);
      // a restart while run-2 waits its turn: its row stays until run-2 ends
      const after = harness({ nova: "proactive" }, { pendingFile: file });
      expect(after.disk!.take()).toEqual([]);
      after.waker.noteWakeSucceeded("nova", "run-1");
      expect(rowsOf(file).nova?.map((row) => row.key)).toEqual(["mail-2"]);
      after.waker.noteWakeEnded("nova", "run-2");
      expect(rowsOf(file)).toEqual({});
      expect(existsSync(join(dir, "proactive-sealed")) ? readdirSync(join(dir, "proactive-sealed")) : []).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("one person's wake ending does not settle another person's events of the same bot", () => {
    let runs = 0;
    const h = harness({ nova: "proactive" }, { wake: () => ({ id: `run-${++runs}` }) });
    h.waker.offer(mail("nova", 1, { runAs: "alex" }));
    h.waker.offer(mail("nova", 2, { runAs: "sam" }));
    h.advance(60 * 60_000);
    expect(h.woken.map((batch) => batch.runAs).sort()).toEqual(["alex", "sam"]);
    const sams = h.woken.findIndex((batch) => batch.runAs === "sam");
    h.waker.noteWakeSucceeded("nova", `run-${sams === 0 ? 2 : 1}`);
    expect(h.changes.at(-1)).toEqual({ botId: "nova", keys: ["mail-2"] });
  });

  it("a wake that could not start goes back to its inbox and is tried again", () => {
    let fail = true;
    const h = harness({ nova: "proactive" }, { wake: () => { if (fail) throw new Error("Routines are not ready yet"); return { id: "run-1" }; } });
    h.waker.offer(mail("nova", 1));
    h.advance(30_000);
    expect(h.woken).toHaveLength(1);
    expect(h.waker.pendingFor("nova")).toBe(1);
    fail = false;
    h.advance(60 * 60_000);
    expect(h.woken).toHaveLength(2);
    expect(h.waker.pendingFor("nova")).toBe(0);
  });
});
