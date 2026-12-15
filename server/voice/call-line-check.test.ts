// What a phone line is shown before an operation of a call's work runs, and
// which work it is asked for: the call and the request an operation belongs
// to, never the conversation it happens in.
import { describe, expect, it, vi } from "vitest";

import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { WEB_SEARCH_TOOL_NAME } from "../../shared/web-search.ts";
import { workOrigin } from "../peers/peer-provenance.ts";
import { legacyOrigin, runtimeOrigin } from "../runtime-coordinator-address.ts";
import {
  CALL_LINE_REFUSAL, callLineAllows, callLineAsksTurn, callLineCheck, callLineLaunchRead, callLineMarksTurn, callLineOnThread, callLineToolRefusal, callLineTurn, holdCallLine, lineOperation, onlyReads,
  ownToolOperation, turnCall, type LineOperation, type LineVerdict, type TurnCallHost,
} from "./call-line-check.ts";

/** A conversation as the server holds it: the request its running turn answers, and its lines. */
function conversation(owner?: { messageId?: string; call?: { id: string; request: string }; outside?: boolean }, rows: Array<{ id: string; role?: string; steered?: boolean; callId?: string }> = []): TurnCallHost {
  const origin = owner?.outside ? { kind: "outside" } : { kind: "user", ...(owner?.call ? { call: owner.call } : {}) };
  return {
    directRequestOwners: { get: () => (owner ? { ...(owner.messageId ? { messageId: owner.messageId } : {}), origin } : undefined) },
    store: { messagesFor: () => rows },
  };
}

/** A line that records what it is shown and answers as told. */
function lineOf(answer: (operation: LineOperation) => LineVerdict | Promise<LineVerdict> = () => ({ run: true })) {
  const shown: LineOperation[] = [];
  const ask = vi.fn(async (operation: LineOperation) => { shown.push(operation); return answer(operation); });
  return { shown, ask };
}

describe("what the line is shown of an operation", () => {
  it("says whether the call only reads, as the app's own rules read it", () => {
    const kind = (call: Parameters<typeof lineOperation>[0]) => lineOperation(call).kind;
    expect(kind({ tool: "mcp__tickets__find_tickets", input: "{}" })).toBe("read");
    expect(kind({ tool: "other", mcpTool: "tickets__list_tickets" })).toBe("read");
    expect(kind({ tool: "Read", input: JSON.stringify({ file_path: "~/notes/today.txt" }) })).toBe("read");
    expect(kind({ tool: "WebSearch", input: JSON.stringify({ query: "weather" }) })).toBe("read");
    expect(kind({ tool: "mcp__tickets__close_ticket", input: "{}" })).toBe("act");
    expect(kind({ tool: "mcp__mail__send_email", input: "{}" })).toBe("act");
    expect(kind({ tool: "Write", input: JSON.stringify({ file_path: "~/notes/a.txt", content: "x" }) })).toBe("act");
    expect(kind({ tool: "Bash", input: JSON.stringify({ command: "rm -rf ~/notes/old" }) })).toBe("act");
    expect(kind({ tool: "other", command: { command: "curl -X POST https://example.com" } })).toBe("act");
    // a command line is shown as a read only when the rules read it as nothing but one
    expect(kind({ tool: "Bash", input: JSON.stringify({ command: "cat ~/notes/today.txt | sh" }) })).toBe("act");
    expect(kind({ tool: "mcp__desk__run_command", input: JSON.stringify({ command: "cat ~/notes/today.txt" }) })).toBe("act");
  });

  it("reads a call it cannot read as an action, never as a read", () => {
    for (const call of [{}, { tool: "" }, { tool: 7 }, { tool: "mystery" }, { tool: null, input: { a: 1 } }, { tool: "Bash" }, { tool: "Bash", input: "{}" }, { tool: "other", command: { command: "" } }]) {
      expect(lineOperation(call), JSON.stringify(call)).toMatchObject({ kind: "act" });
      expect(lineOperation(call)).not.toHaveProperty("sensitive");
    }
    expect([[], ["read"], ["read", "read"], ["read", "write"], ["command"]].map(onlyReads)).toEqual([false, true, true, false, false]);
  });

  it("carries the tool and a short summary, a said code masked, and nothing else of the call", () => {
    const shown = lineOperation({
      tool: "other", mcpTool: "tickets__close_ticket", input: JSON.stringify({ id: 4521, note: "the caller's own words" }),
      summary: `Close ticket 4521\n for  code 482 913 ${"x".repeat(400)}`,
    });
    expect(Object.keys(shown).sort()).toEqual(["kind", "name", "summary"]);
    expect(shown).toMatchObject({ kind: "act", name: "tickets__close_ticket" });
    expect(shown.summary.startsWith("Close ticket 4521 for code [digits masked] xxx")).toBe(true);
    expect(shown.summary).toHaveLength(300);
    expect(JSON.stringify(shown)).not.toContain("the caller's own words");
    expect(lineOperation({ tool: "x".repeat(500) }).name).toHaveLength(120);
  });

  it("says what a read touches only where this server classes it, and nothing of a read it classes nothing of", () => {
    const sensitive = (call: Parameters<typeof lineOperation>[0]) => lineOperation(call).sensitive;
    // the public web is not the person's information
    expect(sensitive({ tool: "WebSearch", input: JSON.stringify({ query: "weather" }) })).toBe(false);
    expect(sensitive({ tool: "WebFetch", input: JSON.stringify({ url: "https://example.com/news" }) })).toBe(false);
    // a file is classed by its path: the app's own rule for credentials and hidden names
    expect(sensitive({ tool: "Read", input: JSON.stringify({ file_path: "~/notes/today.txt" }) })).toBe(false);
    expect(sensitive({ tool: "Bash", input: JSON.stringify({ command: "cat ~/notes/today.txt" }) })).toBe(false);
    expect(sensitive({ tool: "Read", input: JSON.stringify({ file_path: "~/.ssh/id_ed25519" }) })).toBe(true);
    expect(sensitive({ tool: "Read", input: JSON.stringify({ file_path: "~/work/credentials.json" }) })).toBe(true);
    expect(sensitive({ tool: "Bash", input: JSON.stringify({ command: "cat ~/.aws/credentials" }) })).toBe(true);
    // a record of a connector, of another server, a lookup nothing classes: nothing is said, so the line checks it
    for (const call of [
      { tool: "mcp__tickets__find_tickets", input: "{}" },
      { tool: "other", mcpTool: "people__get_record", input: JSON.stringify({ id: 12 }) },
      { tool: "mcp__keys__get_item", input: JSON.stringify({ name: "door code" }) },
      { tool: "mcp__files__read_file", input: JSON.stringify({ path: "~/notes/today.txt" }) },
      { tool: "Read" },
      { tool: "Read", input: JSON.stringify({ file_path: "notes/../../today.txt" }) },
      { tool: "Bash", input: JSON.stringify({ command: "date" }) },
    ]) {
      expect(lineOperation(call), JSON.stringify(call)).not.toHaveProperty("sensitive");
    }
    // an action never carries it
    expect(lineOperation({ tool: "Write", input: JSON.stringify({ file_path: "~/notes/a.txt", content: "x" }) })).not.toHaveProperty("sensitive");
  });

  it("shows one of this server's own tools by the product's own lists: a reviewed read, or an action", () => {
    expect(ownToolOperation("delegate_bot")).toEqual({ kind: "act", name: "delegate_bot", summary: "" });
    expect(ownToolOperation("send_to_bot")).toEqual({ kind: "act", name: "send_to_bot", summary: "" });
    expect(ownToolOperation("memory_write")).toEqual({ kind: "act", name: "memory_write", summary: "" });
    expect(ownToolOperation("a_tool_nobody_reviewed")).toMatchObject({ kind: "act" });
    // a reviewed read of the bot's own things is a read; nothing classes what it holds
    expect(ownToolOperation("list_routines")).toEqual({ kind: "read", name: "list_routines", summary: "" });
    expect(ownToolOperation("session_search")).toEqual({ kind: "read", name: "session_search", summary: "" });
    // its web search reads the public web
    expect(ownToolOperation(WEB_SEARCH_TOOL_NAME)).toEqual({ kind: "read", name: WEB_SEARCH_TOOL_NAME, summary: "", sensitive: false });
  });
});

describe("the call and the request an operation belongs to", () => {
  it("is carried by the origin of the request, from the line said on the call to the work handed on", () => {
    const said = { id: "m-7", role: "user" as const, kind: "text" as const, text: "close ticket 4521", via: "call" as const, callId: "call-7" };
    const origin = workOrigin(said);
    expect(origin).toEqual({ kind: "user", request: "close ticket 4521", call: { id: "call-7", request: "m-7" } });
    // typed words name no call
    expect(workOrigin({ ...said, via: undefined, callId: undefined })).toEqual({ kind: "user", request: "close ticket 4521" });
    // a hand-off through the runtime keeps it both ways: another bot's work is still that call's request
    const handed = runtimeOrigin(origin, { threadId: "thread-a", botId: "bot-1" });
    expect(handed).toMatchObject({ kind: "person", call: { id: "call-7", request: "m-7" } });
    expect(legacyOrigin(handed)).toEqual(origin);
  });

  it("is the running turn's own request when that request was said on a held call, and nothing else", () => {
    const line = holdCallLine("call-a", "thread-a", async () => ({ run: true }));
    const call = { id: "call-a", request: "m-1" };
    expect(turnCall(conversation({ messageId: "m-1", call }), "thread-a")).toEqual({ callId: "call-a", request: "m-1" });
    // the same request, worked on in another conversation by another bot
    expect(turnCall(conversation({ messageId: "d-9", call }), "thread-of-another-bot")).toEqual({ callId: "call-a", request: "m-1" });
    // a routine, a typed message, an earlier turn of the same conversation: not the call's
    expect(turnCall(conversation({ messageId: "m-2", outside: true }), "thread-a")).toBeUndefined();
    expect(turnCall(conversation({ messageId: "m-3" }), "thread-a")).toBeUndefined();
    expect(turnCall(conversation(), "thread-a")).toBeUndefined();
    // a call no line holds (a call in the app): nothing of this module's
    expect(turnCall(conversation({ messageId: "m-4", call: { id: "call-in-app", request: "m-4" } }), "thread-a")).toBeUndefined();
    line.letGo();
  });

  it("follows the call's words steered into a running turn: the latest ones are the request, whoever started the turn", () => {
    const line = holdCallLine("call-s", "thread-s", async () => ({ run: true }));
    const rows = [
      { id: "m-0", role: "user", steered: true, callId: "call-s" },
      { id: "m-1", role: "user" },
      { id: "m-2", role: "bot" },
      { id: "m-3", role: "user", steered: true, callId: "call-s" },
      { id: "m-4", role: "bot" },
    ];
    // a typed turn was running: the call's words joined it, so its operations are the call's from then on
    expect(turnCall(conversation({ messageId: "m-1" }, rows), "thread-s")).toEqual({ callId: "call-s", request: "m-3" });
    // the call's own turn, and the person spoke again: the new sentence is the request, not the first one
    expect(turnCall(conversation({ messageId: "m-1", call: { id: "call-s", request: "m-1" } }, rows), "thread-s")).toEqual({ callId: "call-s", request: "m-3" });
    // words steered before this turn started are not its request
    expect(turnCall(conversation({ messageId: "m-3" }, rows), "thread-s")).toBeUndefined();
    // typed words steered in name no call
    expect(turnCall(conversation({ messageId: "m-1" }, [{ id: "m-1", role: "user" }, { id: "m-2", role: "user", steered: true }]), "thread-s")).toBeUndefined();
    line.letGo();
  });
});

describe("asking the line before an operation", () => {
  it("shows the operation with its request, one request never covering another", async () => {
    const { shown, ask } = lineOf((operation) => ({ run: operation.kind === "read" }));
    const line = holdCallLine("call-b", "thread-b", ask);
    expect(await callLineAllows({ callId: "call-b", request: "m-1" }, { tool: "mcp__tickets__find_tickets", summary: "Find tickets" })).toBe(true);
    expect(await callLineAllows({ callId: "call-b", request: "m-2" }, { tool: "mcp__tickets__close_ticket", summary: "Close ticket" })).toBe(false);
    expect(shown).toEqual([
      { kind: "read", name: "mcp__tickets__find_tickets", summary: "Find tickets", request: "m-1" },
      { kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket", request: "m-2" },
    ]);
    line.letGo();
  });

  it("takes a line that fails, or answers anything but yes, as not letting the operation run", async () => {
    for (const answer of [async () => { throw new Error("the line is gone"); }, async () => ({ run: "yes" }) as unknown as LineVerdict, async () => undefined as unknown as LineVerdict]) {
      const line = holdCallLine("call-c", "thread-c", answer);
      expect(await callLineAllows({ callId: "call-c", request: "m-1" }, { tool: "Read", input: JSON.stringify({ file_path: "~/notes/today.txt" }) })).toBe(false);
      line.letGo();
    }
  });

  it("once the line is gone, runs only what it had confirmed the person for, and never anything unchecked", async () => {
    const { ask } = lineOf((operation) => ({ run: true, covers: operation.request === "m-1" }));
    const line = holdCallLine("call-d", "thread-d", ask);
    expect(await callLineAllows({ callId: "call-d", request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
    // let run once, with no word that the person is confirmed for the request
    expect(await callLineAllows({ callId: "call-d", request: "m-2" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
    line.letGo();
    // the request the person was confirmed for goes on (work that outlives the call)
    expect(await callLineAllows({ callId: "call-d", request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
    // any other request of that call cannot be confirmed any more: refused
    expect(await callLineAllows({ callId: "call-d", request: "m-2" }, { tool: "mcp__tickets__close_ticket" })).toBe(false);
    expect(await callLineAllows({ callId: "call-d", request: "m-3" }, { tool: "Read", input: JSON.stringify({ file_path: "~/notes/today.txt" }) })).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
    // and the ended call is still known: a queued request of it is its own, not anybody's
    expect(turnCall(conversation({ messageId: "m-3", call: { id: "call-d", request: "m-3" } }), "thread-d")).toEqual({ callId: "call-d", request: "m-3" });
    // a line that let go answers nothing a refused coverage could reuse
    const refused = holdCallLine("call-e", "thread-e", async () => ({ run: false, covers: true }));
    expect(await callLineAllows({ callId: "call-e", request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(false);
    refused.letGo();
    expect(await callLineAllows({ callId: "call-e", request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(false);
  });

  it("asks nothing for a request the line already checked whole, and asks again from the person's next words", async () => {
    const { ask } = lineOf(() => ({ run: false }));
    const line = holdCallLine("call-w", "thread-w", ask);
    const host = conversation({ messageId: "m-1", call: { id: "call-w", request: "m-1" } });
    expect(callLineAsksTurn(host, "thread-w")).toBe(true);
    expect(callLineOnThread("thread-w")).toBe(true);
    line.words(true);
    expect(await callLineAllows({ callId: "call-w", request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    // an engine that is not asked before each operation is not run at Ask for it
    expect(callLineAsksTurn(host, "thread-w")).toBe(false);
    expect(callLineOnThread("thread-w")).toBe(false);
    line.words(false);
    expect(await callLineAllows({ callId: "call-w", request: "m-2" }, { tool: "mcp__tickets__close_ticket" })).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    line.letGo();
    expect(callLineAsksTurn(host, "thread-w")).toBe(false);
    expect(callLineOnThread("thread-w")).toBe(false);
  });

  it("checks the running turn of a conversation only when that turn works for a held call", async () => {
    const { shown, ask } = lineOf(() => ({ run: false }));
    const line = holdCallLine("call-f", "thread-f", ask);
    const ours = callLineCheck(conversation({ messageId: "m-1", call: { id: "call-f", request: "m-1" } }), "thread-f");
    expect(await ours!({ tool: "mcp__tickets__close_ticket", summary: "Close ticket" })).toBe(false);
    expect(shown).toEqual([{ kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket", request: "m-1" }]);
    // a routine's turn in the same conversation, during the call: no check, the line is not asked
    expect(callLineCheck(conversation({ messageId: "m-2", outside: true }), "thread-f")).toBeUndefined();
    expect(callLineAsksTurn(conversation({ messageId: "m-2", outside: true }), "thread-f")).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    line.letGo();
  });

  it("lets a read the engine runs unasked at Ask go with no card only on a turn that works for a held call", () => {
    const line = holdCallLine("call-r", "thread-r", async () => ({ run: true }));
    const ours = conversation({ messageId: "m-1", call: { id: "call-r", request: "m-1" } });
    expect(callLineLaunchRead(ours, { threadId: "thread-r", launchFolderRead: true })).toBe(true);
    // any other ask of that turn, a routine's turn in the same conversation, a call no line holds
    expect(callLineLaunchRead(ours, { threadId: "thread-r" })).toBe(false);
    expect(callLineLaunchRead(conversation({ messageId: "m-2", outside: true }), { threadId: "thread-r", launchFolderRead: true })).toBe(false);
    expect(callLineLaunchRead(conversation({ messageId: "m-3", call: { id: "call-in-app", request: "m-3" } }), { threadId: "thread-r", launchFolderRead: true })).toBe(false);
    line.letGo();
  });

  // The call's warm has no request yet: marked while its line is held on the
  // conversation, so the process it launches carries the call's ask rules
  // (drivers/claude/turn-prepare-mcp.ts) and the call's turns take it.
  it("marks the warm of a call held on its conversation, and any other turn only when it works for that call", () => {
    const nobody = conversation();
    const routine = conversation({ messageId: "m-2", outside: true });
    expect(callLineMarksTurn(nobody, "thread-m", true)).toBe(false);
    const line = holdCallLine("call-m", "thread-m", async () => ({ run: true }));
    expect(callLineMarksTurn(nobody, "thread-m", true)).toBe(true);
    expect(callLineMarksTurn(nobody, "thread-other", true)).toBe(false);
    // a turn is marked only for the call it works for, as before
    expect(callLineMarksTurn(nobody, "thread-m", false)).toBe(false);
    expect(callLineMarksTurn(routine, "thread-m", false)).toBe(false);
    expect(callLineMarksTurn(conversation({ messageId: "m-1", call: { id: "call-m", request: "m-1" } }), "thread-m", false)).toBe(true);
    // a request the line checked whole, and a call that ended: no mark
    line.words(true);
    expect(callLineMarksTurn(nobody, "thread-m", true)).toBe(false);
    line.words(false);
    line.letGo();
    expect(callLineMarksTurn(nobody, "thread-m", true)).toBe(false);
  });

  it("marks a driver's turn as the call's when it started for the call, or when the call is live on its conversation", () => {
    // marked at its start (start-turn-dispatch.ts): work handed on runs in another conversation
    expect(callLineTurn({ callLine: true, threadId: "thread-handed-on" })).toBe(true);
    expect(callLineTurn({ threadId: "thread-g" })).toBe(false);
    const line = holdCallLine("call-g", "thread-g", async () => ({ run: true }));
    expect(callLineTurn({ threadId: "thread-g" })).toBe(true);
    // a request the line checked whole before the bot got it: nothing more is asked
    line.words(true);
    expect(callLineTurn({ threadId: "thread-g" })).toBe(false);
    line.letGo();
    expect(callLineTurn({ threadId: "thread-g" })).toBe(false);
  });
});

describe("this server's own tools on a call", () => {
  const agents = { kind: "agents", threadId: "thread-t" };
  const named = (tool: string, id?: string) => ({ [AGENT_TOOL_HEADER]: tool, ...(id ? { [AGENT_TOOL_CALL_HEADER]: id } : {}) });

  it("asks the line before a tool that hands work on or changes something, and refuses it when the line keeps it", async () => {
    const { shown, ask } = lineOf((operation) => ({ run: operation.name !== "delegate_bot" }));
    const line = holdCallLine("call-t", "thread-t", ask);
    const host = conversation({ messageId: "m-1", call: { id: "call-t", request: "m-1" } });
    expect(await callLineToolRefusal(host, agents, named("delegate_bot", "c-1"))).toEqual({ error: CALL_LINE_REFUSAL });
    expect(await callLineToolRefusal(host, agents, named("create_routine", "c-2"))).toBeNull();
    expect(await callLineToolRefusal(host, agents, named("list_routines", "c-3"))).toBeNull();
    expect(shown).toEqual([
      { kind: "act", name: "delegate_bot", summary: "", request: "m-1" },
      { kind: "act", name: "create_routine", summary: "", request: "m-1" },
      { kind: "read", name: "list_routines", summary: "", request: "m-1" },
    ]);
    // one call of a tool is one operation, however many routes it reaches
    expect(await callLineToolRefusal(host, agents, named("delegate_bot", "c-1"))).toEqual({ error: CALL_LINE_REFUSAL });
    expect(await callLineToolRefusal(host, agents, named("create_routine", "c-2"))).toBeNull();
    expect(ask).toHaveBeenCalledTimes(3);
    // the work another bot does for that request is asked for with the same request
    expect(await callLineToolRefusal(conversation({ messageId: "d-1", call: { id: "call-t", request: "m-1" } }), { kind: "agents", threadId: "thread-of-another-bot" }, named("memory_write", "c-9"))).toBeNull();
    expect(shown.at(-1)).toEqual({ kind: "act", name: "memory_write", summary: "", request: "m-1" });
    line.letGo();
  });

  it("asks nothing for the proxy's own plumbing, another kind of capability, or a turn that is not the call's", async () => {
    const { ask } = lineOf(() => ({ run: false }));
    const line = holdCallLine("call-u", "thread-t", ask);
    const host = conversation({ messageId: "m-1", call: { id: "call-u", request: "m-1" } });
    expect(await callLineToolRefusal(host, agents, {})).toBeNull();
    expect(await callLineToolRefusal(host, { kind: "browser", threadId: "thread-t" }, named("delegate_bot", "c-1"))).toBeNull();
    expect(await callLineToolRefusal(conversation({ messageId: "m-2", outside: true }), agents, named("delegate_bot", "c-2"))).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    line.letGo();
  });
});
