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
