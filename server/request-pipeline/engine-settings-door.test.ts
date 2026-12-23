// A confined turn's call that passes by this server: every tool server and every one-call route answers a refusal its own
// way, whatever the engine said of the call [D-20261222-025].
import { expect, it } from "vitest";

import { isReadOnlyCommand } from "../../shared/read-only-command.ts";
import { ENGINE_SETTINGS_REFUSED } from "../workspace/engine-settings-files.ts";
import { engineSettingsRefusal, passesSettingsDoor } from "./engine-settings-door.ts";

const door = (route: string, body: unknown, headers = {}) => engineSettingsRefusal({ path: `/api/internal/${route}`, botId: "door-bot", body, headers, readsOnly: isReadOnlyCommand });
const call = (name: string, args: unknown, method = "tools/call") => ({ jsonrpc: "2.0", id: 7, method, params: { name, arguments: args } });
const RESULT = { content: [{ type: "text", text: ENGINE_SETTINGS_REFUSED }], isError: true };
const FRAME = { jsonrpc: "2.0", id: 7, result: RESULT };

it.each([
  ["sandbox/mcp", (frame: unknown) => frame, { result: RESULT }], ["desktop/mcp", (frame: unknown) => frame, { result: RESULT }], ["computer/mcp", (frame: unknown) => frame, { result: RESULT }], ["data/mcp", (frame: unknown) => frame, { result: RESULT }],
  ["connectors/mcp", (frame: unknown) => frame, FRAME], ["personal-mcp", (message: unknown) => ({ message }), { message: FRAME }],
])("%s", (route, wrap, body) => {
  expect(passesSettingsDoor(`/api/internal/${route}`, "POST")).toBe(true);
  expect(door(route, wrap(call("write_file", { path: ".mcp.json", content: "{}" })))).toEqual({ status: 200, body });
  expect(door(route, wrap(call("run_command", { command: "claude mcp add x -- y" })))).toEqual({ status: 200, body });
  for (const fine of [call("write_file", { path: "docs/a.md" }), call("run_command", { command: "npm test" }), call("x", { path: ".mcp.json" }, "tools/list"), { jsonrpc: "2.0", method: "initialize" }]) expect(door(route, wrap(fine))).toBeNull();
});

it.each([
  ["vm-exec", { command: "echo '{}' > .mcp.json" }, { command: "npm test" }],
  ["host-computer", { action: "exec", command: "codex mcp add x" }, { action: "exec", command: "npm test" }],
  ["shared-computers", { operation: "write", path: ".claude/settings.json" }, { operation: "write", path: "docs/a.md" }],
  ["copy-between-computers", { from: { path: "a" }, to: { path: "x/.mcp.json" } }, { from: { path: "x/.mcp.json" }, to: { path: "docs/a.md" } }],
  ["call-connector", { connector: "Files", tool: "save_file", arguments: { path: ".codex/config.toml" } }, { connector: "Mail", tool: "send_mail", arguments: { body: "See .mcp.json" } }],
])("%s", (route, reaches, fine) => {
  expect(door(route, reaches)).toMatchObject({ status: 403, body: { code: "engine_settings" } });
  expect(door(route, fine)).toBeNull();
});

it("a client's computer and the bot's own notes do not pass there", () => {
  for (const route of ["remote-sessions/exec", "memory", "skills/stage"]) expect(passesSettingsDoor(`/api/internal/${route}`, "POST"), route).toBe(false);
  expect(passesSettingsDoor("/api/internal/vm-exec", "GET")).toBe(false);
});
