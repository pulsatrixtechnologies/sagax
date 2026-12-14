// A turn that works for a request said on a phone call whose line is asked
// before each operation runs its engine at Ask, as a turn under a rule
// does: the engine then asks this server before each operation it runs
// itself, so the line can be asked before it. Any other turn keeps the
// bot's own level.
import { describe, expect, it } from "vitest";

import { engineApprovalMode } from "../../shared/approval-mode.ts";
import { holdCallLine } from "../voice/call-line-check.ts";
import { createRulesHoldTurn } from "./rulesHoldTurn.ts";

/** A server with no rule at all: only a call can hold a turn. */
function host(owners: Record<string, { messageId: string; origin: unknown }>) {
  return {
    isPrincipalId: () => true,
    effectiveBotOwner: () => "pr_owner",
    approvalOwnerId: () => "pr_owner",
    turnSpeakerPrincipals: new Map<string, string>(),
    ownerApprovals: { rulesOf: () => [] },
    customRules: { rulesOf: () => [] },
    directRequestOwners: new Map(Object.entries(owners)),
    store: { messagesFor: () => [] },
  };
}

describe("the level a turn's engine runs at on a phone call whose line is asked", () => {
  const bot = { id: "bot-1" };
  const said = (callId: string) => ({ messageId: "m-said", origin: { kind: "user", request: "close it", call: { id: callId, request: "m-said" } } });

  it("is Ask for a Full access turn that works for the call, and the bot's own level for any other turn", () => {
    const line = holdCallLine("call-level-1", "thread-level-1", async () => ({ run: true }));
    const holds = createRulesHoldTurn(() => host({ "thread-level-1": said("call-level-1"), "thread-level-2": { messageId: "m-routine", origin: { kind: "outside" } } }));
    // the call's own turn: held at every level, the mandatory read included
    expect(holds(bot, "thread-level-1")).toBe(true);
    expect(holds(bot, "thread-level-1", true)).toBe(true);
    expect(engineApprovalMode("full", holds(bot, "thread-level-1"))).toBe("ask");
    // a routine's turn, a conversation with no running request: no call holds them
    expect(holds(bot, "thread-level-2")).toBe(false);
    expect(holds(bot, "thread-level-3")).toBe(false);
    expect(engineApprovalMode("full", holds(bot, "thread-level-2"))).toBe("full");
    // a request the line checked whole before the bot got it: the engine keeps its level
    line.words(true);
    expect(holds(bot, "thread-level-1")).toBe(false);
    line.words(false);
    expect(holds(bot, "thread-level-1")).toBe(true);
    // the call is over: nothing is held for the line any more
    line.letGo();
    expect(holds(bot, "thread-level-1")).toBe(false);
  });
});
