// On a phone call whose line checks before an operation, an answer this
// server would give by itself to a turn that works for a request said on
// that call waits on the line: let run, it is given as before; kept, the
// operation is refused and never run unchecked. Any other turn of the same
// conversation (a routine, a typed message) is answered as with no call.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { readDecisions } from "../decision-log.ts";
import { CALL_LINE_REFUSAL, holdCallLine, type LineOperation } from "../voice/call-line-check.ts";
import { reviewCustomRules } from "../rules/custom-rules-review.ts";
import { handleRequestOpened } from "./request-opened.ts";
import { presentRequestOpened } from "./request-opened-present.ts";

const DATA_DIR = mkdtempSync(join(tmpdir(), "call-line-"));
afterAll(() => rmSync(DATA_DIR, { recursive: true, force: true }));

/** `said`: the call and the line of the person the conversation's running turn answers; absent, a turn nothing on a call started (a routine). */
function harness(threadId: string, source = "full-access", said?: { id: string; request: string }) {
  const pushMessage = vi.fn((message: any) => ({ id: `m${pushMessage.mock.calls.length}`, ...message }));
  const respondToRequest = vi.fn(async () => "allowed-once");
  const noteAutoApproval = vi.fn();
  const known: Record<string, unknown> = {
    store: new Proxy({ messagesFor: () => [] }, { get: (target: any, key) => target[key] ?? (() => undefined) }),
    directTurnGenerationByThread: new Map([[threadId, "g-1"]]),
    directRequestOwners: new Map([[threadId, { messageId: said?.request ?? "m-routine", origin: said ? { kind: "user", request: "close it", call: said } : { kind: "outside" } }]]),
    groupSpeakers: new Map(),
    registry: { get: () => ({ adapter: { respondToRequest } }) },
    shouldIgnoreProviderEvent: () => false,
    watchdog: { setWaitingOnHuman: () => undefined },
    noteAutoApproval,
    DATA_DIR,
  };
  const host = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => undefined) });
  const asker = { id: "bot-1", name: "Nimbus", modelSelection: { instanceId: "engine" } };
  const open = (requestId: string, tool = "mcp__tickets__close_ticket") => presentRequestOpened(
    { type: "request.opened", requestType: "permission", threadId, requestId, tool, input: JSON.stringify({ id: 4521 }), summary: "Close ticket 4521" },
    { bot: asker, pushMessage }, host,
    { permission: true, asker, cardAnswerer: "person-1", verdict: { approve: `approved ${tool}`, source } },
  );
  const answers = () => respondToRequest.mock.calls.map((call) => (call as unknown[])[2]);
  const rows = () => pushMessage.mock.calls.map(([message]) => message.tool?.name as string);
  return { open, answers, rows, noteAutoApproval };
}

const settle = () => new Promise((done) => setTimeout(done, 5));

describe("an automatic answer on a phone call whose line checks before an operation", () => {
  it("waits on the line, and is given as before once the line lets the operation run", async () => {
    const h = harness("thread-line-1", "full-access", { id: "call-1", request: "m-said-1" });
    const shown: LineOperation[] = [];
    let answer!: (run: boolean) => void;
    const line = holdCallLine("call-1", "thread-line-1", (operation) => new Promise((resolve) => { shown.push(operation); answer = (run) => resolve({ run }); }));
    h.open("r-1");
    await settle();
    // the line was shown what is about to run with the request it belongs to, and nothing was answered meanwhile
    expect(shown).toEqual([{ kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket 4521", request: "m-said-1" }]);
    expect(h.answers()).toEqual([]);
    answer(true);
    await settle();
    expect(h.answers()).toEqual([{ behavior: "allow" }]);
    expect(h.noteAutoApproval).toHaveBeenCalledTimes(1);
    expect(h.rows()).toEqual([]);
    line.letGo();
  });

  it("refuses the operation the line kept: it is never run unchecked, and the conversation says so", async () => {
    const h = harness("thread-line-2", "full-access", { id: "call-2", request: "m-said-2" });
    const line = holdCallLine("call-2", "thread-line-2", async () => ({ run: false }));
    h.open("r-2");
    await settle();
    expect(h.answers()).toEqual([{ behavior: "deny", message: CALL_LINE_REFUSAL, source: "auto" }]);
    expect(h.noteAutoApproval).not.toHaveBeenCalled();
    expect(h.rows()).toEqual(["Not run: Close ticket 4521 (the phone line did not confirm the caller)."]);
    await expect.poll(() => readDecisions(DATA_DIR, 10).filter((row) => row.requestId === "r-2").map((row) => [row.decision, row.source])).toEqual([["auto-denied", "call-line"]]);
    line.letGo();
  });

  // Changed with the second review of this lot: this case used to expect
  // that nothing was asked for what this server answers at every level (its
  // own tools) and nothing once the call was over. Handing work to another
  // bot or changing one of the bot's own things is an action of the call's
  // request, so the line is asked for it whatever answers the app card; and
  // once the line is gone, an operation of a request it never confirmed the
  // person for is refused, not run unchecked.
  it("asks the line for this server's own tools too, and once the call is over refuses what the line never confirmed", async () => {
    const shown: LineOperation[] = [];
    const line = holdCallLine("call-3", "thread-line-3", async (operation) => { shown.push(operation); return { run: false }; });
    const own = harness("thread-line-3", "sagax-internal", { id: "call-3", request: "m-said-3" });
    own.open("r-3", "mcp__agents__delegate_bot");
    await settle();
    expect(shown.map((operation) => [operation.kind, operation.name, operation.request])).toEqual([["act", "mcp__agents__delegate_bot", "m-said-3"]]);
    expect(own.answers()).toEqual([{ behavior: "deny", message: CALL_LINE_REFUSAL, source: "auto" }]);
    line.letGo();
    const after = harness("thread-line-3", "full-access", { id: "call-3", request: "m-said-3" });
    after.open("r-4");
    await settle();
    expect(after.answers()).toEqual([{ behavior: "deny", message: CALL_LINE_REFUSAL, source: "auto" }]);
    expect(shown).toHaveLength(1);
  });

  it("answers a routine's turn in the same conversation at once during the call: the line is not asked for it", async () => {
    const hold = vi.fn(async () => ({ run: false }));
    const line = holdCallLine("call-5", "thread-line-5", hold);
    const routine = harness("thread-line-5");
    routine.open("r-6");
    await settle();
    expect(routine.answers()).toEqual([{ behavior: "allow" }]);
    expect(hold).not.toHaveBeenCalled();
    line.letGo();
  });

  it("a conversation with no such call is answered at once, as before", async () => {
    const hold = vi.fn(async () => ({ run: false }));
    const line = holdCallLine("call-other", "thread-other", hold);
    // a request said on a call in the app, which no phone line holds
    const h = harness("thread-line-4", "full-access", { id: "call-in-app", request: "m-said-4" });
    h.open("r-5");
    await settle();
    expect(h.answers()).toEqual([{ behavior: "allow" }]);
    expect(hold).not.toHaveBeenCalled();
    line.letGo();
  });
});

// The whole request step (request-opened.ts), at the bot's own Ask: a read
// the engine runs unasked there is asked for on a call's turn only so the
// line sees it first (drivers/claude/turn-spawn.ts launchFolderRead). It is
// answered as at Ask, with no card, once the line lets it run; any other
// read of the same turn, or the same read of a turn the call did not start,
// is the card it always was.
function wholeHarness(threadId: string, said?: { id: string; request: string }) {
  const pushMessage = vi.fn((message: any) => ({ id: `m${pushMessage.mock.calls.length}`, ...message }));
  const respondToRequest = vi.fn(async () => "allowed-once");
  const known: Record<string, unknown> = {
    store: new Proxy({ messagesFor: () => [] }, { get: (target: any, key) => target[key] ?? (() => undefined) }),
    directTurnGenerationByThread: new Map([[threadId, "g-1"]]),
    directRequestOwners: new Map([[threadId, { messageId: said?.request ?? "m-routine", origin: said ? { kind: "user", request: "read my notes", call: said } : { kind: "outside" } }]]),
    groupSpeakers: new Map(),
    registry: { get: () => ({ adapter: { respondToRequest } }) },
    shouldIgnoreProviderEvent: () => false,
    watchdog: { setWaitingOnHuman: () => undefined },
    readAndDraft: { answers: () => false },
    heavyExpertFence: undefined,
    agentCardGuard: { opened: () => null },
    turnRoutineLineage: new Map(),
    turnSpeakerPrincipals: new Map(),
    approvalModeForTurn: () => "ask",
    fullAccessDecision: () => ({ acts: false }),
    takeEmailSendPass: () => null,
    foreignMcpServerNames: () => [],
    sagaxInternalTool: () => null,
    perspicaxMcp: undefined,
    reachMeTeams: undefined,
    autoAnswerStepUp: () => [],
    approvalOwnerId: () => "person-1",
    effectiveBotOwner: () => "person-1",
    ownerModeLineageFor: () => "owner",
    mountedDestinationOf: () => null,
    cfg: {},
    customRules: { rulesOf: () => [] },
    ownerApprovals: { rulesOf: () => [] },
    cwActionPasses: { take: () => null },
    nativeReviewNoticed: new Set(),
    askMessageByRequest: new Map(),
    sessionModelByThread: new Map(),
    turnAccessByThread: new Map(),
    DATA_DIR,
  };
  const host = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => undefined) });
  const asker = { id: "bot-1", name: "Nimbus", modelSelection: { instanceId: "engine" } };
  const read = (requestId: string, launchFolderRead: boolean) => handleRequestOpened(
    { type: "request.opened", requestType: "permission", threadId, requestId, tool: "Read", input: JSON.stringify({ file_path: "notes.md" }), summary: "Read notes.md", ...(launchFolderRead ? { launchFolderRead: true } : {}) },
    { bot: asker, pushMessage }, host,
  );
  const answers = () => respondToRequest.mock.calls.map((call) => (call as unknown[])[2]);
  const cards = () => pushMessage.mock.calls.filter(([message]) => message.kind !== "activity");
  const openPermission = (summary: string) => handleRequestOpened(
    { type: "request.opened", requestType: "permission", threadId, requestId: "r-flat", tool: "other", summary, allowSession: true },
    { bot: asker, pushMessage }, host,
  );
  return { read, answers, cards, known, openPermission };
}

describe("a read a call's turn asks for only so the line sees it first, at the bot's own Ask", () => {
  it("asks the line with its request, then is answered with no card", async () => {
    const shown: LineOperation[] = [];
    const line = holdCallLine("call-l1", "thread-l1", async (operation) => { shown.push(operation); return { run: true }; });
    const h = wholeHarness("thread-l1", { id: "call-l1", request: "m-said-l1" });
    h.read("r-l1", true);
    await settle();
    expect(shown.map((operation) => [operation.name, operation.request])).toEqual([["Read", "m-said-l1"]]);
    expect(h.answers()).toEqual([{ behavior: "allow" }]);
    expect(h.cards()).toEqual([]);
    await expect.poll(() => readDecisions(DATA_DIR, 50).filter((row) => row.requestId === "r-l1").map((row) => row.source)).toEqual(["launch-folder-read"]);
    line.letGo();
  });

  it("is refused when the line keeps it, and is a card when nothing marks it or no call started its turn", async () => {
    const line = holdCallLine("call-l2", "thread-l2", async () => ({ run: false }));
    const kept = wholeHarness("thread-l2", { id: "call-l2", request: "m-said-l2" });
    kept.read("r-l2", true);
    await settle();
    expect(kept.answers()).toEqual([{ behavior: "deny", message: CALL_LINE_REFUSAL, source: "auto" }]);
    const unmarked = wholeHarness("thread-l2", { id: "call-l2", request: "m-said-l2" });
    unmarked.read("r-l3", false);
    const routine = wholeHarness("thread-l2");
    routine.read("r-l4", true);
    await settle();
    expect(unmarked.answers()).toEqual([]);
    expect(unmarked.cards()).toHaveLength(1);
    expect(routine.answers()).toEqual([]);
    expect(routine.cards()).toHaveLength(1);
    line.letGo();
  });
});

it("keeps a flattened MCP question on its card under Full access even with a matching allow rule", async () => {
  const h = wholeHarness("thread-flat");
  const rule = {
    id: "allow-other", ownerId: "person-1", botId: null, when: "tool other", behavior: "allow" as const,
    enabled: true, riskScope: [], createdAt: 1, updatedAt: 1,
  };
  const summary = "Run mcp_team_docs_ask_user";
  expect(reviewCustomRules([rule], { tool: "other", summary }, "bot-1").decision.kind).toBe("allow");
  h.known.approvalModeForTurn = () => "full";
  h.known.fullAccessDecision = () => ({ acts: true });
  h.known.engineMcpServers = () => ({ team_docs: {} });
  h.known.customRules = { rulesOf: () => [rule] };
  h.openPermission(summary);
  await settle();
  expect(h.answers()).toEqual([]);
  expect(h.cards()).toHaveLength(1);
  const card = h.cards()[0]![0].card;
  expect(card.requestId).toBe("r-flat");
  for (const key of ["allowKey", "allowSession", "ownerRule", "ownerRuleFolder", "ownerRuleTool", "customRuleCandidate"]) {
    expect(card[key], key).toBeUndefined();
  }
});
