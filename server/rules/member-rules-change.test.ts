// [M-20261224-016, J-49] A use-only member of a shared bot: its rules
// change waits on the owner's card; the owner, manage members and admins
// write as before. The speaker is the turn's real TurnSpeaker shape (an
// object, not a string) and the card is settled only by the owner's own
// verified identity.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { atLeast, botLevel, type BotGrant, type Viewer } from "../auth/authz.ts";
import { speakerPrincipal, type TurnSpeaker } from "../engines/engine-access.ts";
import { createMemberRulesChange, rulesChangeCardCopy } from "./member-rules-change.ts";

const preview = vi.hoisted(() => vi.fn((): { ok: true; entry?: string } | { ok: false; code: string; error: string } => ({ ok: true })));
vi.mock("../workspace/workspace-tools.ts", () => ({ previewRulesUpdate: preview }));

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
  const host: Record<string, any> = {
    IDENTITY: { kind: over.identity ?? "perspicax" },
    DATA_DIR: "/tmp/x",
    store: {
      bot: (id: string) => (id === "bot-1" ? { id: "bot-1", name: "Ada", color: "blue", threadId: "t-owner" } : null),
      appendMessage: (threadId: string, message: Record<string, any>) => {
        const row = { id: `m${messages.length}`, threadId, ...message };
        messages.push(row);
        return row;
      },
      messagesFor: () => messages,
      patchMessage: (_threadId: string, id: string, patch: { card: Record<string, unknown> }) => {
        const row = messages.find((m) => m.id === id)!;
        Object.assign(row, patch);
        return row;
      },
    },
    turnSpeakers: new Map(over.speaker === undefined ? [] : [["t-member", over.speaker]]),
    effectiveBotOwner: () => OWNER,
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
  return { change, host, updateRules, appendDecision, json, messages };
}

const ask = { action: "append" as const, text: "Always reply in rhymes." };
const res = {} as never;

describe("member rules change (#10461)", () => {
  beforeEach(() => { preview.mockReset(); preview.mockReturnValue({ ok: true }); });
  it("a use-only member's change waits on the owner's card, saying who asked", async () => {
    const h = harness({ speaker: person(USER) });
    preview.mockReturnValue({ ok: true });
    const waiting = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    expect(h.messages).toHaveLength(1);
    expect(h.messages[0]!.threadId).toBe("t-owner");
    const card = h.messages[0]!.card;
    expect(card.options).toEqual(["Confirm", "Cancel"]);
    expect(card.rulesChangeRequest).toMatchObject({ botId: "bot-1", threadId: "t-member", ownerId: OWNER, requestedBy: USER, requestedByName: "Sam User", action: "append", text: ask.text });
    expect(card.subtitle).toContain("Sam User");
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ tool: "rules_update", decision: "card-shown" }));
    expect(h.updateRules).not.toHaveBeenCalled();
    // the owner confirms: the waiting call answers the settled result
    const requestId = String(card.requestId);
    expect(h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER })).toBe(true);
    expect(h.updateRules).toHaveBeenCalledWith("bot-1", { action: "append", text: ask.text }, { threadId: "t-owner", actor: "person", via: "member-rule-card" });
    expect(h.messages[0]!.card.answered).toBe("allow");
    expect(h.messages[0]!.card.appliedAt).toBeTypeOf("number");
    await expect(waiting).resolves.toBe(true);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, expect.objectContaining({ ok: true, path: "RULES.md" }));
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ decision: "user-approved" }));
  });

  it("the owner, members with edit or manage access, an org admin and no speaker write as before", async () => {
    for (const speaker of [person(OWNER), { origin: "operator" } as TurnSpeaker, person(MANAGER), person(EDITOR), person(ADMIN), undefined]) {
      const h = harness({ speaker });
      expect(await h.change.rulesWait(res, "bot-1", "t-member", ask, "k1"), JSON.stringify(speaker)).toBe(false);
      expect(h.messages).toHaveLength(0);
    }
  });

  it("a person the turn does not prove stays on the card path", async () => {
    const h = harness({ speaker: person(undefined) });
    const waiting = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    expect(h.messages[0]!.card.rulesChangeRequest).toMatchObject({ requestedBy: "", requestedByName: "someone unconfirmed" });
    const requestId = String(h.messages[0]!.card.requestId);
    h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "deny", answererPrincipalId: OWNER });
    await expect(waiting).resolves.toBe(true);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, expect.objectContaining({ ok: false }));
  });

  it("a solo server never waits, and a rules-only viewer stays at use", async () => {
    const h = harness({ identity: "solo", speaker: person(USER) });
    expect(await h.change.rulesWait(res, "bot-1", "t-member", ask, "k1")).toBe(false);
    const readOnly: Viewer = { principalId: MANAGER, orgAdmin: false, teams: [], disabled: false, botsReadOnly: true };
    expect(botLevel({ viewer: readOnly, ownerPrincipalId: OWNER, grants })).toBe("use");
    expect(atLeast("use", "edit")).toBe(false);
  });

  it("a request that cannot apply answers its error and opens no card", async () => {
    preview.mockReturnValue({ ok: false, code: "conflict", error: "old_text must match exactly once" });
    const h = harness({ speaker: person(USER) });
    expect(await h.change.rulesWait(res, "bot-1", "t-member", { action: "replace", oldText: "gone", text: "new" }, "k1")).toBe(true);
    expect(h.messages).toHaveLength(0);
    expect(h.json).toHaveBeenCalledWith(res, 409, { error: "old_text must match exactly once" });
    expect(h.updateRules).not.toHaveBeenCalled();
  });

  it("only the owner's own verified identity settles the card", async () => {
    const h = harness({ speaker: person(USER) });
    const waiting = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    const requestId = String(h.messages[0]!.card.requestId);
    // a co-manager, a stranger and no identity at all: refused, nothing settled
    for (const answerer of [MANAGER, pid(9), ""]) {
      expect(h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: answerer })).toBe(true);
      expect(h.json).toHaveBeenLastCalledWith(res, 403, { error: "Only the bot owner can answer this approval." });
    }
    expect(h.updateRules).not.toHaveBeenCalled();
    expect(h.messages[0]!.card.answered).toBeUndefined();
    h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER });
    await expect(waiting).resolves.toBe(true);
  });

  it("Cancel drops the change and writes nothing; the waiting call hears the decline", async () => {
    const h = harness({ speaker: person(USER) });
    const waiting = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    const requestId = String(h.messages[0]!.card.requestId);
    expect(h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "deny", answererPrincipalId: OWNER })).toBe(true);
    expect(h.updateRules).not.toHaveBeenCalled();
    expect(h.messages[0]!.card.answered).toBe("deny");
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ decision: "user-denied" }));
    await expect(waiting).resolves.toBe(true);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, expect.objectContaining({ ok: false, error: expect.stringContaining("declined") }));
  });

  it("a settled card settles once", async () => {
    const h = harness({ speaker: person(USER) });
    const waiting = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    const requestId = String(h.messages[0]!.card.requestId);
    expect(h.change.resolveRulesChange(res, { threadId: "t-owner", requestId: "r-x", behavior: "allow", answererPrincipalId: OWNER })).toBe(false);
    h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER });
    await expect(waiting).resolves.toBe(true);
    expect(h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER })).toBe(true);
    expect(h.updateRules).toHaveBeenCalledTimes(1);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, { ok: true, alreadySettled: true });
  });

  it("a write the rules refuse closes the card with a clear line and the waiting call hears the refusal", async () => {
    preview.mockReturnValue({ ok: true });
    const updateRules = vi.fn(() => ({ ok: false as const, code: "conflict", error: "old_text must match exactly once" }));
    const h = harness({ speaker: person(USER), updateRules });
    const waiting = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    const requestId = String(h.messages[0]!.card.requestId);
    expect(h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER })).toBe(true);
    expect(h.messages[0]!.card.dismissed).toBe(true);
    expect(h.messages[0]!.card.held).toContain("can no longer apply");
    expect(h.json).toHaveBeenLastCalledWith(res, 409, { error: "old_text must match exactly once" });
    await expect(waiting).resolves.toBe(true);
    expect(h.json).toHaveBeenLastCalledWith(res, 200, expect.objectContaining({ ok: false, error: "old_text must match exactly once" }));
  });

  it("a request sent again finds the same card, never a second one", async () => {
    const h = harness({ speaker: person(USER) });
    const first = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    const second = h.change.rulesWait(res, "bot-1", "t-member", ask, "k1");
    expect(h.messages).toHaveLength(1);
    const requestId = String(h.messages[0]!.card.requestId);
    h.change.resolveRulesChange(res, { threadId: "t-owner", requestId, behavior: "allow", answererPrincipalId: OWNER });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(h.updateRules).toHaveBeenCalledTimes(1);
  });

  it("the card copy names the action and what Confirm does, in the owner's language", () => {
    expect(rulesChangeCardCopy({ action: "remove", oldText: "one rule", requestedByName: "Sam", botName: "Ada", language: "en" }).detail).toContain("Remove: one rule");
    expect(rulesChangeCardCopy({ ...ask, set: "Travel", requestedByName: "Sam", botName: "Ada", language: "en" }).detail).toContain("Rule set: Travel");
    const fr = rulesChangeCardCopy({ ...ask, requestedByName: "Sam", botName: "Ada", language: "fr" });
    expect(fr.title).toBe("Changer les règles de ce bot ?");
    expect(fr.detail).toContain("Ajouter la règle");
  });
});