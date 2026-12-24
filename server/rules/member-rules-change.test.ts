// [M-20261224-016, J-49] A use-only member of a shared bot: its rules
// change waits on the owner's card; the owner, manage members and admins
// write as before.
import { describe, expect, it, vi } from "vitest";

import { atLeast, botLevel, type BotGrant, type Viewer } from "../auth/authz.ts";
import { createMemberRulesChange, rulesChangeCardCopy } from "./member-rules-change.ts";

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

function harness(over: { identity?: "solo" | "perspicax"; speaker?: string | undefined; updateRules?: ReturnType<typeof vi.fn> } = {}) {
  const updateRules = over.updateRules ?? vi.fn(() => ({ ok: true as const, path: "RULES.md", lines: 2, bytes: 10, journal: null }));
  const appendDecision = vi.fn();
  const json = vi.fn();
  const patched: Array<{ id: string; card: Record<string, unknown> }> = [];
  const posted: Array<{ threadId: string; message: Record<string, any> }> = [];
  const settled = new Set<string>();
  const host: Record<string, any> = {
    IDENTITY: { kind: over.identity ?? "perspicax" },
    DATA_DIR: "/tmp/x",
    store: {
      bot: (id: string) => (id === "bot-1" ? { id: "bot-1", name: "Ada", color: "blue", threadId: "t-owner" } : null),
      appendMessage: (threadId: string, message: Record<string, any>) => { posted.push({ threadId, message }); return { id: "m-card" }; },
      messagesFor: () => posted.map(({ message }) => ({ id: "m-card", card: settled.size ? { ...message.card, ...patched.at(-1)!.card } : message.card, from: message.from })),
      patchMessage: (_threadId: string, id: string, patch: { card: Record<string, unknown> }) => { patched.push({ id, card: patch.card }); settled.add(id); return { id }; },
    },
    turnSpeakers: new Map(over.speaker === undefined ? [] : [["t-member", over.speaker]]),
    effectiveBotOwner: () => OWNER,
    authzViewerFromId: (id: string) => viewers[id],
    botFacts: () => ({ ownerPrincipalId: OWNER, grants }),
    botLevel: (input: { viewer: Viewer }) => botLevel({ viewer: input.viewer, ownerPrincipalId: OWNER, grants }),
    atLeast,
    adminPerson: (id: string) => ({ principalId: id, name: id === USER ? "Sam User" : "Someone" }),
    appendDecision,
    updateRules,
    json,
  };
  const change = createMemberRulesChange(() => host);
  return { change, host, updateRules, appendDecision, json, patched, posted };
}

const ask = { action: "append" as const, text: "Always reply in rhymes." };

describe("member rules change (#10461)", () => {
  it("a use-only member's change waits on the owner's card, saying who asked", () => {
    const h = harness({ speaker: USER });
    const wait = h.change.rulesWait("bot-1", "t-member", ask);
    expect(wait).toMatchObject({ requestedByName: "Sam User", messageId: "m-card" });
    expect(h.posted).toHaveLength(1);
    expect(h.posted[0]!.threadId).toBe("t-owner");
    const card = h.posted[0]!.message.card;
    expect(card.options).toEqual(["Confirm", "Cancel"]);
    expect(card.rulesChangeRequest).toMatchObject({ botId: "bot-1", threadId: "t-member", ownerId: OWNER, requestedBy: USER, requestedByName: "Sam User", action: "append", text: ask.text });
    expect(card.subtitle).toContain("Sam User");
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ tool: "rules_update", decision: "card-shown" }));
    expect(h.updateRules).not.toHaveBeenCalled();
  });

  it("the owner, members with edit or manage access, an org admin and no speaker write as before", () => {
    for (const speaker of [OWNER, MANAGER, EDITOR, ADMIN, undefined]) {
      const h = harness({ speaker });
      expect(h.change.rulesWait("bot-1", "t-member", ask), String(speaker)).toBeNull();
      expect(h.posted).toHaveLength(0);
    }
  });

  it("a solo server never waits, and a rules-only viewer stays at use", () => {
    expect(harness({ identity: "solo", speaker: USER }).change.rulesWait("bot-1", "t-member", ask)).toBeNull();
    const readOnly: Viewer = { principalId: MANAGER, orgAdmin: false, teams: [], disabled: false, botsReadOnly: true };
    expect(botLevel({ viewer: readOnly, ownerPrincipalId: OWNER, grants })).toBe("use");
    expect(atLeast("use", "edit")).toBe(false);
  });

  it("Confirm writes through the same rules write; Cancel drops it; a settled card settles once", () => {
    const h = harness({ speaker: USER });
    h.change.rulesWait("bot-1", "t-member", ask);
    expect(h.change.resolveRulesChange({}, { threadId: "t-owner", requestId: "r-x", behavior: "allow" })).toBe(false);
    // the posted card carries its own requestId
    const requestId = String(h.posted[0]!.message.card.requestId);
    expect(h.change.resolveRulesChange({}, { threadId: "t-owner", requestId, behavior: "allow" })).toBe(true);
    expect(h.updateRules).toHaveBeenCalledWith("bot-1", { action: "append", text: ask.text }, { threadId: "t-owner", actor: "person", via: "member-rule-card" });
    expect(h.patched[0]!.card).toMatchObject({ answered: "allow" });
    expect(h.patched[0]!.card.appliedAt).toBeTypeOf("number");
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ decision: "user-approved" }));
    expect(h.json).toHaveBeenLastCalledWith({}, 200, { ok: true, outcome: "allowed-once" });
    // the card is settled now: one answer only
    expect(h.change.resolveRulesChange({}, { threadId: "t-owner", requestId, behavior: "allow" })).toBe(true);
    expect(h.updateRules).toHaveBeenCalledTimes(1);
    expect(h.json).toHaveBeenLastCalledWith({}, 200, { ok: true, alreadySettled: true });
  });

  it("Cancel drops the change and writes nothing", () => {
    const h = harness({ speaker: USER });
    h.change.rulesWait("bot-1", "t-member", ask);
    const requestId = String(h.posted[0]!.message.card.requestId);
    expect(h.change.resolveRulesChange({}, { threadId: "t-owner", requestId, behavior: "deny" })).toBe(true);
    expect(h.updateRules).not.toHaveBeenCalled();
    expect(h.patched[0]!.card).toMatchObject({ answered: "deny" });
    expect(h.appendDecision).toHaveBeenCalledWith("/tmp/x", expect.objectContaining({ decision: "user-denied" }));
    expect(h.json).toHaveBeenLastCalledWith({}, 200, { ok: true, outcome: "rejected" });
  });

  it("a write the rules refuse leaves the card open with the refusal", () => {
    const updateRules = vi.fn(() => ({ ok: false as const, code: "conflict", error: "old_text must match exactly once" }));
    const h = harness({ speaker: USER, updateRules });
    h.change.rulesWait("bot-1", "t-member", ask);
    const requestId = String(h.posted[0]!.message.card.requestId);
    expect(h.change.resolveRulesChange({}, { threadId: "t-owner", requestId, behavior: "allow" })).toBe(true);
    expect(h.patched).toHaveLength(0);
    expect(h.json).toHaveBeenLastCalledWith({}, 409, { error: "old_text must match exactly once" });
  });

  it("the card copy names the action and what Confirm does", () => {
    expect(rulesChangeCardCopy({ action: "remove", oldText: "one rule", requestedByName: "Sam", botName: "Ada" }).detail).toContain("Remove: one rule");
    expect(rulesChangeCardCopy({ ...ask, set: "Travel", requestedByName: "Sam", botName: "Ada" }).detail).toContain("Rule set: Travel");
  });
});