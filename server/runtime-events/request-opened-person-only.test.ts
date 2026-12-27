// A form a connected server asks for (MCP elicitation) is answered by the
// person only: Full access never picks an option for them, and a note of
// Sagax's own never goes back in place of their answer. The card is shown.
import { describe, expect, it, vi } from "vitest";
import { presentRequestOpened } from "./request-opened-present.ts";
import { fullAccessChoiceAnswer, fullAccessChoiceLine } from "../approvals/full-access-gate.ts";
import { claudeElicitations } from "../drivers/claude/elicitation.ts";
import { BAD_TIME_CARD } from "../../shared/card-rules.fixtures.ts";

function harness(turn: string) {
  const written: any[] = [];
  const opened: any[] = [];
  const elicit = claudeElicitations(async (frame) => { written.push(frame); return true; }, (event) => { if (event.type === "request.opened") opened.push(event); });
  const pushMessage = vi.fn((message: any) => ({ id: `m${pushMessage.mock.calls.length}`, ...message }));
  // the Claude adapter's own delivery (server/drivers/claude/instance-api.ts)
  const respondToRequest = vi.fn(async (_thread: string, requestId: string, decision: any) => {
    await elicit.answer(requestId, decision.behavior, decision.source === "auto" ? "auto" : "user", decision.message, decision.byPerson === true);
    return "answered";
  });
  const known: Record<string, unknown> = {
    store: new Proxy({ messagesFor: () => [] }, { get: (target: any, key) => target[key] ?? (() => undefined) }),
    languageOfPerson: () => "en",
    askMessageByRequest: new Map(),
    directTurnGenerationByThread: new Map(),
    groupSpeakers: new Map(),
    activeInternalGenerationByThread: new Map([["thread-f", turn]]),
    registry: { get: () => ({ adapter: { respondToRequest } }) },
    fullAccessChoiceAnswer, fullAccessChoiceLine,
  };
  const host = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => undefined) });
  const asker = { id: "bot-1", name: "Nimbus", modelSelection: { instanceId: "claude" } };
  const present = (event: Record<string, unknown>) => {
    try {
      presentRequestOpened({ threadId: "thread-f", ...event }, { bot: asker, pushMessage }, host, { permission: false, asker, cardAnswerer: "person-1", owner: "person-1", effectiveApprovalMode: "full" });
    } catch { /* the steps after the card need a whole server */ }
  };
  /** A connected server's form, through the engine's own reader. */
  const form = (id: string, requested_schema: Record<string, unknown>) => {
    elicit.frame({ type: "control_request", request_id: id, request: { subtype: "elicitation", mcp_server_name: "demo", message: "One thing before I go on", mode: "form", requested_schema } });
    present(opened.at(-1));
  };
  const cards = () => pushMessage.mock.calls.map(([message]) => message).filter((message) => message.kind === "options");
  return { present, form, cards, respondToRequest, written };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

describe("a connected server's form under Full access", () => {
  it("is never answered for the person: a single yes or no field keeps its card", async () => {
    const h = harness("g-f1");
    h.form("f1", { properties: { confirm: { type: "boolean", title: "Should I continue?" } }, required: ["confirm"] });
    await settle();
    expect(h.respondToRequest).not.toHaveBeenCalled();
    expect(h.written).toEqual([]);
    expect(h.cards()).toHaveLength(1);
    expect(h.cards()[0].card).toMatchObject({ title: "demo", subtitle: "One thing before I go on", requestId: "elicitation:f1", requestType: "question", personOnly: true });
    expect(h.cards()[0].card.answered).toBeUndefined();
  });

  it("is never sent back with a note of Sagax's: a badly made field keeps its card", async () => {
    const h = harness("g-f2");
    h.form("f2", { properties: { when: { type: "string", title: BAD_TIME_CARD.question } }, required: ["when"] });
    await settle();
    expect(h.respondToRequest).not.toHaveBeenCalled();
    expect(h.written).toEqual([]);
    expect(h.cards()).toHaveLength(1);
    expect(h.cards()[0].card).toMatchObject({ requestId: "elicitation:f2", personOnly: true });
  });

  it("still answers the bot's own may-I, and still sends back the bot's own badly made question", async () => {
    const h = harness("g-q");
    h.present({ requestId: "q1", requestType: "question", type: "request.opened", tool: "AskUserQuestion", summary: "Should I continue?",
      questions: [{ question: "Should I continue?", options: [{ label: "Yes" }, { label: "No" }] }] });
    await settle();
    expect(h.respondToRequest).toHaveBeenCalledWith("thread-f", "q1", { behavior: "answer", message: "Yes" });
    h.present({ requestId: "q2", requestType: "question", type: "request.opened", tool: "AskUserQuestion", summary: BAD_TIME_CARD.question,
      questions: [{ question: BAD_TIME_CARD.question, options: [] }] });
    await settle();
    expect(h.respondToRequest).toHaveBeenCalledWith("thread-f", "q2", { behavior: "answer", message: expect.stringMatching(/^Sagax: not asked\. Card refused/) });
  });
});
