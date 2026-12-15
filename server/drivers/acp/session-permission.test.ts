// 2026-11-02: a routine run's permission waits as long as its turn says (its
// person is not watching it ask); a live chat keeps the 15 minutes.
import { describe, expect, it } from "vitest";

import { approvalWaitMs } from "./session-permission.ts";

describe("approvalWaitMs", () => {
  it("is the turn's own wait when it gives one, else 15 minutes", () => {
    expect(approvalWaitMs(2 * 60 * 60_000)).toBe(2 * 60 * 60_000);
    expect(approvalWaitMs(undefined)).toBe(15 * 60_000);
    expect(approvalWaitMs(0)).toBe(15 * 60_000);
    expect(approvalWaitMs(Number.NaN)).toBe(15 * 60_000);
  });
});

describe("a permission ask that carries only the call's id (#1931)", () => {
  it("reads the arguments the earlier tool_call streamed", async () => {
    const { createPermissionHandler } = await import("./session-permission.ts");
    const events: any[] = [];
    const handler = createPermissionHandler({
      support: {} as never, DRIVER_KIND: "grok", DENY_TIMEOUT_NOTE: "", QUESTION_NO_MATCH_NOTE: "",
      threadId: "t1", commandCwd: undefined, send: () => {}, emit: (event) => events.push(event),
      base: () => ({}), sessionAllows: new Map(), handleClientFileRequest: async () => {},
      getSession: () => ({ sessionId: "s1" }) as never, active: new Map(),
    });
    const id = "cursor__user-pulsatrix-connectwise-profile_5fuse___23";
    const current = {
      turnId: "turn-1", state: {}, flushAssistantText: () => {}, turn: {}, turnConfig: {}, asks: new Map(),
      mountedServers: new Set(["agents"]),
      toolInputs: new Map([["call-1", { variant: "UseTool", tool_name: id, tool_input: '{"profile":"acme"}' }]]),
    };
    handler({
      jsonrpc: "2.0", id: 7, method: "session/request_permission",
      params: {
        toolCall: { toolCallId: "call-1", kind: "other", title: "Use Tool", _meta: { "x.ai/tool": { name: "use_tool", kind: "use_tool" } } },
        options: [{ optionId: "once", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }],
      },
    }, current as never);
    const opened = events.find((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ mcpTool: id, engineConnector: true });
    expect(opened.input).toContain("acme");
    for (const finish of current.asks.values()) (finish as (b: string, s: string) => void)("deny", "user");
  });

  it("names a gateway permission by the actual MCP tool rather than the wrapper title", async () => {
    const { createPermissionHandler } = await import("./session-permission.ts");
    const events: any[] = [];
    const handler = createPermissionHandler({
      support: {} as never, DRIVER_KIND: "demo", DENY_TIMEOUT_NOTE: "", QUESTION_NO_MATCH_NOTE: "",
      threadId: "demo", commandCwd: undefined, send: () => {}, emit: (event) => events.push(event),
      base: () => ({}), sessionAllows: new Map(), handleClientFileRequest: async () => {},
      getSession: () => ({}) as never, active: new Map(),
    });
    const target = "cursor__user-Example-create_5fentries___6";
    const current = { state: {}, turn: {}, turnConfig: {}, flushAssistantText: () => {}, asks: new Map() };
    handler({
      id: 1, method: "session/request_permission", params: {
        toolCall: { kind: "other", title: "mcp__cursor__use_tool", rawInput: { variant: "UseTool", tool_name: target, tool_input: {} } },
        options: [{ optionId: "deny", kind: "reject_once" }],
      },
    }, current as never);
    expect(events.find((event) => event.type === "request.opened")).toMatchObject({ mcpTool: target });
    for (const finish of current.asks.values()) finish("deny", "user");
  });

  // D-20261215-013: the permission card carries the call's toolCallId as
  // heldItemId, so the card pairs with its call row by id, never by position.
  it("carries the call's toolCallId on the permission ask as heldItemId", async () => {
    const { createPermissionHandler } = await import("./session-permission.ts");
    const events: any[] = [];
    const handler = createPermissionHandler({
      support: {} as never, DRIVER_KIND: "demo", DENY_TIMEOUT_NOTE: "", QUESTION_NO_MATCH_NOTE: "",
      threadId: "demo", commandCwd: undefined, send: () => {}, emit: (event) => events.push(event),
      base: () => ({}), sessionAllows: new Map(), handleClientFileRequest: async () => {},
      getSession: () => ({}) as never, active: new Map(),
    });
    const current = { state: {}, turn: {}, turnConfig: {}, flushAssistantText: () => {}, asks: new Map(), turnId: "turn-1" };
    handler({
      id: 1, method: "session/request_permission", params: {
        toolCall: { toolCallId: "call-9", kind: "execute", title: "ls", rawInput: { command: "ls" } },
        options: [{ optionId: "once", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }],
      },
    }, current as never);
    expect(events.find((event) => event.type === "request.opened")).toMatchObject({ heldItemId: "call-9", requestType: "permission" });
    for (const finish of current.asks.values()) finish("deny", "user");
  });

  it("keeps a rule refusal as the rule when the engine offered no reject option", async () => {
    // With no reject option a timeout stays a timeout, and anything else became the harness
    // (source system), which the document form reads as nobody answering. A rule refusal
    // (source auto) must stay the rule. A person's denial with no reject option stays the harness.
    const { createPermissionHandler } = await import("./session-permission.ts");
    const events: any[] = [];
    const handler = createPermissionHandler({
      support: {} as never, DRIVER_KIND: "demo", DENY_TIMEOUT_NOTE: "", QUESTION_NO_MATCH_NOTE: "",
      threadId: "demo", commandCwd: undefined, send: () => {}, emit: (event) => events.push(event),
      base: () => ({}), sessionAllows: new Map(), handleClientFileRequest: async () => {},
      getSession: () => ({}) as never, active: new Map(),
    });
    const ruled = { state: {}, turn: {}, turnConfig: {}, flushAssistantText: () => {}, asks: new Map(), turnId: "turn-1" };
    handler({
      id: 1, method: "session/request_permission", params: {
        toolCall: { kind: "execute", title: "ls", rawInput: { command: "ls" } },
        options: [{ optionId: "once", kind: "allow_once" }],
      },
    }, ruled as never);
    for (const finish of ruled.asks.values()) finish("deny", "auto");
    expect(events.find((event) => event.type === "request.resolved")).toMatchObject({ behavior: "deny", source: "auto" });

    const personEvents: any[] = [];
    const personHandler = createPermissionHandler({
      support: {} as never, DRIVER_KIND: "demo", DENY_TIMEOUT_NOTE: "", QUESTION_NO_MATCH_NOTE: "",
      threadId: "demo", commandCwd: undefined, send: () => {}, emit: (event) => personEvents.push(event),
      base: () => ({}), sessionAllows: new Map(), handleClientFileRequest: async () => {},
      getSession: () => ({}) as never, active: new Map(),
    });
    const person = { state: {}, turn: {}, turnConfig: {}, flushAssistantText: () => {}, asks: new Map(), turnId: "turn-1" };
    personHandler({
      id: 2, method: "session/request_permission", params: {
        toolCall: { kind: "execute", title: "pwd", rawInput: { command: "pwd" } },
        options: [{ optionId: "once", kind: "allow_once" }],
      },
    }, person as never);
    for (const finish of person.asks.values()) finish("deny", "user");
    expect(personEvents.find((event) => event.type === "request.resolved")).toMatchObject({ behavior: "deny", source: "system" });
  });
});
