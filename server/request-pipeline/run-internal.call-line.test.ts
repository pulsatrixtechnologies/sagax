// A route of this server's own tools, reached by a turn that works for a
// request said on a phone call whose line is asked before each operation:
// the line is shown the tool before the route runs, and a tool it keeps is
// refused there. Handing work to another bot is one of these tools.
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { CALL_LINE_REFUSAL, holdCallLine, type LineOperation } from "../voice/call-line-check.ts";
import { createRunInternal } from "./run-internal.ts";

/** The server as the route gate reads it, for a turn of `threadId` whose request was said on `said` (or by a routine). */
function harness(threadId: string, said?: { id: string; request: string }) {
  const known: Record<string, unknown> = {
    harnessMcpHttpKind: () => null,
    authorizedInternalCapability: () => ({ kind: "agents", botId: "bot-1", threadId, generation: "g-1" }),
    store: new Proxy({ bot: () => ({ id: "bot-1", name: "Nimbus" }), isConfidentialThread: () => false, messagesFor: () => [] }, { get: (target: any, key) => target[key] ?? (() => undefined) }),
    botmailConfined: () => false,
    externalRuntimeMayCall: () => true,
    directRequestOwners: new Map([[threadId, { messageId: said?.request ?? "m-routine", origin: said ? { kind: "user", request: "hand it on", call: said } : { kind: "outside" } }]]),
  };
  const host = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => undefined) });
  const answers: Array<{ status: number; body: unknown }> = [];
  const res = { writeHead(status: number) { answers.push({ status, body: undefined }); return this; }, getHeader() { return undefined; }, setHeader() {}, end(text?: string) { if (answers.length) answers.at(-1)!.body = text ? JSON.parse(text) : undefined; } } as unknown as ServerResponse;
  const run = (tool: string, id: string) => {
    const req = { method: "POST", url: "/api/internal/delegate", headers: { authorization: "Bearer demo", [AGENT_TOOL_HEADER]: tool, [AGENT_TOOL_CALL_HEADER]: id }, socket: { remoteAddress: "127.0.0.1" } } as unknown as IncomingMessage;
    return (createRunInternal(() => host) as (...given: unknown[]) => Promise<unknown>)(req, res, new URL("http://127.0.0.1/api/internal/delegate"), "/api/internal/delegate", "POST", { kind: "none" }).then(() => "answered", () => "went on");
  };
  return { run, answers };
}

describe("a route of this server's own tools on a phone call whose line is asked", () => {
  it("shows the line the tool with its request before the route runs, and refuses the tool the line keeps", async () => {
    const shown: LineOperation[] = [];
    const line = holdCallLine("call-route-1", "thread-route-1", async (operation) => { shown.push(operation); return { run: false }; });
    const h = harness("thread-route-1", { id: "call-route-1", request: "m-said" });
    await h.run("delegate_bot", "c-1");
    expect(shown).toEqual([{ kind: "act", name: "delegate_bot", summary: "", request: "m-said" }]);
    expect(h.answers).toEqual([{ status: 403, body: { error: CALL_LINE_REFUSAL } }]);
    line.letGo();
  });

  it("asks nothing for a turn that is not the call's: the route goes on as with no call", async () => {
    const shown: LineOperation[] = [];
    const line = holdCallLine("call-route-2", "thread-route-2", async (operation) => { shown.push(operation); return { run: false }; });
    const routine = harness("thread-route-2");
    await routine.run("delegate_bot", "c-2");
    expect(shown).toEqual([]);
    expect(routine.answers.filter((answer) => (answer.body as { error?: string } | undefined)?.error === CALL_LINE_REFUSAL)).toEqual([]);
    line.letGo();
  });
});
