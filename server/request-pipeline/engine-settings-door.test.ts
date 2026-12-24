// What an email's turn asks of this server's data tools, which write files of this machine [D-20261222-025]; its other tool
// servers act elsewhere, and are not read here [D-20261222-102].
import { expect, it } from "vitest";

import { isReadOnlyCommand } from "../../shared/read-only-command.ts";
import { ENGINE_SETTINGS_REFUSED } from "../workspace/engine-settings-files.ts";
import { engineSettingsRefusal, passesSettingsDoor } from "./engine-settings-door.ts";

const door = (path: string, method = "tools/call") => engineSettingsRefusal({ botId: "door-bot", readsOnly: isReadOnlyCommand, body: { jsonrpc: "2.0", id: 7, method, params: { name: "data_export", arguments: { sql: "select 1", format: "csv", path } } } });

it("the data tools answer a refusal their own way", () => {
  expect(passesSettingsDoor("/api/internal/data/mcp", "POST")).toBe(true);
  expect(door(".mcp.json")).toEqual({ status: 200, body: { result: { content: [{ type: "text", text: ENGINE_SETTINGS_REFUSED }], isError: true } } });
  expect(door("docs/a.csv")).toBeNull();
  expect(door(".mcp.json", "tools/list")).toBeNull();
});

it("the tools of another machine do not pass there", () => {
  for (const route of ["sandbox/mcp", "desktop/mcp", "computer/mcp", "connectors/mcp", "personal-mcp", "vm-exec", "host-computer", "shared-computers", "copy-between-computers", "call-connector", "remote-sessions/exec", "memory"]) expect(passesSettingsDoor(`/api/internal/${route}`, "POST"), route).toBe(false);
});
