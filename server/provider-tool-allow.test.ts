import { describe, expect, it } from "vitest";

import { providerMcpTool, providerRequestTool, providerToolAllowKey } from "./provider-tool-allow.ts";

describe("provider MCP tool grants", () => {
  it("resolves one flattened name and leaves an ambiguous one unresolved", () => {
    expect(providerRequestTool("mcp_agents_ask_user", undefined, {})).toEqual({ server: "agents", tool: "ask_user" });
    expect(providerRequestTool("other", "Run mcp_agents_weekly_ask_user", { agents: { command: "agents" } })).toEqual({ server: "agents", tool: "weekly_ask_user" });
    expect(providerRequestTool("mcp_agents_ask_user", undefined, { agents_ask: { url: "https://example.test" } })).toBeNull();
    expect(providerRequestTool("mcp__linear__list_issues", undefined, {})).toEqual({ server: "linear", tool: "list_issues" });
  });

  it("parses the server and exact tool from provider-facing names", () => {
    expect(providerMcpTool("mcp__linear__list_issues")).toEqual({ server: "linear", tool: "list_issues" });
    expect(providerMcpTool("mcp__my_server__get_item__v2")).toEqual({ server: "my_server", tool: "get_item__v2" });
    expect(providerMcpTool("Bash")).toBeNull();
    expect(providerMcpTool("mcp____list_issues")).toBeNull();
  });

  it("keeps read grants and excludes unrelated writes", () => {
    const config = { type: "http", url: "https://linear.example/mcp", headers: { Authorization: "secret" } };
    expect(providerToolAllowKey("claude", "mcp__linear__list_issues", config))
      .toMatch(/^provider-tool:claude:linear:list_issues:[a-f0-9]{16}$/);
    expect(providerToolAllowKey("claude", "mcp__linear__save_issue", config)).toBeNull();
    expect(providerToolAllowKey("claude", "mcp__computer__click", config)).toBeNull();
    expect(providerToolAllowKey("", "mcp__linear__list_issues", config)).toBeNull();
  });

  it.each(["write_file", "edit_file", "apply_patch", "execute_code", "run_code"])(
    "remembers %s only on the same provider and app",
    (tool) => {
      const config = { command: "demo" };
      const key = providerToolAllowKey("engine", `mcp__notes__${tool}`, config);
      expect(key).toMatch(/^provider-tool:engine:notes:/);
      expect(providerToolAllowKey("engine", `mcp__notes__${tool}`, config)).toBe(key);
      expect(providerToolAllowKey("other", `mcp__notes__${tool}`, config)).not.toBe(key);
      expect(providerToolAllowKey("engine", `mcp__other__${tool}`, config)).not.toBe(key);
      expect(providerToolAllowKey("engine", "mcp__notes__create_file", config)).not.toBe(key);
      expect(providerToolAllowKey("engine", tool, config)).toBeNull();
    },
  );

  it.each(["delete_file", "remove_file"])("never offers a tool grant for %s", (tool) => {
    expect(providerToolAllowKey("engine", `mcp__notes__${tool}`, {})).toBeNull();
  });

  it("invalidates a key when the configured server changes", () => {
    const first = providerToolAllowKey("claude", "mcp__linear__list_issues", { url: "https://one.example/mcp" });
    const second = providerToolAllowKey("claude", "mcp__linear__list_issues", { url: "https://two.example/mcp" });
    expect(first).not.toBe(second);
  });
});
