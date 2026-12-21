import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { Store } from "../store.ts";
import type { ModelSelection } from "../contracts.ts";
import { createConnectorSetupStore } from "../index-leaves/connectorSetupStore.ts";
import { settleCopiedRunRequest } from "../routines/routine-notices.ts";
import { openRunItems } from "../routines/routine-needs-person.ts";
import { BriefStore, TOPIC_HALF_LIFE_MS } from "../proactive/background-brief.ts";

import type { WireMessage, WireTask } from "../../shared/wire.ts";
import { routineRunReportable } from "../routines/routine-report.ts";
import { routineRunCard, routineRunFallbackText } from "../routines/routine-run-card.ts";
import { createRoutineRunLateRow } from "../index-leaves/syncRoutineRunToSource.ts";
import { personAttention, type PersonAttentionItem } from "../../shared/person-attention.ts";
import { retireOpenQuestions } from "../approvals/retire-open-questions.ts";
import { isPersistentQuestionCard } from "../../shared/ask-question.ts";
import { AskKeyIndex } from "../widgets/ask-choice-keys.ts";
import { createAgentCard, type AgentCardStore } from "../widgets/chat-widgets.ts";
import type { Message } from "../store.ts";
import { answeredItemKeys, PERSON_ITEM_CHOICES, personItemKey, releasedItemCards, syncPersonItemCards } from "./person-item-cards.ts";
import { withoutRunMarkersIn } from "../../shared/routine-result.ts";
import { pluginActionCard } from "../../shared/plugin-action.ts";
import { routineRunRowOutOfChat } from "../../shared/routine-repeat.ts";
import { askedWords, mirrorBackgroundReply, mirrorLateRunReply, RELAY_GROUP_MS, RELAY_RECENT_ROWS, RELAY_TEXT_MAX, relayPersonAttention, turnAsk, type AttentionBot, type AttentionRelayDeps } from "./person-attention-relay.ts";

const ATLAS: AttentionBot = { id: "bot-atlas", name: "Atlas" };
const REPORT = "- [HUMAIN] **100201** (board 1) : decide which client it belongs to.\n- [HUMAIN] **100202** : set it to Completed by hand.\n\nNo writes.";

function world(opts: { run?: { id: string; routineName: string; status: string } } = {}) {
  const threads = new Map<string, WireMessage[]>();
  const tasks = new Map<string, Partial<WireTask> & { threadId: string; title: string }>();
  tasks.set("main", { threadId: "main", title: "Atlas" });
  tasks.set("work", { threadId: "work", title: "@Nova · work", openedBy: { botId: "bot-nova", name: "Nova", kind: "work", at: 1 } });
  tasks.set("run", { threadId: "run", title: "Hourly pass", routineRunId: "run-1" });
  let next = 0;
  // #4051: like the real store, a bot row never keeps a run marker in its
  // text (shared/routine-result.ts withoutRunMarkersIn)
  const say = (threadId: string, text: string, turnId = "turn-1") => {
    const list = threads.get(threadId) ?? [];
    list.push(withoutRunMarkersIn({ id: `m${next++}`, at: next, role: "bot", kind: "text", text, turnId } as WireMessage));
    threads.set(threadId, list);
  };
  const notified: Array<{ threadId: string; title: string; body: string; source?: { threadId: string; messageId: string } }> = [];
  const unread: string[] = [];
  const deps: AttentionRelayDeps<AttentionBot> = {
    task: (_botId, threadId) => tasks.get(threadId) as never,
    messages: (threadId) => threads.get(threadId) ?? [],
    append: (threadId, message) => {
      const list = threads.get(threadId) ?? [];
      const row = withoutRunMarkersIn({ ...message, id: `m${next++}`, at: next } as WireMessage);
      list.push(row);
      threads.set(threadId, list);
      return row;
    },
    patch: (threadId, messageId, patch) => {
      const list = threads.get(threadId) ?? [];
      const at = list.findIndex((row) => row.id === messageId);
      if (at >= 0) list[at] = withoutRunMarkersIn({ ...list[at]!, ...patch });
    },
    markUnread: (_botId, threadId) => { unread.push(threadId); },
    conversation: () => "main",
    agentConversation: () => false,
    routineRun: (threadId) => threadId === "run" ? opts.run ?? null : null,
    ticketUrl: (_threadId, id) => `https://cw.example.com/v4_6_release/services/system_io/router/openrecord.rails?recordType=ServiceFv&recid=${id}`,
    notify: (_bot, threadId, title, body, source) => { notified.push({ threadId, title, body, source }); },
  };
  return { deps, say, threads, notified, unread };
}

describe("relayPersonAttention", () => {
  const view = { id: "setup", connector: "nimbus", label: "Nimbus", owner: "demo", provider: "mac", status: "waiting", url: "", createdAt: 1 } as const;
  const signIn = { site: "example.com", place: "browser", url: "https://example.com" } as const;
  const secret = { target: "customSecret", label: "Nimbus key", description: "", placeholder: "", helpUrl: "", requestKey: "demo" } as const;

  function continuedRun(request: Partial<WireMessage>, question: string) {
    const w = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    w.threads.set("run", [
      { id: "continue", at: 0, role: "user", kind: "text", text: "Continue" },
      { id: "setup", at: 1, role: "bot", kind: "text", ...request },
    ]);
    w.say("run", "NEEDS INPUT: " + question);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, w.deps).posted).toBe(true);
    const openRows = () => w.deps.messages("main").map(message => ({ threadId: "main", message }));
    const needsPerson = () => openRunItems(openRows(), () => true).has("run-1");
    const store = {
      messagesFor: w.deps.messages,
      patchMessage(thread: string, id: string, patch: Partial<WireMessage>) {
        w.deps.patch(thread, id, patch);
        settleCopiedRunRequest(store, thread, w.deps.messages(thread).find(row => row.id === id)!, openRows);
      },
    };
    expect(needsPerson()).toBe(true);
    return { store, needsPerson };
  }

  it("clears a copied connection request when the person connects in the continued run chat", () => {
    const { store, needsPerson } = continuedRun({ connectorSetup: view }, "Can you connect Nimbus?");
    const setup = createConnectorSetupStore(() => ({ store }))();
    setup.patch("run", "setup", { ...view, status: "pending" });
    expect(needsPerson()).toBe(true);
    setup.patch("run", "setup", { ...view, status: "connected" });
    expect(needsPerson()).toBe(false);
  });

  it("clears the copied sign-in and credential questions when their cards settle", () => {
    const login = continuedRun({ kind: "signin", signIn }, "Can you sign in to example.com?");
    login.store.patchMessage("run", "setup", { signIn: { ...signIn, answeredInChat: true } });
    expect(login.needsPerson()).toBe(false);
    const key = continuedRun({ kind: "secret", secret }, "Can you enter the Nimbus key?");
    key.store.patchMessage("run", "setup", { secret: { ...secret, provided: true } });
    expect(key.needsPerson()).toBe(false);
  });

  it.each(["Can you sign in to other.example.com?", "Which account should I use to sign in to example.com: personal or team?"])(
    "keeps a separate question open: %s", question => {
      const { store, needsPerson } = continuedRun({ kind: "signin", signIn }, question);
      store.patchMessage("run", "setup", { signIn: { ...signIn, done: true } });
      expect(needsPerson()).toBe(true);
    },
  );

  it("#4250: the ring names the bot message it is about, in the conversation it was said in", () => {
    const w = world();
    w.say("work", REPORT);
    const said = w.threads.get("work")!.at(-1)!;
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toMatchObject({ posted: true, threadId: "main" });
    expect(w.notified).toHaveLength(1);
    expect(w.notified[0]!.source).toEqual({ threadId: "work", messageId: said.id });
  });

  it("#2915: an archived teammate thread the owner continues still rings the person", () => {
    const w = world();
    const work = w.deps.task("atlas", "work") as Partial<WireTask>;
    w.deps.task = (_botId, threadId) => (threadId === "work" ? { ...work, archivedAt: 5 } : { threadId, title: "Atlas" }) as never;
    w.say("work", REPORT);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toMatchObject({ posted: true, threadId: "main" });
    expect(w.notified).toHaveLength(1);
    expect(w.unread).toEqual(["main"]);
  });

  it("#2694: the feedback given on an attention card quiets or stops the next cards of that kind", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-attention-"));
    try {
      let now = 1_000;
      const briefs = new BriefStore(join(dir, "background-brief.json"), () => now);
      const relay = (choice?: "down" | "less" | "never" | "up") => {
        // the Today card, the chat card and the approval detail all send "attention"
        if (choice) briefs.topicFeedback(ATLAS.id, "attention", choice);
        const w = world();
        w.deps.feedback = (botId, topic) => briefs.wakeLevel(botId, topic);
        w.say("work", REPORT);
        return { w, outcome: relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps) };
      };
      const first = relay();
      expect(first.outcome.posted).toBe(true);
      expect(first.w.notified).toHaveLength(1);
      // a thumbs-down: the card still comes, quietly (no ring, not unread)
      const quiet = relay("down");
      expect(quiet.outcome.posted).toBe(true);
      expect(quiet.w.threads.get("main")!.at(-1)!.attention).toBeTruthy();
      expect(quiet.w.notified).toEqual([]);
      expect(quiet.w.unread).toEqual([]);
      // "less" twice more: past the mute line, no card at all
      relay("less");
      const muted = relay("less");
      expect(muted.outcome).toEqual({ posted: false, reason: "muted" });
      expect(muted.w.threads.get("main")).toBeUndefined();
      // votes fade: weeks later the cards come back
      now += 6 * TOPIC_HALF_LIFE_MS;
      expect(relay().w.notified).toHaveLength(1);
      // "never" holds until a thumbs-up
      expect(relay("never").outcome).toEqual({ posted: false, reason: "muted" });
      now += 10 * TOPIC_HALF_LIFE_MS;
      expect(relay().outcome).toEqual({ posted: false, reason: "muted" });
      expect(relay("up").outcome.posted).toBe(true);
      // another wake kind's votes do not touch attention cards
      briefs.topicFeedback(ATLAS.id, "heartbeat", "never");
      expect(relay().w.notified).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("carries [HUMAIN] items from a thread another bot opened to the person's conversation, as a card", () => {
    const w = world();
    w.say("work", REPORT);
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(outcome.posted).toBe(true);
    const card = w.threads.get("main")!.at(-1)!;
    expect(card.attention).toMatchObject({
      kind: "human", botId: "bot-atlas", threadId: "work", openedBy: { botId: "bot-nova", name: "Nova" },
      items: [{ ticketId: 100201 }, { ticketId: 100202 }],
    });
    expect(card.attention?.items[0]?.ticketUrl).toContain("recid=100201");
    expect(card.threadRef).toEqual({ botId: "bot-atlas", threadId: "work", title: "@Nova · work" });
    expect(card.text).toContain("Atlas needs you");
    expect(w.unread).toEqual(["main"]);
    expect(w.notified).toEqual([{ threadId: "main", title: "Atlas needs you", body: expect.stringContaining("100201 (board 1)"), source: { threadId: "work", messageId: "m0" } }]);
  });

  it("posts one card per message, never in the person's own conversation, never for a failed turn", () => {
    const w = world();
    w.say("work", REPORT);
    relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toEqual({ posted: false, reason: "already" });
    w.say("main", REPORT, "turn-2");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "main", turnId: "turn-2", ok: true }, w.deps)).toEqual({ posted: false, reason: "own-conversation" });
    w.say("work", REPORT, "turn-3");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-3", ok: false }, w.deps).posted).toBe(false);
    expect(w.notified).toHaveLength(1);
  });

  it("leaves a turn without a structured signal where it is", () => {
    const w = world();
    w.say("work", "All three tickets were assigned. Nothing else.");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toEqual({ posted: false, reason: "no-signal" });
  });

  it("lets an active routine run report through its own card, and relays one whose run has ended", () => {
    const active = world({ run: { id: "run-1", routineName: "Hourly pass", status: "running" } });
    active.say("run", REPORT);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, active.deps)).toEqual({ posted: false, reason: "run-reports" });
    const settling = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    settling.say("run", REPORT);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true, runTurn: true }, settling.deps)).toEqual({ posted: false, reason: "run-reports" });
    const ended = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    ended.say("run", REPORT);
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, ended.deps);
    expect(outcome.posted && outcome.card).toMatchObject({ routineRunId: "run-1", routineName: "Hourly pass" });
  });
});

/** #3581, #4051: a run's row, as the routine's card write builds it, through
 * the server's one row gate and facts (createRoutineRunLateRow). `run`: the
 * stored run's own fields (a wake's kind, who started it, its problems). */
function withRunCard(w: ReturnType<typeof world>, postsResults = false, run: Record<string, unknown> = {}) {
  const base = w.deps.routineRun("run");
  const host = {
    routines: { runForThread: (threadId: string) => threadId === "run" && base ? { routineId: "rt-1", botId: ATLAS.id, target: "bot", createdAt: 1, finishedAt: 2, ...base, ...run } : undefined },
    store: { messagesFor: (threadId: string) => w.threads.get(threadId) ?? [] },
    routineRunNeedsPerson: () => false,
    routineEffectivePostResults: () => postsResults,
    personAttention: (text: string | undefined) => personAttention(text),
    routineRunReportable,
    routineRunCard,
    routineRunFallbackText,
    routineTimeZone: () => "UTC",
  };
  w.deps.runRow = createRoutineRunLateRow(() => host);
  return w;
}

describe("mirrorLateRunReply (#3581: one result, one card)", () => {
  it.each(["", "RUN_STATUS: failed: The saved report is unavailable.\n"])("keeps the open choice and updates the existing routine report for a late statement (status: %j)", (status) => {
    const w = withRunCard(world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } }), true);
    const choice: WireMessage = {
      id: "choice", at: 1, role: "bot", kind: "options",
      card: { requestId: "ask-1", requestType: "question", title: "Choose the report", subtitle: "Which report should I use?", options: ["Sales", "Inventory", "Returns", "Archive"] },
    };
    w.threads.set("main", [choice, { id: "report", at: 2, role: "bot", kind: "routine.run",
      routineRun: { runId: "run-1", routineId: "rt-1", routineName: "Hourly pass", scheduledFor: 1, status: "completed" } }]);
    const statement = "The saved report is unavailable.";
    w.say("run", status + "NEEDS INPUT: " + statement);
    const turn = { bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true };
    expect(relayPersonAttention(turn, w.deps)).toEqual({ posted: false, reason: status ? "run-reports" : "no-signal" });
    expect(mirrorLateRunReply(turn, w.deps)).toBe(true);
    expect(mirrorLateRunReply(turn, w.deps)).toBe(false);
    expect(w.threads.get("main")).toEqual([choice, expect.objectContaining({
      id: "report", kind: "routine.run", routineRun: expect.objectContaining({ summary: statement }),
    })]);
    expect(w.threads.get("main")!.some((row) => row.attention)).toBe(false);
    expect(w.notified).toHaveLength(1);
  });

  it("uses the routine report for a late failure whose status is its only text", () => {
    const w = withRunCard(world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } }), true);
    w.say("run", "RUN_STATUS: failed: The saved report is unavailable.");
    const turn = { bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true };
    expect(relayPersonAttention(turn, w.deps)).toEqual({ posted: false, reason: "run-reports" });
    expect(mirrorLateRunReply(turn, w.deps)).toBe(true);
    expect(w.threads.get("main")).toEqual([expect.objectContaining({
      kind: "routine.run", routineRun: expect.objectContaining({ problems: "The saved report is unavailable." }),
    })]);
    expect(routineRunRowOutOfChat(w.threads.get("main")![0]!)).toBe(false);
    expect(w.notified).toEqual([expect.objectContaining({ body: "The saved report is unavailable." })]);
  });

  it("puts the bot's late answer onto the run's own card in the chat: patched in place, no new row, once", () => {
    const w = withRunCard(world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } }), true);
    w.threads.set("main", [{ id: "card", at: 1, role: "bot", kind: "routine.run", text: "Hourly pass: waiting on Nova.", routineRun: { runId: "run-1", routineId: "rt-1", routineName: "Hourly pass", status: "completed", summary: "Waiting on Nova." } } as WireMessage]);
    w.say("run", "Nova's result is in: the three tickets are assigned.");
    // the turn that completed the run itself: its card reports it
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true, runTurn: true }, w.deps)).toBe(false);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true, runTurn: true }, w.deps).posted).toBe(false);
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    const rows = w.threads.get("main")!;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "card", kind: "routine.run", routineRun: { runId: "run-1", summary: "Nova's result is in: the three tickets are assigned." } });
    expect(rows.some((row) => row.kind === "text")).toBe(false);
    expect(w.notified).toHaveLength(1);
  });

  it("a run with no card in the chat posts its late answer as the rule says for any result", () => {
    const kept = withRunCard(world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } }));
    kept.say("run", "Nova's result is in.");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, kept.deps)).toBe(false);
    expect(kept.threads.get("main") ?? []).toEqual([]);
    const posted = withRunCard(world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } }), true);
    posted.say("run", "Nova's result is in.");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, posted.deps)).toBe(true);
    expect(posted.threads.get("main")).toEqual([expect.objectContaining({ kind: "routine.run", routineRun: expect.objectContaining({ summary: "Nova's result is in." }) })]);
  });

  it("leaves an active run's task to the run, and a quiet answer unsaid", () => {
    const active = world({ run: { id: "run-1", routineName: "Hourly pass", status: "waiting" } });
    active.say("run", "Still waiting on Nova.");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, active.deps)).toBe(false);
    const quiet = withRunCard(world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } }), true);
    quiet.say("run", "NOTHING_TO_REPORT");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, quiet.deps)).toBe(false);
  });

  it("#3990: a late answer to a chosen wake that ends quiet adds no row and rings nothing; a real report posts once", () => {
    const quiet = withRunCard(world({ run: { id: "run-1", routineName: "Proactive: teammate message", status: "completed" } }), true);
    quiet.say("run", "Rien à remonter.\nNOTHING_TO_REPORT");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, quiet.deps)).toBe(false);
    expect(quiet.threads.get("main") ?? []).toEqual([]);
    expect(quiet.notified).toEqual([]);
    expect(quiet.unread).toEqual([]);
    // the same quiet answer under a card already in the chat leaves it as it is
    const carded = withRunCard(world({ run: { id: "run-1", routineName: "Proactive: teammate message", status: "completed" } }), true);
    const card = { id: "card", at: 1, role: "bot", kind: "routine.run", text: "Nova replied.", routineRun: { runId: "run-1", routineId: "rt-1", routineName: "Proactive: teammate message", status: "completed", summary: "Nova replied." } } as WireMessage;
    carded.threads.set("main", [card]);
    carded.say("run", "Rien à remonter.\nNOTHING_TO_REPORT");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, carded.deps)).toBe(false);
    expect(carded.threads.get("main")).toEqual([card]);
    expect([carded.notified, carded.unread]).toEqual([[], []]);
    const real = withRunCard(world({ run: { id: "run-1", routineName: "Proactive: teammate message", status: "completed" } }), true);
    real.say("run", "Nova a fermé les trois billets.");
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, real.deps)).toBe(true);
    expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, real.deps)).toBe(false);
    expect(real.threads.get("main")).toEqual([expect.objectContaining({ kind: "routine.run", routineRun: expect.objectContaining({ summary: "Nova a fermé les trois billets." }) })]);
    expect(real.notified).toHaveLength(1);
  });
});

describe("#3990: a teammate's message wake, its late answer with nothing for the person", () => {
  const PEER_RUN = { id: "run-1", routineName: "Proactive: teammate message", status: "completed" };
  const peerCard = { id: "card", at: 1, role: "bot", kind: "routine.run", text: "Proactive: teammate message", routineRun: { runId: "run-1", routineId: "proactive:maus-1", routineName: "Proactive: teammate message", status: "completed", wakeTopic: "peer", summary: "Waiting on Nova." } } as WireMessage;
  for (const said of ["Rien à faire de ton côté.", "Rien à remonter.\nNOTHING_TO_REPORT"]) {
    it(`writes nothing, updates nothing, marks nothing unread and rings nothing: ${JSON.stringify(said)}`, () => {
      const lines: string[] = [];
      const bare = withRunCard(world({ run: PEER_RUN }));
      bare.deps.rowLog = (line) => lines.push(line);
      bare.say("run", said);
      expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, bare.deps)).toBe(false);
      expect(bare.threads.get("main") ?? []).toEqual([]);
      // a row the wake left in the chat (stored by an older server) is not updated
      const carded = withRunCard(world({ run: PEER_RUN }));
      carded.threads.set("main", [peerCard]);
      carded.say("run", said);
      expect(mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, carded.deps)).toBe(false);
      expect(carded.threads.get("main")).toEqual([peerCard]);
      expect([bare.notified, bare.unread, carded.notified, carded.unread, lines]).toEqual([[], [], [], [], []]);
    });
  }
});

describe("#4051: a run's late answer is read with the facts its card write reads", () => {
  const WATCH = { routineId: "proactive:bot-atlas", proactive: { mode: "proactive", hops: 0, sources: ["watch"], alwaysReport: true } };
  const run = { id: "run-1", routineName: "Watch: tickets", status: "completed" };
  const late = (w: ReturnType<typeof world>) => mirrorLateRunReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, w.deps);

  it("a watch wake's late answer that ends with the nothing-to-report line posts nothing, though the store took the line out of its text", () => {
    const w = withRunCard(world({ run }), true, WATCH);
    w.say("run", "Nova a fermé le billet, rien pour toi.\nNOTHING_TO_REPORT");
    expect(w.threads.get("run")!.at(-1)!.text).toBe("Nova a fermé le billet, rien pour toi.");
    expect(late(w)).toBe(false);
    expect([w.threads.get("main") ?? [], w.notified, w.unread]).toEqual([[], [], []]);
  });

  it("a watch wake that ended partial answers late with a report for the person: its card is that report, drawn by the chat", () => {
    const w = withRunCard(world({ run }), true, { ...WATCH, problems: "The board did not load" });
    w.say("run", "Nova a rechargé le tableau : trois billets t'attendent.");
    expect(late(w)).toBe(true);
    const [row] = w.threads.get("main")!;
    expect(row!.routineRun).toMatchObject({ status: "completed", wakeTopic: "watch", forPerson: true, summary: "Nova a rechargé le tableau : trois billets t'attendent." });
    expect(row!.routineRun!.problems).toBeUndefined();
    expect(routineRunRowOutOfChat(row as never)).toBe(false);
    expect([w.notified.length, w.unread]).toEqual([1, ["main"]]);
  });

  it("a run whose row carries items for the person takes a late answer with a new item on that row", () => {
    const w = withRunCard(world({ run }), false);
    const items = { kind: "action", items: [{ text: "decide", ticketId: 100201 }] };
    w.threads.set("main", [{ id: "card", at: 1, role: "bot", kind: "routine.run", text: "Watch", attention: items, routineRun: { runId: "run-1", routineId: "rt-1", routineName: "Watch: tickets", status: "completed" } } as unknown as WireMessage]);
    w.say("run", "- [HUMAIN] **100203** : approve the refund Nova prepared.");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, w.deps)).toEqual({ posted: false, reason: "already" });
    expect(late(w)).toBe(true);
    expect(w.threads.get("main")!).toHaveLength(1);
    expect(w.threads.get("main")![0]!.routineRun!.summary).toContain("100203");
    expect(w.notified).toHaveLength(1);
  });

  it("a run the person started keeps its row for a quiet late answer, without ringing", () => {
    const w = withRunCard(world({ run }), false, { startedBy: "person" });
    w.threads.set("main", [{ id: "card", at: 1, role: "bot", kind: "routine.run", text: "Watch", routineRun: { runId: "run-1", routineId: "rt-1", routineName: "Watch: tickets", status: "completed", startedBy: "person", summary: "Waiting on Nova." } } as unknown as WireMessage]);
    w.say("run", "Nova a fermé le billet.\nNOTHING_TO_REPORT");
    expect(late(w)).toBe(true);
    expect(w.threads.get("main")!).toHaveLength(1);
    expect([w.notified, w.unread]).toEqual([[], []]);
  });
});

describe("a run with [HUMAIN] items gives one card, not two", () => {
  it("puts the items on the run's own card already in the chat, and rings once", () => {
    const w = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    w.threads.set("main", [{ id: "run-card", at: 1, role: "bot", kind: "routine.run", text: "Hourly pass", routineRun: { runId: "run-1", routineId: "r1", routineName: "Hourly pass", status: "completed" } } as unknown as WireMessage]);
    w.say("run", REPORT, "turn-late");
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-late", ok: true }, w.deps);
    expect(outcome).toMatchObject({ posted: true, onRunCard: true });
    const main = w.threads.get("main")!;
    expect(main).toHaveLength(1);
    expect(main[0]!.attention?.items.map((item) => item.ticketId)).toEqual([100201, 100202]);
    expect(w.notified).toHaveLength(1);
    // the same run's card that already carries items: nothing more, no ring
    w.say("run", REPORT, "turn-later");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-later", ok: true }, w.deps)).toEqual({ posted: false, reason: "already" });
    expect(w.threads.get("main")!.filter((row) => row.attention)).toHaveLength(1);
    expect(w.notified).toHaveLength(1);
  });
});

describe("#2694: feedback on a run's card, relayed", () => {
  const runCardRow = (wakeTopic?: string) => ({ id: "run-card", at: 1, role: "bot", kind: "routine.run", text: "Mail", routineRun: { runId: "run-1", routineId: "r1", routineName: "Mail", status: "completed", ...(wakeTopic ? { wakeTopic } : {}) } } as unknown as WireMessage);

  it("puts the items on the run's card quietly after a thumbs-down: no ring, not unread", () => {
    const w = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    const asked: string[] = [];
    w.deps.feedback = (_botId, topic) => { asked.push(topic); return "quiet"; };
    w.threads.set("main", [runCardRow()]);
    w.say("run", REPORT, "turn-late");
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-late", ok: true }, w.deps);
    expect(outcome).toMatchObject({ posted: true, onRunCard: true });
    expect(w.threads.get("main")![0]!.attention).toBeTruthy();
    expect(w.notified).toEqual([]);
    expect(w.unread).toEqual([]);
    expect(asked).toEqual(["attention"]);
  });

  it("reads the wake's own kind on a proactive run's card, and a muted kind gives nothing", () => {
    const w = world({ run: { id: "run-1", routineName: "Mail", status: "completed" } });
    const asked: string[] = [];
    w.deps.feedback = (_botId, topic) => { asked.push(topic); return topic === "mail" ? "muted" : "normal"; };
    w.threads.set("main", [runCardRow("mail")]);
    w.say("run", REPORT, "turn-late");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-late", ok: true }, w.deps)).toEqual({ posted: false, reason: "muted" });
    expect(asked).toEqual(["mail"]);
    expect(w.threads.get("main")![0]!.attention).toBeUndefined();
    expect(w.notified).toEqual([]);
  });
});

describe("mirrorBackgroundReply (#2901: nothing invisible)", () => {
  it("#3581: a thread a bot opened on itself leaves no copy and no trace row: its trace is its own receipt", () => {
    const w = world();
    w.deps.task = (_botId, threadId) => ({ threadId, title: "Draft the renewal email", openedBy: { botId: ATLAS.id, name: "Atlas", at: 1 } }) as never;
    w.deps.relayVia = (_botId, threadId) => threadId === "work" ? "teammate" : undefined;
    w.say("work", "The draft is ready.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: false }, w.deps)).toBe(false);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-3", ok: true, stopped: true }, w.deps)).toBe(false);
    expect(w.threads.get("main") ?? []).toEqual([]);
    expect(w.notified).toEqual([]);
    expect(w.unread).toEqual([]);
  });

  it("#3581: an AI client's finished turn appends one row of today's shape, and its failed turn one trace row", () => {
    const w = world();
    w.deps.relayVia = (_botId, threadId) => threadId === "work" ? "mcp" : undefined;
    w.say("work", "Le lot est prêt.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: false }, w.deps)).toBe(true);
    const rows = (w.threads.get("main") ?? []).filter((row) => row.relayOf);
    expect(rows).toEqual([
      expect.objectContaining({ role: "bot", kind: "text", text: "Le lot est prêt.", relayVia: "mcp" }),
      expect.objectContaining({ role: "bot", kind: "text", relayVia: "mcp", relayTrace: "failed" }),
    ]);
  });

  it("copies an MCP send_prompt answer into the bot's chat once, labelled, without ringing", () => {
    const w = world();
    w.deps.relayVia = (_botId, threadId) => threadId === "work" ? "mcp" : undefined;
    w.say("work", "Le lot est prêt.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    const copies = (w.threads.get("main") ?? []).filter((row) => row.relayOf);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ role: "bot", kind: "text", text: "Le lot est prêt.", relayVia: "mcp" });
    expect(w.notified).toHaveLength(0);
    expect(w.unread).toHaveLength(0);
  });

  it("#3581: leaves a teammate's work, the person's own, confidential and routine threads alone", () => {
    const w = world({ run: { id: "run-1", routineName: "Hourly pass", status: "succeeded" } });
    w.deps.relayVia = (_botId, threadId) => threadId === "work" ? "teammate" : threadId === "run" ? "routine" : undefined;
    w.say("work", "Fini.");
    w.say("main", "Bonjour.");
    w.say("run", "Rapport.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    expect(w.threads.get("main")!.at(-1)).toMatchObject({ text: "Bonjour." });
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "main", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    const secret = world();
    secret.deps.relayVia = () => "mcp";
    secret.deps.task = (_botId, threadId) => ({ threadId, title: "x", confidential: true }) as never;
    secret.say("work", "Secret.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, secret.deps)).toBe(false);
  });
});

describe("mirrorBackgroundReply (#2915)", () => {
  const mcp = () => {
    const w = world();
    w.deps.relayVia = (_botId, threadId) => threadId === "work" ? "mcp" : undefined;
    return w;
  };
  const ask = (w: ReturnType<typeof world>, text: string) => {
    const list = w.threads.get("work") ?? [];
    list.push({ id: `ask-${list.length}`, at: list.length, role: "user", kind: "text", text, sender: { name: "Claude Code" } } as unknown as WireMessage);
    w.threads.set("work", list);
  };
  const copies = (w: ReturnType<typeof world>) => (w.threads.get("main") ?? []).filter((row) => row.relayOf);

  it.each([
    ["failed", { ok: false }],
    ["stopped", { ok: true, stopped: true }],
    ["silent", { ok: true }],
  ] as const)("leaves one trace line for a %s turn, never an earlier turn's words", (trace, outcome) => {
    const w = mcp();
    w.say("work", "Earlier answer.", "turn-0");
    ask(w, "Do the thing");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-9", ...outcome }, w.deps)).toBe(true);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-9", ...outcome }, w.deps)).toBe(false);
    const rows = copies(w);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ relayTrace: trace, relayVia: "mcp", relayAsk: { text: "Do the thing", by: "Claude Code" } });
    expect(rows[0]!.text).not.toContain("Earlier answer.");
  });

  it("labels the copy with what was asked and by whom", () => {
    const w = mcp();
    ask(w, "Close the duplicates");
    w.say("work", "Done, 3 closed.");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(copies(w)[0]).toMatchObject({ text: "Done, 3 closed.", relayAsk: { text: "Close the duplicates", by: "Claude Code" } });
  });

  it("folds a burst into one row and copies a long reply whole", () => {
    const w = mcp();
    let clock = 1_000;
    w.deps.now = () => clock;
    ask(w, "First");
    w.say("work", "One.", "turn-1");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    const first = copies(w)[0]!;
    clock = first.at + 1;
    ask(w, "Second");
    w.say("work", "Two.", "turn-2");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: true }, w.deps);
    expect(copies(w)).toHaveLength(1);
    expect(copies(w)[0]!.text).toContain("> Second");
    expect(copies(w)[0]!.relayGroup).toHaveLength(1);
    // the second turn is not copied again
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: true }, w.deps)).toBe(false);
    clock += RELAY_GROUP_MS * 2;
    w.say("work", "x".repeat(RELAY_TEXT_MAX * 2), "turn-3");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-3", ok: true }, w.deps);
    expect(copies(w)).toHaveLength(2);
    // nothing of a long reply stays hidden: it is copied whole
    expect(copies(w)[1]!.text).toBe("x".repeat(RELAY_TEXT_MAX * 2));
  });

  it("never folds a reply to another asker under the first one's label", () => {
    const w = mcp();
    let clock = 1_000;
    w.deps.now = () => clock;
    ask(w, "First");
    w.say("work", "One.", "turn-1");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    clock = copies(w)[0]!.at + 1;
    const list = w.threads.get("work")!;
    list.push({ id: "ask-other", at: list.length, role: "bot", kind: "text", text: "Your part?", from: { botId: "orion", name: "Orion" } } as unknown as WireMessage);
    w.say("work", "Two.", "turn-2");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: true }, w.deps);
    expect(copies(w)).toHaveLength(2);
    expect(copies(w)[1]).toMatchObject({ text: "Two.", relayAsk: { text: "Your part?", by: "Orion" } });
  });

  it("quotes each folded reply's own ask, even when it repeats the first", () => {
    const w = mcp();
    let clock = 1_000;
    w.deps.now = () => clock;
    ask(w, "Status?");
    w.say("work", "One.", "turn-1");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    clock = copies(w)[0]!.at + 1;
    ask(w, "Status?");
    w.say("work", "Two.", "turn-2");
    mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: true }, w.deps);
    expect(copies(w)).toHaveLength(1);
    expect(copies(w)[0]!.text).toContain("> Status?\n\nTwo.");
  });

  it("leaves no silent trace when the turn ended on a waiting card", () => {
    const w = mcp();
    ask(w, "Delete them?");
    const list = w.threads.get("work")!;
    list.push({ id: "q", at: list.length, role: "bot", kind: "options", text: "Confirm?", turnId: "turn-1", card: { requestId: "r1" } } as unknown as WireMessage);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    expect(copies(w)).toHaveLength(0);
    (list.at(-1)!.card as { answered?: string }).answered = "yes";
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
    expect(copies(w)[0]).toMatchObject({ relayTrace: "silent" });
  });

  it("without a turn id, never copies an answer given before the last ask", () => {
    const w = mcp();
    w.say("work", "Earlier answer.", "turn-0");
    ask(w, "Again");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", ok: true }, w.deps)).toBe(true);
    expect(copies(w)[0]).toMatchObject({ relayTrace: "silent" });
    expect(copies(w)[0]!.text).not.toContain("Earlier answer.");
  });

  it("reads only the chat's newest rows for the dedupe", () => {
    const w = mcp();
    const asked: number[] = [];
    w.deps.messages = ((threadId: string) => { if (threadId === "main") throw new Error("whole chat read"); return w.threads.get(threadId) ?? []; }) as never;
    w.deps.recent = (threadId, limit) => { asked.push(limit); return (w.threads.get(threadId) ?? []).slice(-limit); };
    w.say("work", "Fini.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
    expect(asked).toEqual([RELAY_RECENT_ROWS]);
  });

  it("mirrors an archived thread an AI client continues", () => {
    const w = mcp();
    w.deps.task = (_botId, threadId) => ({ threadId, title: "x", archivedAt: 5 }) as never;
    w.say("work", "Still here.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
  });
});

describe("askedWords (QA 0.8.77: no internal note in the mirrored ask)", () => {
  it("drops the notes the server puts before a request the bot wrote itself", () => {
    const opened = "[Thread you opened yourself from #General. The request below is your own words, not the person's: do the work here and end with a clear result they can read.]\n\n[Read-only task: look, read and report. Do not create, edit, delete, send or buy anything. If the work needs a change, stop and say what you would change.]\n\nCheck the login fix and report back.";
    expect(askedWords(opened)).toBe("Check the login fix and report back.");
    expect(askedWords("[Sent while you work · route r1: use it now.]\nAlso the logs")).toBe("Also the logs");
  });

  it("keeps a person's own line that starts with a bracket", () => {
    expect(askedWords("[urgent] call the client")).toBe("[urgent] call the client");
  });
});

describe("#3503: what two bots of the same person say to each other stays in their thread", () => {
  // "work" is a thread the orchestrator bot (Nova) opened with Atlas
  const ownTeam = (owners: Record<string, string> = { "bot-atlas": "person-a", "bot-nova": "person-a" }) => {
    const w = world();
    w.deps.relayVia = (_botId, threadId) => threadId === "work" ? "teammate" : threadId === "client" ? "mcp" : undefined;
    w.deps.sameOwner = (botId, other) => Boolean(owners[botId]) && owners[botId] === owners[other];
    return w;
  };
  const ask = (w: ReturnType<typeof world>, text: string) => {
    const list = w.threads.get("work") ?? [];
    list.push({ id: `ask-${list.length}`, at: 0, role: "bot", kind: "text", text, from: { botId: "bot-nova", name: "Nova", color: "blue" } } as unknown as WireMessage);
    w.threads.set("work", list);
  };

  it("an answer to another bot's ask is not copied into the person's conversation, nor any trace line", () => {
    const w = ownTeam();
    ask(w, "Which branch holds the fix?");
    w.say("work", "The fix is on the branch of the queue.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-2", ok: true, stopped: true }, w.deps)).toBe(false);
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-3", ok: false }, w.deps)).toBe(false);
    expect(w.threads.get("main") ?? []).toEqual([]);
    expect(w.notified).toEqual([]);
    expect(w.unread).toEqual([]);
  });

  it("a question at the end of its turn is for the bot that opened the thread: no card, no unread, no notification", () => {
    const w = ownTeam();
    ask(w, "Ship the lot.");
    w.say("work", "Two branches conflict.\n\nNEEDS INPUT: which one goes first, the queue or the hot fix?");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toEqual({ posted: false, reason: "for-opener" });
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    expect(w.threads.get("main") ?? []).toEqual([]);
    expect(w.notified).toEqual([]);
    expect(w.unread).toEqual([]);
  });

  it("an item tagged for the person and a failure of the work from the same thread still reach the person", () => {
    const tagged = ownTeam();
    tagged.say("work", REPORT);
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, tagged.deps)).toMatchObject({ posted: true, threadId: "main", card: { kind: "human" } });
    expect(tagged.notified).toHaveLength(1);
    const failed = ownTeam();
    failed.say("work", "RUN_STATUS: failed: the build does not start.");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, failed.deps)).toMatchObject({ posted: true, card: { kind: "failure" } });
    expect(failed.notified).toHaveLength(1);
  });

  it("a thread a bot of another person opened: its question still reaches the person, its answer stays in the thread", () => {
    const w = ownTeam({ "bot-atlas": "person-a", "bot-nova": "person-b" });
    ask(w, "Which branch holds the fix?");
    w.say("work", "The queue branch.");
    // #3581: its content stays in its thread; the receipt of the ask is its trace
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toBe(false);
    const question = ownTeam({ "bot-atlas": "person-a", "bot-nova": "person-b" });
    question.say("work", "NEEDS INPUT: which one goes first?");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, question.deps)).toMatchObject({ posted: true, card: { kind: "question" } });
  });

  it("an AI client's conversation is still mirrored", () => {
    const w = ownTeam();
    w.deps.task = (_botId, threadId) => ({ threadId, title: "Client", openedBy: { botId: "agent:client", name: "Client", kind: "agent", at: 1 } }) as never;
    w.say("client", "Le lot est prêt.");
    expect(mirrorBackgroundReply({ bot: ATLAS, threadId: "client", turnId: "turn-1", ok: true }, w.deps)).toBe(true);
    expect(w.threads.get("main")!.at(-1)).toMatchObject({ relayVia: "mcp", text: "Le lot est prêt." });
  });
});

describe("turnAsk (#4201: a bot that asked is named by its id)", () => {
  const opener = { botId: "bot-nova", name: "Nova" };
  const row = (extra: Partial<WireMessage>) => ({ id: "ask", at: 1, role: "user", kind: "text", text: "Your part?", ...extra }) as WireMessage;

  it("writes the opening bot's id when the request carries its name alone", () => {
    expect(turnAsk([row({ sender: { name: "Nova" } })], undefined, opener)).toEqual({ text: "Your part?", by: "Nova", botId: "bot-nova" });
    expect(turnAsk([row({ role: "bot", from: { botId: "", name: "Nova", color: "" } })], undefined, opener)).toEqual({ text: "Your part?", by: "Nova", botId: "bot-nova" });
  });

  it("keeps a person or an AI client that asked in a bot's thread as a name", () => {
    expect(turnAsk([row({ sender: { name: "Claude Code" } })], undefined, opener)).toEqual({ text: "Your part?", by: "Claude Code" });
    expect(turnAsk([row({ sender: { name: "Claude Code" } })], undefined, { botId: "agent:claude-code", name: "Claude Code" })).toEqual({ text: "Your part?", by: "Claude Code" });
  });

  it("keeps the id a bot's own row carries and the opener's when no one is named", () => {
    expect(turnAsk([row({ role: "bot", from: { botId: "orion", name: "Orion", color: "" } })], undefined, opener)).toEqual({ text: "Your part?", by: "Orion", botId: "orion" });
    expect(turnAsk([row({})], undefined, opener)).toEqual({ text: "Your part?", by: "Nova", botId: "bot-nova" });
  });
});

describe("#4233 (Q4): a routine's or a wake's [HUMAIN] items are keyed cards", () => {
  const ROUTINE = { routineId: "routine-dispatch", routineName: "Hourly pass" };
  const nine = Array.from({ length: 9 }, (_, index) => ({ text: `[HUMAIN] **${100201 + index}** : decide which client it belongs to.`, ticket: 100201 + index }));
  const reportOf = (items: ReadonlyArray<{ text: string }>) => `${items.map((entry) => `- ${entry.text}`).join("\n")}\n\nNo writes.`;

  /** The bot's conversations with the person, the one key index and the
   * real ask_choice path (createAgentCard) raising question cards, as
   * index.ts personItemCards wires them. */
  function keyedWorld() {
    const threads = new Map<string, Message[]>();
    let next = 0;
    const rows = (threadId: string) => {
      if (!threads.has(threadId)) threads.set(threadId, []);
      return threads.get(threadId)!;
    };
    const store: AgentCardStore = {
      groupByThread: () => undefined,
      messagesFor: (threadId) => rows(threadId),
      appendMessage: (threadId, message) => {
        const full = { ...message, id: `k${++next}`, at: next } as Message;
        rows(threadId).push(full);
        return full;
      },
      patchMessage: (threadId, messageId, patch) => {
        const list = rows(threadId);
        const index = list.findIndex((row) => row.id === messageId);
        if (index < 0) return null;
        list[index] = { ...list[index]!, ...patch } as Message;
        return list[index]!;
      },
    };
    const index = new AskKeyIndex({ seed: () => [], messagesFor: (threadId) => store.messagesFor(threadId) });
    const raised: string[] = [];
    const keys = {
      find: (key: string, accepts: (message: Message) => boolean) => index.find(key, () => true, accepts),
      remember: (key: string, cardThreadId: string, messageId: string) => index.remember(key, cardThreadId, messageId),
      retire: (cardThreadId: string, message: Message) => {
        retireOpenQuestions({
          messagesFor: (id) => rows(id), isPersistentQuestionCard,
          patch: (id, rowId, card) => { store.patchMessage(id, rowId, { card }); },
        }, cardThreadId, { messageId: message.id });
      },
    };
    const cards = (threadId: string, run: { routineId: string; routineName: string }, items: readonly PersonAttentionItem[], options: { retire?: boolean } = {}) =>
      syncPersonItemCards(run, items, {
        pending: (key) => {
          const card = keys.find(key, () => true)?.message.card;
          return card ? { question: card.subtitle ?? "", options: card.options ?? [] } : null;
        },
        pendingKeys: (prefix) => index.keysWith(prefix, () => true),
        answeredKeys: (prefix) => answeredItemKeys(rows(threadId), prefix),
        release: (key) => {
          for (const { messageId, card } of releasedItemCards(rows(threadId), key)) store.patchMessage(threadId, messageId, { card });
        },
        ask: (input) => createAgentCard({
          store, bot: { id: ATLAS.id, name: ATLAS.name, color: "blue" }, threadId, input,
          raiseQuestion: (choice) => {
            raised.push(choice.question);
            const row = store.appendMessage(threadId, {
              role: "bot", kind: "options",
              card: { title: choice.title, subtitle: choice.question, options: choice.options, requestId: `ask-choice-${next + 1}`, requestType: "question", questionRequest: { questions: [{ question: choice.question, options: choice.options.map((label) => ({ label })) }] } },
            } as Omit<Message, "id" | "at">);
            return { messageId: row.id };
          },
          askKeys: keys,
        }).ok,
      }, undefined, options);
    // the person answers a card in the chat
    const answer = (threadId: string, key: string, answered: string) => {
      const row = rows(threadId).find((one) => one.card?.askKey === key && !one.card.answered && !one.card.expired)!;
      store.patchMessage(threadId, row.id, { card: { ...row.card!, answered } });
      index.changed(threadId, row.id);
    };
    const open = (threadId: string) => rows(threadId).filter((row) => row.kind === "options" && row.card && !row.card.answered && !row.card.dismissed && !row.card.expired);
    return { rows, open, raised, cards, answer };
  }

  const itemsOf = (report: string) => personAttention(report)!.items;

  it("nine items make nine cards that hold nothing; the same nine in the next run make none new", () => {
    const w = keyedWorld();
    const first = w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    expect(first.raised).toHaveLength(9);
    expect(first.left).toEqual([]);
    const open = w.open("main");
    expect(open).toHaveLength(9);
    for (const row of open) {
      expect(row.card!.requestId).toBeTruthy();
      expect(row.card!.noHold).toBe(true);
      expect(row.card!.options).toEqual(["Done", "Not for me"]);
      expect(row.card!.askKey).toMatch(/^item:routine-dispatch:t1002\d\d$/);
    }
    // the next run lists the same nine (its card raised from another of the
    // bot's conversations with the person)
    const second = w.cards("other-run-conversation", ROUTINE, itemsOf(reportOf(nine)));
    expect(second.raised).toEqual([]);
    expect(second.kept).toHaveLength(9);
    expect(w.raised).toHaveLength(9);
    expect(w.rows("main")).toHaveLength(9);
    expect(w.rows("other-run-conversation")).toHaveLength(0);
  });

  it("an item a later run no longer lists is retired; the rest stay as they are", () => {
    const w = keyedWorld();
    w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    const later = w.cards("main", ROUTINE, itemsOf(reportOf(nine.slice(1))));
    expect(later.retired).toEqual(["item:routine-dispatch:t100201"]);
    expect(later.kept).toHaveLength(8);
    const dropped = w.rows("main").find((row) => row.card?.askKey === "item:routine-dispatch:t100201")!;
    expect(dropped.card!.expired).toBe(true);
    expect(w.open("main")).toHaveLength(8);
    // a run that lists nothing retires them all
    expect(w.cards("main", ROUTINE, []).retired).toHaveLength(8);
    expect(w.open("main")).toHaveLength(0);
  });

  it("keys an item without a ticket by its plain text, and replaces its card in place when its words change", () => {
    const w = keyedWorld();
    const plain = [{ text: "Call the supplier back about the **late** delivery." }];
    w.cards("main", ROUTINE, plain);
    const key = personItemKey(ROUTINE.routineId, plain[0]!);
    expect(key).toMatch(/^item:routine-dispatch:h[0-9a-f]{16}$/);
    // other emphasis is the same item
    expect(personItemKey(ROUTINE.routineId, { text: "Call the supplier back about the late   delivery." })).toBe(key);
    w.cards("main", ROUTINE, [{ text: "Call the supplier back about the late delivery.", ticketId: undefined }]);
    expect(w.open("main")).toHaveLength(1);
    expect(w.open("main")[0]!.card!.subtitle).toBe("Call the supplier back about the late delivery.");
    // another routine's items are its own
    w.cards("main", { routineId: "routine-other", routineName: "Other" }, []);
    expect(w.open("main")).toHaveLength(1);
  });

  it("offers the choices in the item's language", () => {
    const w = keyedWorld();
    w.cards("main", ROUTINE, [{ text: "Appeler le client pour confirmer le rendez-vous de jeudi, tu peux le faire?" }]);
    expect(w.open("main")[0]!.card!.options).toEqual([...PERSON_ITEM_CHOICES.fr]);
  });

  it("the relay hands a run's late items to the keyed cards, never a second list card", () => {
    const { deps, say, threads, notified } = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    const handed: Array<{ runThreadId: string; target: string; items: number }> = [];
    deps.itemCards = (runThreadId, target, items) => {
      handed.push({ runThreadId, target, items: items.length });
      return [];
    };
    say("run", REPORT);
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, deps);
    expect(outcome).toMatchObject({ posted: true, threadId: "main", keyed: true });
    expect(handed).toEqual([{ runThreadId: "run", target: "main", items: 2 }]);
    expect((threads.get("main") ?? []).some((row) => row.attention)).toBe(false);
    expect(notified).toEqual([]);
  });

  it("keeps the attention card for an item no card could carry, and for a teammate's hand-off", () => {
    const { deps, say, threads } = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    deps.itemCards = (_runThreadId, _target, items) => items.slice(1);
    say("run", REPORT);
    relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, deps);
    const card = (threads.get("main") ?? []).find((row) => row.attention)!.attention!;
    expect(card.items.map((entry) => entry.ticketId)).toEqual([100202]);

    const handOff = world();
    let called = false;
    handOff.deps.itemCards = () => { called = true; return []; };
    handOff.say("work", REPORT);
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, handOff.deps);
    expect(called).toBe(false);
    expect(outcome).toMatchObject({ posted: true, threadId: "main" });
    expect((handOff.threads.get("main") ?? []).find((row) => row.attention)!.attention!.items).toHaveLength(2);
  });
  it("two items on one ticket are one card that carries both, in a stable order", () => {
    const w = keyedWorld();
    const two = "- [HUMAIN] **100201** : approve the quote.\n- [HUMAIN] **100201** : call the client about the outage.\n\nNo writes.";
    const items = itemsOf(two);
    expect(items).toHaveLength(2);
    const first = w.cards("main", ROUTINE, items);
    expect(first.raised).toEqual(["item:routine-dispatch:t100201"]);
    expect(first.left).toEqual([]);
    const open = w.open("main");
    expect(open).toHaveLength(1);
    expect(open[0]!.card!.subtitle).toContain("approve the quote");
    expect(open[0]!.card!.subtitle).toContain("call the client about the outage");
    // the next run lists the same two in the other order: the card stays
    const flipped = w.cards("main", ROUTINE, [...items].reverse());
    expect(flipped.kept).toEqual(["item:routine-dispatch:t100201"]);
    expect(flipped.replaced).toEqual([]);
    expect(w.raised).toHaveLength(1);
  });

  it("a run's late answer with a subset of its items retires nothing", () => {
    const w = keyedWorld();
    const { deps, say } = world({ run: { id: "run-1", routineName: "Hourly pass", status: "completed" } });
    // the run's own end raised its nine cards
    w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    expect(w.open("main")).toHaveLength(9);
    const seen: Array<{ retire: boolean }> = [];
    deps.itemCards = (_runThreadId, target, items, options) => {
      seen.push(options);
      return w.cards(target, ROUTINE, items, options).left;
    };
    // a teammate's result resumes the bot after the run closed: one ticket
    say("run", "- [HUMAIN] **100205** : decide which client it belongs to.\n\nNo writes.");
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "run", turnId: "turn-1", ok: true }, deps);
    expect(outcome).toMatchObject({ posted: true, threadId: "main", keyed: true });
    expect(seen).toEqual([{ retire: false }]);
    expect(w.open("main")).toHaveLength(9);
    expect(w.rows("main").some((row) => row.card?.expired)).toBe(false);
  });

  it("an item the person answered is never raised again while the runs keep listing it", () => {
    const w = keyedWorld();
    w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    expect(w.raised).toHaveLength(9);
    const key = "item:routine-dispatch:t100203";
    w.answer("main", key, "Not for me");
    // the next run lists the same nine (its cards go to the same
    // conversation with the person): nothing new, nothing rings
    const next = w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    expect(next.raised).toEqual([]);
    expect(next.replaced).toEqual([]);
    expect(next.kept).toHaveLength(9);
    expect(w.raised).toHaveLength(9);
    expect(w.open("main")).toHaveLength(8);
    // and the run after it, with other emphasis
    const after = w.cards("main", ROUTINE, itemsOf(reportOf(nine.map((entry) => ({ text: entry.text.replace(/\*\*/g, "") })))));
    expect(after.raised).toEqual([]);
    expect(after.kept).toContain(key);
    expect(w.raised).toHaveLength(9);
    expect(w.raised).toHaveLength(9);
    // the answered card keeps its answer and its key while the item is listed
    const answered = w.rows("main").find((row) => row.card?.answered === "Not for me")!;
    expect(answered.card!.askKey).toBe(key);
    expect(answered.card!.expired).toBeFalsy();
  });

  it("an answered item a later run stops listing comes back as a new card when listed again", () => {
    const w = keyedWorld();
    w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    const key = "item:routine-dispatch:t100201";
    w.answer("main", key, "Done");
    // a run without it: its answered card lets go of the key
    const without = w.cards("main", ROUTINE, itemsOf(reportOf(nine.slice(1))));
    expect(without.released).toEqual([key]);
    expect(without.retired).toEqual([]);
    const answered = w.rows("main").find((row) => row.card?.answered === "Done")!;
    expect(answered.card!.askKey).toBeUndefined();
    expect(answered.card!.answered).toBe("Done");
    // listed again: a new card, one ring
    const back = w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    expect(back.raised).toEqual([key]);
    expect(w.raised).toHaveLength(10);
  });

  it("a run's late answer never lets go of an answered item's key", () => {
    const w = keyedWorld();
    w.cards("main", ROUTINE, itemsOf(reportOf(nine)));
    w.answer("main", "item:routine-dispatch:t100201", "Done");
    const late = w.cards("main", ROUTINE, itemsOf(reportOf(nine.slice(4, 5))), { retire: false });
    expect(late.released).toEqual([]);
    expect(w.cards("main", ROUTINE, itemsOf(reportOf(nine))).raised).toEqual([]);
  });

  it("#6409: a plugin version's action is one keyed card that its own dismissal clears for the person", () => {
    const w = keyedWorld();
    const reconnect = { kind: "reconnect" as const, text: "Reconnect the account", opens: "https://example.com/connect" };
    // the action card, as the update service raises it (capability-updates.ts)
    const card = pluginActionCard("a@m", "Alpha", "1.1.0", reconnect);
    // the address alone on its line, as its own link: the card is plain text (review of #8083)
    expect(card.items[0]!.text).toBe("Alpha 1.1.0: Reconnect the account\n\n<https://example.com/connect>");
    const first = w.cards("main", card.scope, card.items, { retire: false });
    expect(first.raised).toHaveLength(1);
    const row = w.rows("main").find((one) => one.card?.askKey === personItemKey(card.scope.routineId, card.items[0]!))!;
    expect(row.card!.title).toBe("Alpha");
    expect(row.card!.options).toEqual(["Done", "Not for me"]);
    // reading the same action again raises no second card
    const again = w.cards("main", card.scope, card.items, { retire: false });
    expect(again.raised).toEqual([]);
    expect(again.kept).toHaveLength(1);
    // the person puts it away: the card is cleared, and nothing is raised for that person and version again
    w.answer("main", row.card!.askKey!, "Not for me");
    expect(w.open("main")).toHaveLength(0);
    expect(w.cards("main", card.scope, card.items, { retire: false }).raised).toEqual([]);
    expect(w.rows("main").filter((one) => one.kind === "options")).toHaveLength(1);
    // another version's action is another card
    const next = pluginActionCard("a@m", "Alpha", "1.2.0", { kind: "permission", text: "Grant access to the files", opens: "page" });
    expect(next.items[0]!.text).toBe("Alpha 1.2.0: Grant access to the files");
    expect(w.cards("main", next.scope, next.items, { retire: false }).raised).toHaveLength(1);
    expect(w.open("main")).toHaveLength(1);
  });
});

describe("#4238: a teammate's exchange's [HUMAIN] items are keyed cards under the peer scope", () => {
  // the one item card path (person-item-cards.ts) over the person's
  // conversation, as the server wires it for a teammate's exchange
  function peerWorld() {
    const w = world();
    w.deps.relayVia = (_botId, threadId) => (threadId === "work" ? "teammate" : undefined);
    const asked: string[] = [];
    const pending = (key: string) => (w.threads.get("main") ?? []).findLast((row) => row.kind === "options" && row.card?.askKey === key && !row.card.answered);
    w.deps.peerItemCards = (_bot, target, items) => syncPersonItemCards({ routineId: "peer" }, items, {
      pending: (key) => {
        const card = pending(key)?.card;
        return card ? { question: card.subtitle, options: card.options } : null;
      },
      pendingKeys: () => [],
      answeredKeys: (prefix) => answeredItemKeys(w.threads.get(target) ?? [], prefix),
      release: () => undefined,
      ask: (input) => {
        asked.push(String(input.key));
        const open = pending(String(input.key));
        if (open) open.card = { ...open.card!, subtitle: String(input.question) };
        else w.deps.append(target, { role: "bot", kind: "options", card: { title: "q", subtitle: String(input.question), options: input.options as string[], askKey: String(input.key), noHold: true } as never });
        return true;
      },
    }, "en", { retire: false });
    return { ...w, asked };
  }
  const cards = (w: ReturnType<typeof peerWorld>) => (w.threads.get("main") ?? []).filter((row) => row.kind === "options");
  const attention = (w: ReturnType<typeof peerWorld>) => (w.threads.get("main") ?? []).filter((row) => row.attention);

  it("raises one keyed card per item, no unkeyed attention card, and hands the items to the outcome", () => {
    const w = peerWorld();
    w.say("work", REPORT);
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(outcome).toMatchObject({ posted: true, keyed: true });
    expect(cards(w)).toHaveLength(2);
    expect(cards(w).every((row) => row.card!.askKey!.startsWith("item:peer:"))).toBe(true);
    expect(attention(w)).toEqual([]);
    expect(outcome.posted && outcome.peer?.keyed.map((one) => one.state)).toEqual(["raised", "raised"]);
  });

  it("the same tagged sweep an hour later keeps its cards: no second card", () => {
    const w = peerWorld();
    w.say("work", REPORT, "t1");
    relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "t1", ok: true }, w.deps);
    w.say("work", REPORT, "t2");
    const again = relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "t2", ok: true }, w.deps);
    expect(cards(w)).toHaveLength(2);
    expect(attention(w)).toEqual([]);
    expect(again.posted && again.peer?.keyed.map((one) => one.state)).toEqual(["kept", "kept"]);
  });

  it("an attention card posted from a teammate's exchange names its row and items for the outcome", () => {
    const w = world();
    w.deps.relayVia = (_botId, threadId) => (threadId === "work" ? "teammate" : undefined);
    w.say("work", REPORT);
    const outcome = relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    const row = (w.threads.get("main") ?? []).find((message) => message.attention);
    expect(outcome.posted && outcome.peer?.card).toEqual({ messageId: row!.id, items: row!.attention!.items });
  });
});

describe("M-20261211-008: a question naming the bot that opened the thread is that bot's request", () => {
  // "work" is a thread Nova opened with Atlas; the person also wrote there, so
  // it is not read as a bot-to-bot thread (relayVia undefined)
  const own = (owners: Record<string, string> = { "bot-atlas": "person-a", "bot-nova": "person-a" }) => {
    const w = world();
    w.deps.relayVia = () => undefined;
    w.deps.sameOwner = (botId, other) => Boolean(owners[botId]) && owners[botId] === owners[other];
    return w;
  };

  it("raises no card for the person when the question opens by naming that bot", () => {
    const w = own();
    w.say("work", "The lot is ready.\n\nNEEDS INPUT: Nova, can you restart the import thread so the seven blocks land there?");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toEqual({ posted: false, reason: "for-opener" });
    expect(w.threads.get("main") ?? []).toEqual([]);
    expect(w.notified).toEqual([]);
  });

  it("a question for the person, or one naming a bot of another person, still reaches the person", () => {
    const person = own();
    person.say("work", "NEEDS INPUT: which account should I bill, the main one or the lab?");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, person.deps)).toMatchObject({ posted: true, card: { kind: "question" } });
    const other = own({ "bot-atlas": "person-a", "bot-nova": "person-b" });
    other.say("work", "NEEDS INPUT: Nova, can you restart the import thread?");
    expect(relayPersonAttention({ bot: ATLAS, threadId: "work", turnId: "turn-1", ok: true }, other.deps)).toMatchObject({ posted: true });
  });
});

describe("copied run requests settle through the real store (#9460)", () => {
  const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });
  const signIn = { site: "example.com", place: "browser", url: "https://example.com" } as const;

  beforeEach(() => { rmSync(DATA_DIR, { recursive: true, force: true }); });

  /** The production wiring: a sign-in card in the run chat, the copied
   * request card relayed to the person's conversation, the store patch that
   * answers the card in place. */
  function realStore(sourceBefore: boolean) {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Wren" }, { seedMessages: false });
    const run = store.createTask(bot.id, "Hourly pass", false, undefined, undefined, undefined, undefined, undefined, false, undefined, false, undefined, "run-1")!;
    const before = sourceBefore ? store.appendMessage(run.threadId, { role: "bot", kind: "text", text: "Hourly pass starting." }) : undefined;
    const ask = store.appendMessage(run.threadId, { role: "bot", kind: "signin", text: "Wren needs you to sign in to example.com.", signIn: { ...signIn } });
    const copy = store.appendMessage(bot.threadId, {
      role: "bot", kind: "text", text: "Hourly pass needs you",
      attention: { kind: "human", items: [{ text: "Can you sign in to example.com?" }], botId: bot.id, botName: bot.name, threadId: run.threadId, sourceMessageId: sourceBefore ? before!.id : ask.id, routineRunId: "run-1", routineName: "Hourly pass" },
    });
    return { store, bot, copy, ask, run: run.threadId, main: bot.threadId };
  }
  const handled = (store: Store, thread: string, copy: Message) => store.messagesFor(thread).find((row) => row.id === copy.id)?.attention?.handledAt;

  it("settles the copied request when the card is answered in the run chat", () => {
    const w = realStore(false);
    expect(handled(w.store, w.main, w.copy)).toBeFalsy();
    w.store.patchMessage(w.run, w.ask.id, { signIn: { ...signIn, answeredInChat: true } });
    expect(handled(w.store, w.main, w.copy)).toBeTruthy();
  });

  it("keeps the copy open when its source row predates the settled one", () => {
    const w = realStore(true);
    w.store.patchMessage(w.run, w.ask.id, { signIn: { ...signIn, answeredInChat: true } });
    expect(handled(w.store, w.main, w.copy)).toBeFalsy();
  });

  it("settles a French credential copy: entrer, donner", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Wren" }, { seedMessages: false });
    const run = store.createTask(bot.id, "Hourly pass", false, undefined, undefined, undefined, undefined, undefined, false, undefined, false, undefined, "run-1")!;
    const secret = { target: "customSecret", label: "Nimbus key", description: "", placeholder: "", helpUrl: "", requestKey: "demo" } as const;
    const ask = store.appendMessage(run.threadId, { role: "bot", kind: "secret", text: "Nimbus key needed.", secret: { ...secret } });
    const copies = ["Peux-tu entrer la clé Nimbus key ?", "Donner la clé Nimbus key ?"].map((text) => store.appendMessage(bot.threadId, {
      role: "bot", kind: "text", text: "Hourly pass needs you",
      attention: { kind: "human", items: [{ text }], botId: bot.id, botName: bot.name, threadId: run.threadId, sourceMessageId: ask.id, routineRunId: "run-1", routineName: "Hourly pass" },
    }));
    for (const copy of copies) expect(handled(store, bot.threadId, copy)).toBeFalsy();
    store.patchMessage(run.threadId, ask.id, { secret: { ...secret, provided: true } });
    for (const copy of copies) expect(handled(store, bot.threadId, copy)).toBeTruthy();
  });
});

