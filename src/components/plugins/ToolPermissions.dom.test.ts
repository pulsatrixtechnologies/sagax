// @vitest-environment happy-dom
// [M-20261211-003] A connector's Tool permissions read and write the same data as before: the person's
// own rule for each tool on every bot (/api/approval-rules, `server__tool`, botId null, any target) and the
// tool switch every bot obeys (disabledTools). Default is no rule; Off is the switch.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.fn();
vi.mock("@/state/store", () => ({ api: (...args: unknown[]) => api(...args), useStore: () => ({ state: {}, dispatch: vi.fn() }) }));

import { setLocale } from "@/lib/i18n";
import type { PluginItem } from "@/lib/plugins-model";
import type { McpServerListing } from "../mcpServersModel";
import { detailProps } from "../PluginsPanel.tsx-parts/detailBuilders";
import type { DetailContext } from "../PluginsPanel.tsx-parts/types";
import { groupChoice, ruleFor, toolChoice, ToolPermissions, type ToolSwitch } from "./ToolPermissions";

const rule = (id: string, tool: string, behavior: "allow" | "ask" | "deny", extra: Record<string, unknown> = {}) => ({ id, botId: null, tool, scope: {}, behavior, description: tool, ...extra });

describe("which rule a tool's dropdown shows", () => {
  const rules = [
    rule("r1", "docs__search", "allow"),
    rule("r2", "docs__send", "ask", { scope: { to: "team@example.com" } }),
    rule("r3", "docs__send", "deny", { botId: "maya" }),
    rule("r4", "other__search", "deny"),
  ];
  it("the rule for every bot on that very tool, with no target of its own", () => {
    expect(ruleFor(rules, "docs", "search")?.id).toBe("r1");
    // a rule narrowed to a target or to one bot is another rule: the dropdown says Default
    expect(ruleFor(rules, "docs", "send")).toBeUndefined();
    expect(toolChoice(rules, "docs", { name: "send", enabled: true })).toBe("auto");
    expect(toolChoice(rules, "docs", { name: "search", enabled: true })).toBe("allow");
    // a tool switched off is Off, whatever its rule
    expect(toolChoice(rules, "docs", { name: "search", enabled: false })).toBe("off");
  });
  it("the group says the one choice its tools share, else mixed", () => {
    expect(groupChoice(["allow", "allow"])).toBe("allow");
    expect(groupChoice(["allow", "auto"])).toBeNull();
  });
});

describe("the card", () => {
  let host: HTMLDivElement;
  let root: Root;
  let rules: Array<ReturnType<typeof rule>>;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setLocale("en");
    rules = [rule("r1", "docs__send", "ask")];
    api.mockReset();
    api.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
      if (path === "/api/approval-rules" && !init?.method) return { rules };
      if (path === "/api/approval-rules" && init?.method === "POST") {
        const sent = JSON.parse(init.body!) as { tool: string; behavior: "allow" | "ask" | "deny" };
        rules = [...rules.filter((one) => one.tool !== sent.tool), rule(`r${rules.length + 2}`, sent.tool, sent.behavior)];
        return { rule: rules.at(-1) };
      }
      if (init?.method === "DELETE") { rules = rules.filter((one) => `/api/approval-rules/${one.id}` !== path); return { ok: true }; }
      if (init?.method === "PATCH") return { servers: [] };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = "";
  });
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
  const tools = [{ name: "search_docs", enabled: true }, { name: "send", enabled: true }, { name: "old_tool", enabled: false }];
  const mount = async (onToggle = vi.fn(), onSwitches?: (changes: readonly ToolSwitch[]) => void | Promise<void>) => {
    await act(async () => root.render(createElement(ToolPermissions, { server: "docs", tools, onToggle, onSwitches })));
    await settle();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-permission-toggle]")!.click());
    return onToggle;
  };
  const row = (tool: string) => host.querySelector<HTMLElement>(`[data-permission-tool="${tool}"]`)!;
  const choose = async (trigger: HTMLElement, label: string) => {
    await act(async () => trigger.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent?.startsWith(label));
    expect(option, label).toBeTruthy();
    await act(async () => option!.click());
    await settle();
  };

  it("shows each tool's own choice, read from the person's rules and the tool switch", async () => {
    await mount();
    expect(host.textContent).toContain("Tool permissions");
    expect(row("search_docs").textContent).toContain("Search docs");
    expect(row("search_docs").querySelector("[data-pill-select]")?.textContent).toContain("Default");
    expect(row("send").querySelector("[data-pill-select]")?.textContent).toContain("Ask first");
    expect(row("old_tool").querySelector("[data-pill-select]")?.textContent).toContain("Off");
    // the group: its tools differ
    expect(host.querySelector("[data-permission-group] [data-pill-select]")?.hasAttribute("data-pill-mixed")).toBe(true);
    expect(host.querySelector("[data-card-note]")?.textContent).toContain("Settings › Permissions");
  });

  it("Always allow saves the person's rule for every bot on that tool; Default removes it; Off is the tool switch", async () => {
    const onToggle = await mount();
    await choose(row("search_docs").querySelector("[data-pill-select]")!, "Always allow");
    const post = api.mock.calls.find(([path, init]) => path === "/api/approval-rules" && (init as { method?: string } | undefined)?.method === "POST")!;
    expect(JSON.parse((post[1] as { body: string }).body)).toEqual({ confirmed: true, behavior: "allow", botId: null, tool: "docs__search_docs", target: { kind: "any" } });
    expect(row("search_docs").querySelector("[data-pill-select]")?.textContent).toContain("Always allow");
    await choose(row("send").querySelector("[data-pill-select]")!, "Default");
    expect(api).toHaveBeenCalledWith("/api/approval-rules/r1", { method: "DELETE", body: "{}" });
    await choose(row("search_docs").querySelector("[data-pill-select]")!, "Off");
    expect(onToggle).toHaveBeenCalledWith("search_docs", false);
    // back on from Off: the switch first, then the rule
    await choose(row("old_tool").querySelector("[data-pill-select]")!, "Ask first");
    expect(onToggle).toHaveBeenCalledWith("old_tool", true);
    expect(rules.some((one) => one.tool === "docs__old_tool" && one.behavior === "ask")).toBe(true);
  });

  // [D-20261206-088] the choice is Settings' "Always refuse" (approvalRules.section.deny): one word for this behaviour
  it("the group's choice applies to every tool of the group", async () => {
    await mount();
    await choose(host.querySelector<HTMLElement>("[data-permission-group] > div [data-pill-select]")!, "Always refuse");
    expect(rules.filter((one) => one.behavior === "deny").map((one) => one.tool).sort()).toEqual(["docs__old_tool", "docs__search_docs", "docs__send"]);
  });

  // [M-20261211-003] the group's Off used to write once per tool from the last render, so only the last tool stayed off
  it("the group's Off turns two tools off in one PATCH that carries both names", async () => {
    const server: McpServerListing = {
      name: "docs", type: "http", url: "https://docs.example.test/mcp", headerKeys: [], enabled: true, auth: "none", disabledTools: ["old_tool"],
    };
    const item: PluginItem = {
      key: "mcp:docs", kind: "mcp", id: "docs", name: "Docs", description: "", category: "productivity",
      installed: true, status: "connected", action: null, source: "manual",
    };
    const setDisabledTools = async (entry: { name: string }, disabledTools: string[]) => {
      await api(`/api/mcp/servers/${entry.name}`, { method: "PATCH", body: JSON.stringify({ disabledTools }) });
    };
    const mcp = {
      servers: [server],
      probe: { docs: { ok: true, tools: tools.map((tool) => ({ name: tool.name })) } },
      busy: null, waiting: {}, oauthError: {}, clientDraft: {}, editing: null, error: null, notice: null,
      signIn: async () => {}, signOut: async () => {}, remove: async () => {}, test: async () => {}, toggle: async () => {},
      setDisabledTools, startEdit: () => {}, startFixKeys: () => {}, setClientDraft: () => {}, forgetClientDraft: () => {},
    };
    const context = {
      mcp, openGithub: () => {}, githubKey: null, githubSection: null, mcpAccountDraft: null, setMcpAccountDraft: () => {},
      items: [item], marketplaces: [], installing: new Set<string>(), openItem: () => {}, uninstallPlugin: () => {},
      updatePlugin: () => {}, scope: "workspace", botCard: null,
    } as unknown as DetailContext;
    const onSwitches = detailProps(item, context).tools?.onSwitches;
    expect(onSwitches).toBeTypeOf("function");
    await mount(vi.fn(), onSwitches);
    await choose(host.querySelector<HTMLElement>("[data-permission-group] > div [data-pill-select]")!, "Off");
    const patches = api.mock.calls.filter((call) => (call[1] as { method?: string } | undefined)?.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse((patches[0]![1] as { body: string }).body).disabledTools).toEqual(["old_tool", "search_docs", "send"]);
  });
});
