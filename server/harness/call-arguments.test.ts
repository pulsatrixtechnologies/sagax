// The whole arguments of a call, told beside its request.opened: what each engine's driver knows of it reaches who decides
// (server/workspace/engine-settings-reach.ts), and nothing of it is on the event, which is logged and drawn on a card.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";

import { acpCallArguments } from "../drivers/acp/session-permission.ts";
import { attachCodexStream } from "../drivers/codex/stream.ts";
import { attachCodexTools } from "../drivers/codex/tools.ts";
import { argumentsFrom, takeCallArguments, tellCallArguments } from "./call-arguments.ts";

it("is read once, by its conversation and its request; the oldest go", () => {
  tellCallArguments("t", "r", { path: "a" });
  expect(takeCallArguments("other", "r")).toBeUndefined();
  expect(takeCallArguments("t", "r")).toEqual({ path: "a" });
  expect(takeCallArguments("t", "r")).toBeUndefined();
  for (let at = 0; at <= 200; at += 1) tellCallArguments("t", `r${at}`, at);
  expect(takeCallArguments("t", "r0")).toBeUndefined();
  expect(takeCallArguments("t", "r200")).toBe(200);
});

it("a text that was cut or masked tells nothing", () => {
  expect(argumentsFrom("{\"path\":\"a\"}")).toEqual({ path: "a" });
  for (const text of ["{\"path\":\"a", "{\"path\":\"[redacted]\"}", "\"a\"", "", undefined]) expect(argumentsFrom(text), String(text)).toBeUndefined();
});

it("an ACP agent's: its arguments, and the files it says the call touches", () => {
  expect(acpCallArguments({ rawInput: { path: "a" }, locations: [{ path: "b" }], content: [{ type: "diff", path: "c" }, { type: "content" }] })).toEqual({ path: "a", touchedPaths: ["b", "c"] });
  expect(acpCallArguments({ locations: [{ path: "b" }] })).toEqual({ paths: ["b"] });
  expect(acpCallArguments({ rawInput: { tool: "x" } }, { path: "d" }), "the tool a search runs").toEqual({ path: "d" });
  expect(acpCallArguments({})).toBeUndefined();
});

it("Codex's: a change names only its item, whose files were told as it started", () => {
  const events: any[] = [];
  const session: any = {
    input: {}, threadId: "t", turnId: "u", approvalMode: "ask", asks: new Map(), directoryMounts: new Set(), renewalSteps: [], commandCwd: "/tmp", state: {}, codexThreadId: "native", codexTurnId: "native-turn",
    child: Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() }),
    send: vi.fn(), base: () => ({}), emit: (event: unknown) => events.push(event),
  };
  attachCodexTools(session);
  attachCodexStream(session);
  const told = (method: string, params: unknown) => { session.handleServerRequest({ id: 1, method, params }); const event = events.at(-1); expect(JSON.stringify(event)).not.toContain("config.toml"); return takeCallArguments("t", event.requestId); };
  session.handleNotification({ method: "item/started", params: { threadId: "native", turnId: "native-turn", item: { type: "fileChange", id: "i", changes: [{ path: ".codex/config.toml", kind: { type: "update", move_path: "b" } }] } } });
  expect(told("item/fileChange/requestApproval", { itemId: "i" })).toEqual({ paths: [".codex/config.toml", "b"] });
  expect(told("item/fileChange/requestApproval", { itemId: "other" }), "not told").toBeUndefined();
  expect(told("applyPatchApproval", { fileChanges: { ".codex/config.toml": {} } })).toEqual({ paths: [".codex/config.toml"] });
  expect(told("execCommandApproval", { command: ["touch", ".codex/config.toml"] })).toEqual({ command: ["touch", ".codex/config.toml"] });
  expect(told("item/permissions/requestApproval", { permissions: { network: { enabled: true } } })).toEqual({ network: { enabled: true } });
  for (const asks of session.asks.values()) asks("deny", undefined, "system");
});
