import { expect, it } from "vitest";
import { attachCustomMcp } from "./mcp-result-budget.ts";
import { parseMcpServerMutation, listMcpServers } from "./mcp-registry.ts";
import type { AppConfig } from "../config.ts";

it("overrides the global wait only for the selected connector", () => {
  const slow = { command: "nimbus", callTimeoutMinutes: 24, enabled: true };
  const config = { mcpServers: { slow, plain: { command: "atlas" } } } as unknown as AppConfig;
  const integrations: Parameters<typeof attachCustomMcp>[0] = {};
  const spec = { command: "nimbus", args: [], env: {} };
  attachCustomMcp(integrations, { slow: spec, plain: spec }, config);
  expect(integrations.customTimeouts).toEqual({ slow: 1440000 });
  expect(listMcpServers({ slow })[0]).toMatchObject({ callTimeoutMinutes: 24 });
  for (const callTimeoutMinutes of [0, 1.5, 61]) {
    expect(parseMcpServerMutation("slow", { url: "https://nimbus.example/mcp", callTimeoutMinutes }).ok).toBe(false);
  }
});
