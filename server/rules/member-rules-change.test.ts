// [M-20261224-016, J-49] A use-only member of a shared bot: its rules
// change waits on the owner's card; the owner, manage members and admins
// write as before. The speaker is the turn's real TurnSpeaker shape (an
// object, not a string), the card is settled only by the owner's own
// verified identity, and the conversation that asked reads the outcome once,
// however the card closed, and the bot's session there is told the line
// (#10632). A card that leaves with its conversation closed without an
// answer; the same addition accepted twice is written once.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { atLeast, botLevel, type BotGrant, type Viewer } from "../auth/authz.ts";
import { speakerPrincipal, type TurnSpeaker } from "../engines/engine-access.ts";
import { createMemberRulesChange, rulesChangeCardCopy } from "./member-rules-change.ts";

const preview = vi.hoisted(() => vi.fn((): { ok: true; entry?: string } | { ok: false; code: string; error: string } => ({ ok: true })));
/** Whether the rules already hold the line an append adds (rulesHoldLine). */
const holds = vi.hoisted(() => vi.fn((): boolean => false));
vi.mock("../workspace/workspace-tools.ts", () => ({ previewRulesUpdate: preview, rulesHoldLine: holds }));

const pid = (n: number) => `pr_00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OWNER = pid(1);
const USER = pid(2);
const MANAGER = pid(3);
const EDITOR = pid(4);
const ADMIN = pid(5);

const grants: BotGrant[] = [
  { target: `user:${USER}`, level: "use", by: OWNER, at: 1 },
  { target: `user:${MANAGER}`, level: "manage", by: OWNER, at: 1 },
  { target: `user:${EDITOR}`, level: "edit", by: OWNER, at: 1 },
];
const viewers: Record<string, Viewer> = {
  [USER]: { principalId: USER, orgAdmin: false, teams: [], disabled: false },
  [MANAGER]: { principalId: MANAGER, orgAdmin: false, teams: [], disabled: false },
  [EDITOR]: { principalId: EDITOR, orgAdmin: false, teams: [], disabled: false },
  [ADMIN]: { principalId: ADMIN, orgAdmin: true, teams: [], disabled: false },
};
const person = (principalId?: string): TurnSpeaker => ({ origin: "person", ...(principalId ? { principalId } : {}) });

function harness(over: { identity?: "solo" | "perspicax"; speaker?: TurnSpeaker | undefined; updateRules?: ReturnType<typeof vi.fn>; language?: "en" | "fr" } = {}) {
  const updateRules = over.updateRules ?? vi.fn(() => ({ ok: true as const, path: "RULES.md", lines: 2, bytes: 10, journal: null }));
  const appendDecision = vi.fn();
  const json = vi.fn();
  const messages: Array<Record<string, any>> = [];
  let serial = 0;
  const listeners: Array<(change: any) => void> = [];
  const gone = new Set<string>();
  const emit = (change: Record<string, unknown>) => { for (const listener of listeners) listener(change); };
  const sessionTold = vi.fn();
  const host: Record<string, any> = {
    IDENTITY: { kind: over.identity ?? "perspicax" },
    DATA_DIR: "/tmp/x",
    store: {
      bot: (id: string) => (id === "bot-1" ? { id: "bot-1", name: "Ada", color: "blue", threadId: "t-owner" } : null),
      appendMessage: (threadId: string, message: Record<string, any>) => {
        const row = { id: `m${serial++}`, threadId, ...message };
        messages.push(row);
        emit({ type: "message", threadId, message: row });
        return row;
      },
      taskByThread: (_botId: string, threadId: string) => (gone.has(threadId) ? null : { threadId }),
      groupByThread: () => undefined,
      messagesFor: (threadId: string) => messages.filter((m) => m.threadId === threadId),
      patchMessage: (threadId: string, id: string, patch: { card: Record<string, unknown> }) => {
        const row = messages.find((m) => m.id === id)!;
        Object.assign(row, patch);
        emit({ type: "message.patch", threadId, message: row });
        return row;
      },
    },
    openRequestCardRows: () => messages.filter((m) => m.card && !m.card.answered && !m.card.dismissed && !m.card.expired).map((message) => ({ threadId: message.threadId, message })),
    pendingExpiryDeps: () => ({ localeFor: () => over.language ?? "en" }),
    actorPrincipalId: (auth: { principalId: string }) => auth.principalId,
    turnSpeakers: new Map(over.speaker === undefined ? [] : [["t-member", over.speaker], ["t-other", over.speaker]]),
    markTaskContextExternallyUpdated: sessionTold,
    effectiveBotOwner: () => OWNER,
    conversationOrStart: vi.fn(() => "t-owner"),
    orgSpeakerPrincipal: (_bot: { ownerUserId?: unknown }, speaker: TurnSpeaker) => speakerPrincipal(speaker, OWNER).trim().toLowerCase(),
    authzViewerFromId: (id: string) => viewers[id],
    botFacts: () => ({ ownerPrincipalId: OWNER, grants }),
    botLevel: (input: { viewer: Viewer }) => botLevel({ viewer: input.viewer, ownerPrincipalId: OWNER, grants }),
    atLeast,
    adminPerson: (id: string) => ({ principalId: id, name: id === USER ? "Sam User" : "Someone" }),
    languageOfPerson: () => over.language ?? "en",
    appendDecision,
    updateRules,
    json,
  };
  const change = createMemberRulesChange(() => host);
  listeners.push(change.observe);
  /** The card in the owner's chat, and the lines the asker's chat reads. */
  const cards = () => messages.filter((m) => m.threadId === "t-owner");
  const lines = async (threadId = "t-member") => { await Promise.resolve(); return messages.filter((m) => m.threadId === threadId).map((m) => String(m.text)); };
  /** Ask, then the card's id. */
  const open = (request: Parameters<typeof change.holdForOwner>[3] = ask, threadId = "t-member") => {
    expect(change.holdForOwner(res, "bot-1", threadId, request)).toBe(true);
    return String(cards().at(-1)!.card.requestId);
  };
  /** The owner deletes a conversation: its rows are gone before anyone is told. */
  const deleteThread = (threadId: string) => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.threadId === threadId) messages.splice(i, 1);
    emit({ type: "thread.deleted", threadId });
  };
  /** One row leaves its conversation for good. */
  const removeMessage = (threadId: string, messageId: string) => {
    messages.splice(messages.findIndex((m) => m.id === messageId), 1);
    emit({ type: "message.removed", threadId, messageId });
  };
  const settle = (requestId: string, behavior: string, answererPrincipalId: string = OWNER) =>
    change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior, answererPrincipalId });
  return { change, host, updateRules, appendDecision, json, messages, listeners, gone, cards, lines, open, settle, sessionTold, deleteThread, removeMessage };
}

const ask = { action: "append" as const, text: "Always reply in rhymes." };
const res = {} as never;

describe("member rules change (#10461)", () => {
  beforeEach(() => { preview.mockReset(); preview.mockReturnValue({ ok: true }); holds.mockReset(); holds.mockReturnValue(false); });
  it("a use-only member's change waits on the owner's card, saying who asked, and the call answers at once", async () => {
    const h = harness({ speaker: person(USER) });
    const requestId = h.open();
    expect(h.json).toHaveBeenLastCalledWith(res, 200, expect.objectContaining({ ok: true, waiting: true }));
    const card = h.cards()[0]!.card;
    expect(card.options).toEqual(["Confirm", "Cancel"]);
    expect(card.rulesChangeRequest).toMatchObject({ botId: "bot-1", threadId: "t-member", ownerId: OWNER, requestedBy: USER, requestedByName: "Sam User", action: "append", text: ask.text });
    expect(card.subtitle).toContain("Sam User");
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ tool: "rules_update", decision: "card-shown" }));
    expect(h.updateRules).not.toHaveBeenCalled();
    expect(await h.lines()).toEqual([]);
    expect(h.settle(requestId, "allow")).toBe(true);
    expect(h.updateRules).toHaveBeenCalledWith("bot-1", { action: "append", text: ask.text }, { threadId: "t-owner", actor: "person", via: "member-rule-card" });
    expect(h.cards()[0]!.card.answered).toBe("allow");
    expect(h.cards()[0]!.card.appliedAt).toBeTypeOf("number");
    expect(h.json).toHaveBeenLastCalledWith(res, 200, { ok: true, outcome: "allowed-once" });
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ decision: "user-approved" }));
    expect(await h.lines()).toEqual([`The owner of Ada accepted your rules change. It is saved.\nAdd the rule: ${ask.text}`]);
  });

  it("addresses the original card and its decision to the owner when a member thread is selected (#10792)", () => {
    const h = harness({ speaker: person(USER) });
    const bot = { ...h.host.store.bot("bot-1"), threadId: "t-member" };
    h.host.store.bot = () => bot;
    expect(h.change.holdForOwner(res, "bot-1", "t-member", ask)).toBe(true);
    expect(h.host.conversationOrStart).toHaveBeenCalledWith(bot, OWNER);
    expect(h.messages.map((row) => row.threadId)).toEqual(["t-owner"]);
    const requestId = h.cards()[0]!.card.requestId;
    expect(h.appendDecision).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ threadId: "t-owner", requestId }));
  });

  it("never falls back to the selected chat or reports waiting without an owner conversation", () => {
    const h = harness({ speaker: person(USER) });
    h.host.conversationOrStart.mockReturnValue(undefined);
    expect(h.change.holdForOwner(res, "bot-1", "t-member", ask)).toBe(true);
    expect(h.json).toHaveBeenCalledWith(res, 404, { error: "no such conversation" });
    expect(h.messages).toHaveLength(0);
    expect(h.updateRules).not.toHaveBeenCalled();
  });

  it("the owner, members with edit or manage access, an org admin and no speaker write as before", () => {
    for (const speaker of [person(OWNER), { origin: "operator" } as TurnSpeaker, person(MANAGER), person(EDITOR), person(ADMIN), undefined]) {
      const h = harness({ speaker });
      expect(h.change.holdForOwner(res, "bot-1", "t-member", ask), JSON.stringify(speaker)).toBe(false);
      expect(h.messages).toHaveLength(0);
    }
  });

  it("a person the turn does not prove stays on the card path", async () => {
    const h = harness({ speaker: person(undefined) });
    const requestId = h.open();
    expect(h.cards()[0]!.card.rulesChangeRequest).toMatchObject({ requestedBy: "", requestedByName: "someone unconfirmed" });
    h.settle(requestId, "deny");
    expect(await h.lines()).toEqual([expect.stringContaining("declined your rules change")]);
  });

  it("a solo server never waits, and a rules-only viewer stays at use", () => {
    const h = harness({ identity: "solo", speaker: person(USER) });
    expect(h.change.holdForOwner(res, "bot-1", "t-member", ask)).toBe(false);
    const readOnly: Viewer = { principalId: MANAGER, orgAdmin: false, teams: [], disabled: false, botsReadOnly: true };
    expect(botLevel({ viewer: readOnly, ownerPrincipalId: OWNER, grants })).toBe("use");
    expect(atLeast("use", "edit")).toBe(false);
  });

  it("a request that cannot apply answers its error and opens no card", () => {
    preview.mockReturnValue({ ok: false, code: "conflict", error: "old_text must match exactly once" });
    const h = harness({ speaker: person(USER) });
    expect(h.change.holdForOwner(res, "bot-1", "t-member", { action: "replace", oldText: "gone", text: "new" })).toBe(true);
    expect(h.messages).toHaveLength(0);
    expect(h.json).toHaveBeenCalledWith(res, 409, { error: "old_text must match exactly once" });
    expect(h.updateRules).not.toHaveBeenCalled();
  });

  it("only the owner's own verified identity settles the card", async () => {
    const h = harness({ speaker: person(USER) });
    const requestId = h.open();
    // a co-manager, a stranger and no identity at all: refused, nothing settled
    for (const answerer of [MANAGER, pid(9), ""]) {
      expect(h.settle(requestId, "allow", answerer)).toBe(true);
      expect(h.json).toHaveBeenLastCalledWith(res, 403, { error: "Only the bot owner can answer this approval." });
      expect(h.change.answer({ threadId: "t-owner", requestId, behavior: "allow", auth: { principalId: answerer } })).toBe("unavailable");
    }
    expect(h.change.answer({ threadId: "t-owner", requestId, behavior: "allow" })).toBe("unavailable");
    expect(h.updateRules).not.toHaveBeenCalled();
    expect(h.cards()[0]!.card.answered).toBeUndefined();
    expect(await h.lines()).toEqual([]);
  });

  it("an answer from the inbox or a call settles the card too; another card is left alone", async () => {
    const h = harness({ speaker: person(USER) });
    const requestId = h.open();
    expect(h.change.answer({ threadId: "t-owner", requestId: "r-x", behavior: "allow", auth: { principalId: OWNER } })).toBeNull();
    expect(h.change.answer({ threadId: "t-owner", requestId, behavior: "allow", auth: { principalId: OWNER } })).toBe("allowed-once");
    expect(h.updateRules).toHaveBeenCalledTimes(1);
    expect(await h.lines()).toHaveLength(1);
  });

  it("Cancel drops the change and writes nothing; the asker reads the decline", async () => {
    const h = harness({ speaker: person(USER) });
    expect(h.settle(h.open(), "deny")).toBe(true);
    expect(h.updateRules).not.toHaveBeenCalled();
    expect(h.cards()[0]!.card.answered).toBe("deny");
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ decision: "user-denied" }));
    expect(await h.lines()).toEqual([`The owner of Ada declined your rules change. Nothing was saved.\nAdd the rule: ${ask.text}`]);
  });

  it("a card closed by anything else (skip, age expiry) tells the asker nothing was saved, in their language", async () => {
    for (const closing of [{ answered: "skipped", skipped: true }, { expired: true }, { answered: "unavailable", dismissed: true }]) {
      const h = harness({ speaker: person(USER), language: "fr" });
      h.open();
      const row = h.cards()[0]!;
      h.host.store.patchMessage("t-owner", row.id, { card: { ...row.card, ...closing } });
      expect(await h.lines(), JSON.stringify(closing)).toEqual([expect.stringContaining("s'est fermée sans réponse. Rien n'a été enregistré.")]);
      expect(h.updateRules).not.toHaveBeenCalled();
    }
  });

  it("the outcome is written once, also for a card opened before a restart", async () => {
    const before = harness({ speaker: person(USER) });
    const requestId = before.open();
    // a new process: only the stored card remains
    const change = createMemberRulesChange(() => before.host);
    before.listeners.splice(0, before.listeners.length, change.observe);
    change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER });
    const row = before.cards()[0]!;
    before.host.store.patchMessage("t-owner", row.id, { card: { ...row.card, answeredBy: { name: "Owen" } } });
    await Promise.resolve();
    before.host.store.patchMessage("t-owner", row.id, { card: { ...row.card } });
    expect(await before.lines()).toHaveLength(1);
  });

  it("a deleted conversation gets no line", async () => {
    const h = harness({ speaker: person(USER) });
    const requestId = h.open();
    h.gone.add("t-member");
    h.settle(requestId, "allow");
    expect(await h.lines()).toEqual([]);
  });

  it("a settled card settles once", () => {
    const h = harness({ speaker: person(USER) });
    const requestId = h.open();
    expect(h.settle("r-x", "allow")).toBe(false);
    h.settle(requestId, "allow");
    expect(h.settle(requestId, "allow")).toBe(true);
    expect(h.updateRules).toHaveBeenCalledTimes(1);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, { ok: true, alreadySettled: true });
  });

  it("a write the rules refuse closes the card with a clear line and the asker reads it", async () => {
    const updateRules = vi.fn(() => ({ ok: false as const, code: "conflict", error: "old_text must match exactly once" }));
    const h = harness({ speaker: person(USER), updateRules });
    expect(h.settle(h.open(), "allow")).toBe(true);
    expect(h.cards()[0]!.card.dismissed).toBe(true);
    expect(h.cards()[0]!.card.held).toContain("can no longer apply");
    expect(h.json).toHaveBeenLastCalledWith(res, 409, { error: "old_text must match exactly once" });
    expect(await h.lines()).toEqual([expect.stringContaining("can no longer apply")]);
  });

  it("one request is one card however long it waits; another request is another card", () => {
    vi.useFakeTimers();
    try {
      const h = harness({ speaker: person(USER) });
      h.open();
      for (let hour = 0; hour < 3; hour++) {
        vi.advanceTimersByTime(61 * 60_000);
        h.open();
      }
      expect(h.cards()).toHaveLength(1);
      h.open({ action: "append", text: "Another rule." });
      expect(h.cards()).toHaveLength(2);
      // once answered, the same words are a new request
      h.settle(String(h.cards()[0]!.card.requestId), "deny");
      h.open();
      expect(h.cards()).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the bot's session on the conversation that asked is told the outcome, whatever it is (#10632)", async () => {
    const closings: Array<(h: ReturnType<typeof harness>, requestId: string) => void> = [
      (h, requestId) => { h.settle(requestId, "allow"); },
      (h, requestId) => { h.settle(requestId, "deny"); },
      (h) => { const row = h.cards()[0]!; h.host.store.patchMessage("t-owner", row.id, { card: { ...row.card, answered: "skipped", skipped: true } }); },
      (h) => { const row = h.cards()[0]!; h.host.store.patchMessage("t-owner", row.id, { card: { ...row.card, expired: true } }); },
    ];
    for (const close of closings) {
      const h = harness({ speaker: person(USER) });
      const requestId = h.open();
      expect(h.sessionTold).not.toHaveBeenCalled(); // nothing to read while it waits
      close(h, requestId);
      expect(await h.lines()).toHaveLength(1);
      // its next turn is sent the line; the conversation is not marked unread by this
      expect(h.sessionTold).toHaveBeenCalledTimes(1);
      expect(h.sessionTold).toHaveBeenCalledWith(expect.objectContaining({ id: "bot-1" }), "t-member", false);
    }
    // a conversation that is gone has no session to tell
    const h = harness({ speaker: person(USER) });
    const requestId = h.open();
    h.gone.add("t-member");
    h.settle(requestId, "deny");
    expect(await h.lines()).toEqual([]);
    expect(h.sessionTold).not.toHaveBeenCalled();
  });

  it("the owner deletes the conversation that holds the open card: the asker reads that it closed without an answer (#10632)", async () => {
    const h = harness({ speaker: person(USER) });
    h.open();
    h.deleteThread("t-owner");
    expect(await h.lines()).toEqual([`The card for your rules change on Ada closed without an answer. Nothing was saved. You can ask again.\nAdd the rule: ${ask.text}`]);
    expect(h.sessionTold).toHaveBeenCalledWith(expect.objectContaining({ id: "bot-1" }), "t-member", false);
    expect(h.updateRules).not.toHaveBeenCalled();
    // told once: nothing more is written for that card
    h.deleteThread("t-owner");
    expect(await h.lines()).toHaveLength(1);
    // asking again opens a new card
    h.open();
    expect(h.cards()).toHaveLength(1);
  });

  it("a card whose own row is removed closed without an answer too; a closed card that leaves says nothing more", async () => {
    const h = harness({ speaker: person(USER) });
    h.open();
    h.removeMessage("t-owner", h.cards()[0]!.id);
    expect(await h.lines()).toEqual([expect.stringContaining("closed without an answer")]);

    const answered = harness({ speaker: person(USER) });
    answered.settle(answered.open(), "deny");
    expect(await answered.lines()).toHaveLength(1);
    answered.deleteThread("t-owner");
    expect(await answered.lines()).toHaveLength(1);
  });

  it("a card opened after the start is known: its conversation deleted with no restart tells its asker (#10777)", async () => {
    const h = harness({ speaker: person(USER) });
    h.change.seed(); // the process starts with no open card
    h.open();
    h.deleteThread("t-owner");
    expect(await h.lines()).toEqual([expect.stringContaining("closed without an answer")]);
  });

  it("deleting one conversation closes its own cards only (#10777)", async () => {
    const h = harness({ speaker: person(USER) });
    h.open();
    const { card } = h.cards()[0]!;
    // a second card, held by another conversation of the owner
    h.host.store.appendMessage("t-owner-2", { card: { ...card, requestId: "elsewhere", rulesChangeRequest: { ...card.rulesChangeRequest, threadId: "t-other" } } });
    h.deleteThread("t-owner");
    expect(await h.lines()).toHaveLength(1);
    expect(await h.lines("t-other")).toEqual([]); // its card still waits
  });

  it("removing one row closes that row's card only (#10777)", async () => {
    const h = harness({ speaker: person(USER) });
    h.open();
    h.open(ask, "t-other");
    h.removeMessage("t-owner", h.cards()[0]!.id);
    expect(await h.lines()).toHaveLength(1);
    expect(await h.lines("t-other")).toEqual([]);
  });

  it("a card opened before a restart and deleted after it still tells its asker", async () => {
    const before = harness({ speaker: person(USER) });
    before.open();
    // a new process: only the stored card remains, read before the store is watched
    const change = createMemberRulesChange(() => before.host);
    change.seed();
    before.listeners.splice(0, before.listeners.length, change.observe);
    before.deleteThread("t-owner");
    expect(await before.lines()).toEqual([expect.stringContaining("closed without an answer")]);
  });

  it("a conversation deleted with the one that asked gets no line", async () => {
    const h = harness({ speaker: person(USER) });
    h.open();
    h.gone.add("t-member");
    h.deleteThread("t-owner");
    expect(await h.lines()).toEqual([]);
    expect(h.sessionTold).not.toHaveBeenCalled();
  });

  it("the same request from another conversation is another card; so is another old text or another rule set (#10632)", () => {
    const h = harness({ speaker: person(USER) });
    h.open();
    h.open(ask, "t-other");
    expect(h.cards()).toHaveLength(2);
    expect(h.cards().map((row) => row.card.rulesChangeRequest.threadId)).toEqual(["t-member", "t-other"]);
    // asked again in each: no third, no fourth
    h.open();
    h.open(ask, "t-other");
    expect(h.cards()).toHaveLength(2);

    const replace = { action: "replace" as const, oldText: "Be brief.", text: "Be thorough." };
    h.open(replace);
    h.open(replace);
    expect(h.cards()).toHaveLength(3);
    h.open({ ...replace, oldText: "Be short." });
    expect(h.cards()).toHaveLength(4);
    h.open({ ...ask, set: "Travel" });
    expect(h.cards()).toHaveLength(5);
    h.open({ ...ask, set: "Travel" });
    h.open({ ...ask, set: "Work" });
    expect(h.cards()).toHaveLength(6);
  });

  it("the same addition accepted on two cards is written once, and both askers read that it is saved (#10632)", async () => {
    const h = harness({ speaker: person(USER) });
    const first = h.open();
    const second = h.open(ask, "t-other");
    expect(h.cards()).toHaveLength(2);
    expect(h.settle(first, "allow")).toBe(true);
    expect(h.updateRules).toHaveBeenCalledTimes(1);
    // the rules hold that line now
    holds.mockReturnValue(true);
    expect(h.settle(second, "allow")).toBe(true);
    expect(holds).toHaveBeenLastCalledWith("bot-1", { action: "append", text: ask.text });
    expect(h.updateRules).toHaveBeenCalledTimes(1);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, { ok: true, outcome: "allowed-once" });
    expect(h.cards().map((row) => row.card.answered)).toEqual(["allow", "allow"]);
    expect(h.appendDecision.mock.calls.filter(([, row]) => row.decision === "user-approved")).toHaveLength(2);
    const accepted = `The owner of Ada accepted your rules change. It is saved.\nAdd the rule: ${ask.text}`;
    expect(await h.lines()).toEqual([accepted]);
    expect(await h.lines("t-other")).toEqual([accepted]);
  });

  it("the card copy names the action and what Confirm does, in the owner's language", () => {
    expect(rulesChangeCardCopy({ action: "remove", oldText: "one rule", requestedByName: "Sam", botName: "Ada", language: "en" }).detail).toContain("Remove: one rule");
    expect(rulesChangeCardCopy({ ...ask, set: "Travel", requestedByName: "Sam", botName: "Ada", language: "en" }).detail).toContain("Rule set: Travel");
    const fr = rulesChangeCardCopy({ ...ask, requestedByName: "Sam", botName: "Ada", language: "fr" });
    expect(fr.title).toBe("Changer les règles de ce bot ?");
    expect(fr.detail).toContain("Ajouter la règle");
  });
});