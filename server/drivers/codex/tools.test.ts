// The id a Codex permission card carries (D-20261215-013): Codex's own
// approval asks name the thread item they hold, and the card passes that id
// on as heldItemId, so the reader pairs the card with its call row by id,
// never by position. Codex's two legacy asks name their own exec events
// instead of the thread item, so they carry no id and keep the reader's
// position fallback.
import { describe, expect, it } from "vitest";
import { attachCodexTools } from "./tools.ts";

/** One ask of a Codex session, read off the events the session emits. Only
 * what the server-request handler reads is on the session. */
function asked(method: string, params: Record<string, unknown>): any {
  const events: any[] = [];
  const s: any = {
    input: { threadId: "t-codex", text: "" }, approvalMode: "ask", withholdHostTools: false,
    send: () => {}, emit: (event: unknown) => events.push(event), base: () => ({}),
    threadId: "t-codex", turnId: "turn-codex", codexThreadId: "c-1", commandCwd: undefined, controlsHost: false,
    directoryMounts: new Set<string>(), autoAcceptPermissions: false, asks: new Map(), state: {},
  };
  attachCodexTools(s);
  s.handleServerRequest({ jsonrpc: "2.0", id: 1, method, params });
  return events.find((event) => event.type === "request.opened");
}

describe("the id a Codex permission card carries", () => {
  it("carries the thread item a command approval asks about as heldItemId", () => {
    expect(asked("item/commandExecution/requestApproval", { itemId: "item-9", command: "ls", cwd: "/tmp" }))
      .toMatchObject({ requestType: "permission", tool: "shell", heldItemId: "item-9" });
  });

  it("carries the thread item a file change approval asks about as heldItemId", () => {
    expect(asked("item/fileChange/requestApproval", { itemId: "item-4", reason: "write outside" }))
      .toMatchObject({ requestType: "permission", tool: "edit", heldItemId: "item-4" });
  });

  it("carries the thread item an additional permission asks about as heldItemId", () => {
    expect(asked("item/permissions/requestApproval", { itemId: "item-2", permissions: { network: { enabled: true } } }))
      .toMatchObject({ requestType: "permission", tool: "permissions", heldItemId: "item-2" });
  });

  // Codex's legacy asks name their own exec events, not the thread item the
  // call row carries, so an id from them would match no row and cost the
  // card its position fallback: they stay without one.
  it("carries no id on Codex's legacy command ask, whose callId is not the thread item", () => {
    const opened = asked("execCommandApproval", { callId: "call-1", command: "ls", cwd: "/tmp" });
    expect(opened).toMatchObject({ requestType: "permission", tool: "shell" });
    expect(opened.heldItemId).toBeUndefined();
  });
});