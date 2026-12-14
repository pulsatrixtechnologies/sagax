// On a phone call whose line checks before an operation, an answer this
// server would give by itself waits on the line: let run, it is given as
// before; kept, the operation is refused and never run unchecked.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { readDecisions } from "../decision-log.ts";
import { CALL_LINE_REFUSAL, holdCallLine, type LineOperation } from "../voice/call-line-check.ts";
import { presentRequestOpened } from "./request-opened-present.ts";

const DATA_DIR = mkdtempSync(join(tmpdir(), "call-line-"));
afterAll(() => rmSync(DATA_DIR, { recursive: true, force: true }));

function harness(threadId: string, source = "full-access") {
  const pushMessage = vi.fn((message: any) => ({ id: `m${pushMessage.mock.calls.length}`, ...message }));
  const respondToRequest = vi.fn(async () => "allowed-once");
  const noteAutoApproval = vi.fn();
  const known: Record<string, unknown> = {
    store: new Proxy({ messagesFor: () => [] }, { get: (target: any, key) => target[key] ?? (() => undefined) }),
    directTurnGenerationByThread: new Map([[threadId, "g-1"]]),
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
    const h = harness("thread-line-1");
    const shown: LineOperation[] = [];
    let answer!: (run: boolean) => void;
    const letGo = holdCallLine("thread-line-1", (operation) => new Promise((resolve) => { shown.push(operation); answer = resolve; }));
    h.open("r-1");
    await settle();
    // the line was shown what is about to run, and nothing was answered meanwhile
    expect(shown).toEqual([{ kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket 4521" }]);
    expect(h.answers()).toEqual([]);
    answer(true);
    await settle();
    expect(h.answers()).toEqual([{ behavior: "allow" }]);
    expect(h.noteAutoApproval).toHaveBeenCalledTimes(1);
    expect(h.rows()).toEqual([]);
    letGo();
  });

  it("refuses the operation the line kept: it is never run unchecked, and the conversation says so", async () => {
    const h = harness("thread-line-2");
    const letGo = holdCallLine("thread-line-2", async () => false);
    h.open("r-2");
    await settle();
    expect(h.answers()).toEqual([{ behavior: "deny", message: CALL_LINE_REFUSAL, source: "auto" }]);
    expect(h.noteAutoApproval).not.toHaveBeenCalled();
    expect(h.rows()).toEqual(["Not run: Close ticket 4521 (the phone line did not confirm the caller)."]);
    await expect.poll(() => readDecisions(DATA_DIR, 10).filter((row) => row.requestId === "r-2").map((row) => [row.decision, row.source])).toEqual([["auto-denied", "call-line"]]);
    letGo();
  });

  it("asks nothing for what this server answers at every level, and nothing once the call is over", async () => {
    const hold = vi.fn(async () => false);
    const letGo = holdCallLine("thread-line-3", hold);
    const own = harness("thread-line-3", "sagax-internal");
    own.open("r-3", "mcp__agents__memory_save");
    await settle();
    expect(own.answers()).toEqual([{ behavior: "allow" }]);
    letGo();
    const after = harness("thread-line-3");
    after.open("r-4");
    await settle();
    expect(after.answers()).toEqual([{ behavior: "allow" }]);
    expect(hold).not.toHaveBeenCalled();
  });

  it("a conversation with no such call is answered at once, as before", async () => {
    const letGo = holdCallLine("thread-other", async () => false);
    const h = harness("thread-line-4");
    h.open("r-5");
    await settle();
    expect(h.answers()).toEqual([{ behavior: "allow" }]);
    letGo();
  });
});
