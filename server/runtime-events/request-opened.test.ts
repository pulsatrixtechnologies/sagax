// A refusal Sagax makes itself (a person's saved rule) is marked so the bus
// can publish it as the rule's, whichever driver asked. A person's own
// decline never goes through this mark.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { CustomRule } from "../../shared/custom-rules.ts";
import { handleRequestOpened } from "./request-opened.ts";

const savedRule: CustomRule = {
  id: "rule-cw",
  ownerId: "person-1",
  botId: null,
  when: "ne jamais écrire dans ConnectWise",
  behavior: "deny",
  riskScope: [],
  enabled: true,
  products: ["connectwise"],
  createdAt: 1,
  updatedAt: 1,
};

describe("a request Sagax refuses by a person's rule", () => {
  it("marks the denial as the rule's, for whichever driver asked", () => {
    const seen: unknown[] = [];
    const respondToRequest = async (threadId: string, requestId: string, decision: unknown) => {
      seen.push({ threadId, requestId, decision });
      return "answered" as const;
    };
    const known: Record<string, unknown> = {
      readAndDraft: { answers: () => false },
      heavyExpertFence: undefined,
      isUnattended: () => false,
      turnRoutineLineage: { has: () => false },
      turnSpeakerPrincipals: { get: () => undefined },
      agentCardGuard: { opened: () => null },
      cloudGuestDriven: () => false,
      botmailConfined: () => false,
      approvalModeForTurn: () => "ask",
      isInternalTurn: () => false,
      fullAccessDecision: () => ({ acts: false }),
      takeEmailSendPass: () => null,
      takeXPostPass: () => false,
      safetyPrincipal: () => undefined,
      memberOwnedInOrg: () => false,
      ownEnvironmentRequest: () => false,
      foreignMcpServerNames: () => [],
      sagaxInternalTool: () => null,
      remoteSessionToolCall: () => null,
      hostComputerExecCommand: () => undefined,
      foreignToolSpelling: () => false,
      perspicaxMcp: undefined,
      destinationOfCall: () => null,
      approvalOwnerId: () => "person-1",
      effectiveBotOwner: () => "person-1",
      mountedDestinationOf: () => null,
      ownComputerChoiceRequest: () => false,
      runCommandOf: () => undefined,
      builtinAgentToolName: () => null,
      store: { isConfidentialThread: () => false },
      registry: { get: () => ({ adapter: { respondToRequest } }) },
      reportBackgroundError: () => undefined,
      DATA_DIR: mkdtempSync(join(tmpdir(), "rule-denial-")),
      customRules: { rulesOf: () => [savedRule] },
      ruleProductsOf: () => ({ products: [{ id: "connectwise", name: "ConnectWise" }] }),
      turnStartFor: () => "person",
    };
    const host = new Proxy(known, {
      get(target, key, receiver) {
        if (typeof key === "symbol" || key in target) return Reflect.get(target, key, receiver);
        throw new Error(`unexpected host.${String(key)}`);
      },
    });
    const asker = { id: "bot-1", name: "Nimbus", modelSelection: { instanceId: "inst-1" } };
    handleRequestOpened({
      type: "request.opened",
      requestType: "permission",
      threadId: "thread-rule",
      requestId: "req-rule",
      providerInstanceId: "inst-1",
      tool: "mcp__connectwise__update_ticket",
      mcpTool: "mcp__connectwise__update_ticket",
      input: "{}",
      summary: "Update the ticket",
    }, { bot: asker, pushMessage: () => undefined }, host);
    expect(seen).toEqual([{
      threadId: "thread-rule",
      requestId: "req-rule",
      decision: { behavior: "deny", message: "Refused by the person's rule.", source: "auto" },
    }]);
  });
});
