// The card of an answer that a text asked for is not a card another text can answer: the person does, in the app.
import { expect, it } from "vitest";

import { createPrimaryApprovals } from "../approvals/primary-approvals.ts";
import { createIndexPrimaryApprovals } from "./primaryApprovals.ts";

it("aims at a bot's card, never at the card of such an answer", () => {
  const cards = [["r-1", "Quill", "mcp__box__run_command", 1_000], ["r-2", "Nimbus", "agents__sagax_approvals", 5_000]] as const;
  const host = {
    createPrimaryApprovals, isPrincipalId: () => true, IDENTITY: { kind: "perspicax" }, outbound: { primaryPending: () => [] },
    primaryTurnGate: (_bot: string, _thread: string, _generation: string, purpose?: string) => purpose === "aim"
      ? { botId: "main", botName: "Nimbus", person: "pr_ada", message: { id: "m-1", text: "Yes, approve it.", at: 100_000 }, actor: { kind: "operator" } }
      : { status: 403, code: "unproven_line", error: "" },
    primaryListAuth: () => ({}), primaryAnswerable: () => true, alwaysDenyOffered: () => false,
    inboxPending: () => cards.map(([requestId, botName, , at]) => ({ threadId: "t-1", requestId, botId: botName, botName, at, kind: "permission" })),
    store: { messagesFor: () => cards.map(([requestId, , tool]) => ({ card: { requestId, tool, title: "Approval needed" } })), taskByThread: () => undefined, isConfidentialThread: () => false },
    securityKeys: { required: () => [] }, credentialVault: { pendingPurchases: () => [] },
  };
  const service = createIndexPrimaryApprovals(() => host)();
  expect(service.aim({ args: { action: "answer", decision: "allow", quote: "Yes, approve it." }, botId: "main", threadId: "t-main", generation: "g-1" })).toMatchObject({ card: { requestId: "r-1" } });
});
