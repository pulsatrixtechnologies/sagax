import { afterEach, describe, expect, it, vi } from "vitest";

import { setOrgApprovalPolicySource } from "../rules/custom-rules-org.ts";

// the act service is built from its deps: capture them to reach postCard
const captured: { deps?: any } = {};
vi.mock("../bots/bot-act.ts", () => ({ createBotActService: (deps: any) => { captured.deps = deps; return {}; } }));

import { createBotActs } from "./botActs.ts";
import { createConfidentialPerspicaxRefusal } from "./confidentialPerspicaxRefusal.ts";
import { createConfirmHeldCard } from "./confirmHeldCard.ts";
import { createRequestCwAction } from "./requestCwAction.ts";
import { createSettleProposalByRule } from "./settleProposalByRule.ts";
import { createWriteWorkerTurn } from "./writeWorkerTurn.ts";

afterEach(() => setOrgApprovalPolicySource(null));

const bot = { id: "bot1", name: "Osprey", color: "#123456", host: undefined };
const rule = { tool: "demo:tool", scope: { kind: "demo" }, description: "Demo rule" };

/** A host whose store records the cards a builder appends. */
function fixture(extra: Record<string, unknown> = {}) {
  const cards: any[] = [];
  const store = {
    bot: () => bot,
    botByThread: () => bot,
    groupByThread: () => undefined,
    isConfidentialThread: () => true,
    appendMessage: (_thread: string, message: any) => { const row = { id: `m${cards.length}`, ...message }; cards.push(row); return row; },
    messagesFor: () => cards,
    patchMessage: (_thread: string, id: string, patch: any) => { const row = cards.find((card) => card.id === id); if (row) Object.assign(row, patch); },
    setTaskActivity: () => undefined,
  };
  const host: Record<string, any> = {
    store, DATA_DIR: "/nowhere", appendDecision: () => undefined, notify: () => undefined,
    deliverableNotification: () => ({}), keptCardRule: () => undefined, autoAnswerStepUp: () => [], randomUUID: () => "id-1",
    ...extra,
  };
  return { host, cards };
}

// each builder: the card it posts, read for its ownerRule
const BUILDERS: Array<{ name: string; ownerRule: (switchOn: boolean) => Promise<unknown> }> = [
  {
    name: "confirmHeldCard (a held action)",
    ownerRule: async () => {
      const { host, cards } = fixture();
      void createConfirmHeldCard(() => host)({ threadId: "t1", botId: "bot1", tool: "demo", summary: "Do a thing" });
      return cards[0]?.card.ownerRule;
    },
  },
  {
    name: "requestCwAction (a ConnectWise widget write)",
    ownerRule: async () => {
      const { host, cards } = fixture({
        parseCwAction: (await import("../../shared/cw-widgets/actions.ts")).parseCwAction,
        serverApprovalWords: (await import("../approvals/approval-words.ts")).serverApprovalWords,
        languageOfRequest: () => "en", approvalOwnerId: () => "u1", approvalHostOf: () => ({ kind: "fleet" }),
        cwActionActor: () => ({ id: "u1" }), approvalCallerUserId: () => "u1", actorPrincipalId: () => "u1",
        routeThreadId: () => undefined, botForThread: () => bot, declaredToolProduct: () => undefined,
        cwWidgetRule: () => undefined, CW_WIDGET_RULE_TOOL: "cw:widget", ownerApprovals: { rulesOf: () => [] },
        IDENTITY: { kind: "solo" }, channelViewerId: () => "u1",
      });
      const out = await createRequestCwAction(() => host)({}, "t1", { action: { kind: "ticket.note", ticketId: 7, text: "hello" } });
      expect(out.status).toBe(201);
      expect(cards[0], "asked from no confined turn's words").not.toHaveProperty("confinedTurn");
      // a record a confined turn drew (server/index-leaves/botmailConfined.ts): the card of its change is one of its asks
      cards.push({ id: "drawn", role: "bot", kind: "text", text: "Ticket 48213 is late, ticket 7 is not.", confinedTurn: true });
      cards.push({ id: "own", role: "bot", kind: "text", text: "Ticket 482 is done." });
      const ask = async (ticketId: number) => {
        await createRequestCwAction(() => host)({}, "t1", { action: { kind: "ticket.note", ticketId, text: "hello" } });
        return cards.at(-1).confinedTurn;
      };
      expect([await ask(48213), await ask(7), await ask(482)]).toEqual(["shown", "shown", undefined]);
      return cards[0]?.card.ownerRule;
    },
  },
  {
    name: "botActs (a bot act's card)",
    ownerRule: async () => {
      const { host, cards } = fixture({ sharedComputersEnabled: () => false, cfg: {}, IDENTITY: { kind: "solo" }, STEP_UP_CLASSES: [], ruleCoversExactScope: () => false });
      createBotActs(() => host)();
      captured.deps.postCard({ threadId: "t1", botId: "bot1", botName: "Osprey", botColor: "#123456", requestId: "r1", summary: "Change a setting", target: { kind: "route", method: "PATCH", path: "/api/bots/bot1" }, rule });
      return cards[0]?.card.ownerRule;
    },
  },
  {
    name: "writeWorkerTurn (a worker on the person's computer asks)",
    ownerRule: async () => {
      const { host, cards } = fixture({
        registeredWorkers: [{ deviceId: "dev1", userId: "u1" }], machineApprovals: new Map(),
        readWorkerTurn: () => ({ botId: "bot1", threadId: "t1" }), keptCardRule: () => undefined,
      });
      const out = createWriteWorkerTurn(() => host)({ deviceId: "dev1", userId: "u1", messageId: "turn1", body: { kind: "approval", requestId: "req-1", tool: "shell", summary: "Run it" } });
      expect(out.status).toBe(200);
      return cards[0]?.card.ownerRule;
    },
  },
  {
    name: "settleProposalByRule (a proposal's card)",
    ownerRule: async () => {
      const { host, cards } = fixture({ proposalRuleCandidate: () => ({ ...rule, classes: [] }) });
      cards.push({ id: "m-proposal", card: { requestId: "r1", tool: "act", subtitle: "Proposal" } });
      createSettleProposalByRule(() => host)(bot, "t1", { requestId: "r1", messageId: "m-proposal" }, () => ({ claimed: true }));
      return cards[0]?.card.ownerRule;
    },
  },
  {
    name: "confidentialPerspicaxRefusal (a confidential write)",
    ownerRule: async () => {
      const { host, cards } = fixture({
        pendingConfidentialMemory: new Map(), cfg: { language: "en" }, confidentialMemoryPasses: { take: () => false },
      });
      const out = createConfidentialPerspicaxRefusal(() => host)({ threadId: "t1", botId: "bot1" }, "mcp__Demo__send", { to: "x" }, () => "confirm", "demo");
      expect(typeof out).toBe("string");
      return cards[0]?.card.ownerRule;
    },
  },
];

// [M-20261204-039] one verdict for every builder: outside the person's own
// sandbox, with the organization's switch off, no card offers Always allow
describe("every card builder reads the one Always allow verdict", () => {
  it.each(BUILDERS)("$name offers Always allow with the switch on, and none with it off", async ({ ownerRule }) => {
    setOrgApprovalPolicySource(() => ({ alwaysAllow: true }));
    expect(await ownerRule(true), "switch on: what it offered before").toBeTruthy();
    setOrgApprovalPolicySource(() => ({ alwaysAllow: false }));
    expect(await ownerRule(false), "switch off: none").toBeUndefined();
  });
});

it("replaces only dead sleep return cards, leaving native tool approvals and live groups open", async () => {
  const { host, cards } = fixture();
  const { settleSafetyHold } = await import("../safety/safety-review.ts");
  const ask = createConfirmHeldCard(() => host);
  const request = { threadId: "t1", botId: bot.id, tool: "mcp__sagax-desktop__write_file", summary: "Return reports", once: true, lidReturn: true };
  cards.push({ id: "native", card: { tool: request.tool, heldCode: "approval.held.native", requestId: "ordinary" } });
  cards.push({ id: "dead", card: { lidReturn: true, requestId: "old" } });
  const first = ask(request);
  const second = ask(request);
  try {
    expect(cards[0].card.dismissed).toBeUndefined();
    expect(cards[1].card).toMatchObject({ dismissed: true, expired: true, options: [] });
    expect(cards[2].card.dismissed).toBeUndefined();
    expect(cards[3].card.dismissed).toBeUndefined();
  } finally {
    for (const row of cards.slice(2)) settleSafetyHold(row.card.requestId, "deny");
    await Promise.all([first, second]);
  }
});
