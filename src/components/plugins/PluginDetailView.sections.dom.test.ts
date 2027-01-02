// @vitest-environment happy-dom
// #4154: a plugin's detail draws Accounts only when an account applies and
// Tools only when it has a tool (the owner: an empty section wastes space),
// and each section is one card: the account blocks sit in the section's card
// with no second border or padding of their own.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PluginItem } from "@/lib/plugins-model";
import type { McpServers } from "../McpServersPanel";
import type { McpServerListing, ProbeResult } from "../mcpServersModel";
import { detailProps } from "../PluginsPanel.tsx-parts/detailBuilders";
import type { DetailContext, MarketplaceListing } from "../PluginsPanel.tsx-parts/types";
import { GithubAccountSection } from "./GithubAccountSection";
import { PluginDetailView, type PluginDetailProps } from "./PluginDetailView";

vi.mock("@/state/store", () => ({ api: vi.fn(() => new Promise(() => {})), useStore: () => ({ state: {}, dispatch: vi.fn() }) }));

const noop = () => {};
const later = async () => {};
const MARKET = "example-market";
const plugin = (name: string): PluginItem => ({
  key: `plugin:${name}@${MARKET}`, kind: "plugin", id: `${name}@${MARKET}`, name, description: "",
  category: "productivity", installed: true, status: "connected", action: null, source: MARKET,
});
const child = (parent: PluginItem, kind: PluginItem["kind"], name: string, extra: Partial<PluginItem> = {}): PluginItem => ({
  key: `${kind}:${name}`, kind, id: name, name, description: "", category: "productivity", installed: true,
  status: "connected", action: null, source: MARKET, parent: parent.key, ...extra,
});
const neither = plugin("release-kit");
const toolsOnly = plugin("design-kit");
const both = plugin("issues-kit");
const github = plugin("github");
const usesGithub = plugin("repo-tools");
const keptGithub = plugin("repo-kept");
const items = [
  neither, toolsOnly, both, github, usesGithub, keptGithub,
  child(toolsOnly, "skill", "interface-review"),
  child(both, "mcp", "issues"),
  child(both, "skill", "triage"),
  child(github, "mcp", "github-github", { githubAccount: "missing", status: "needs_auth" }),
  child(usesGithub, "mcp", "repo-chores", { githubAccount: "missing", status: "needs_auth" }),
  child(keptGithub, "mcp", "repo-kept-chores", { githubAccount: "unreadable", status: "needs_auth" }),
];
const marketplaces: MarketplaceListing[] = [{ name: MARKET, source: "example-org/example-market", plugins: [] }];

const servers: McpServerListing[] = [
  { name: "docs-search", type: "http", url: "https://docs.example.test/mcp", headerKeys: ["Authorization"], enabled: true, auth: "none" },
  { name: "tickets", type: "http", url: "https://tickets.example.test/mcp", headerKeys: [], enabled: true, auth: "required", authIssuer: "tickets.example.test" },
  { name: "local-notes", command: "notes-server", args: [], envKeys: [], enabled: true } as McpServerListing,
  { name: "open-api", type: "http", url: "https://open.example.test/mcp", headerKeys: [], enabled: true, auth: "none" },
];
const mcpItem = (name: string): PluginItem => ({
  key: `mcp:${name}`, kind: "mcp", id: name, name, description: "", category: "productivity",
  installed: true, status: "connected", action: null, source: "manual",
});
const mcp = (probe: Record<string, ProbeResult>, extra: Record<string, unknown> = {}) => ({
  servers, probe, busy: null, waiting: {}, oauthError: {}, clientDraft: {}, editing: null, error: null, notice: null,
  signIn: later, signOut: later, remove: later, test: later, toggle: later, setDisabledTools: later,
  startEdit: noop, startFixKeys: noop, setClientDraft: noop, forgetClientDraft: noop, ...extra,
}) as unknown as McpServers;
const context = (overrides: Partial<DetailContext> = {}): DetailContext => ({
  mcp: mcp({}), openGithub: noop, githubKey: github.key, githubSection: null, mcpAccountDraft: null, setMcpAccountDraft: noop,
  items, marketplaces, installing: new Set<string>(), openItem: noop, uninstallPlugin: noop, updatePlugin: noop,
  scope: "workspace", botCard: null, ...overrides,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
function render(props: Omit<PluginDetailProps, "onBack">): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(PluginDetailView, { ...props, onBack: noop })));
  return host;
}
const detail = (item: PluginItem, overrides: Partial<DetailContext> = {}) => render(detailProps(item, context(overrides)));
/** The section cards by their title (PluginCard: a heading, then its card). */
const titles = (page: HTMLElement) => [...page.querySelectorAll("section > div > h3, [data-plugin-details-block] > h3")].map((heading) => heading.textContent);
const card = (page: HTMLElement, title: string) => {
  const heading = [...page.querySelectorAll("section > div > h3, [data-plugin-details-block] > h3")].find((candidate) => candidate.textContent === title);
  return heading?.closest("section")?.lastElementChild as HTMLElement | undefined;
};
/** A box inside a card: an element with its own rounded border or fill. */
const BOX = /\brounded[\w-[\]]*\b/;
const FRAME = /(?:^|\s)(?:border(?:-\[[^\]]+\])?|border-hairline\S*|bg-inset|bg-raised\S*|bg-ink\/\[[^\]]+\])(?:\s|$)/;
const boxesIn = (element: HTMLElement) => [...element.querySelectorAll("div, section, form")]
  .filter((node) => BOX.test(node.getAttribute("class") ?? "") && FRAME.test(node.getAttribute("class") ?? ""));

describe("a saved GitHub account this launch cannot read (#4155)", () => {
  it("the plugin's account line says it is saved and points to the GitHub plugin's page, never \"not connected\"", () => {
    const page = detail(keptGithub);
    const line = page.querySelector("[data-plugin-github-account]")!;
    expect(line.getAttribute("data-plugin-github-account")).toBe("unreadable");
    expect(line.textContent).toContain("saved but can't be read right now");
    expect(line.textContent).not.toContain("not connected");
  });
});

describe("plugin detail sections (#4154)", () => {
  it("a plugin with neither an account nor a tool draws neither section, and still its Details under the head", () => {
    const page = detail(neither);
    expect(titles(page)).toEqual(["Details"]);
    expect(page.textContent).not.toContain("No account needed");
    expect(page.textContent).not.toMatch(/0 of 0/);
    expect(page.querySelector("[data-plugins-detail-head]")).not.toBeNull();
    expect(page.querySelector("[data-plugin-details]")?.textContent).toContain("release-kit@example-market");
  });

  // [M-20261211-003, D-20261206-088] was "only tools: Tools...; both: Accounts then Tools": the reference's
  // page stacks what a plugin brings as its Skills and Connectors cards (each with its count) in place of one
  // Tools list of everything it brought; still nothing drawn for what does not apply
  it("only a skill: Skills without Accounts; both: Accounts, then Connectors and Skills", () => {
    expect(titles(detail(toolsOnly))).toEqual(["Skills1", "Details"]);
    act(() => root?.unmount());
    expect(titles(detail(both))).toEqual(["Accounts", "Connectors1", "Skills1", "Details"]);
  });

  it("only an account: a connector with keys that lists no tool draws Accounts, not Tools", () => {
    const page = detail(mcpItem("docs-search"), { mcp: mcp({ "docs-search": { ok: true, tools: [] } }) });
    expect(titles(page)).toEqual(["Accounts", "Details"]);
    expect(page.textContent).not.toMatch(/0 of 0/);
  });

  it("a connector with no sign-in and no key draws no Accounts; Tools comes back once it lists tools", () => {
    expect(titles(detail(mcpItem("local-notes")))).toEqual(["Tools", "Details"]);
    act(() => root?.unmount());
    expect(titles(detail(mcpItem("open-api"), { mcp: mcp({ "open-api": { ok: true, tools: [] } }) }))).toEqual(["Details"]);
    act(() => root?.unmount());
    // [M-20261211-003] its tools listed, they are its Tool permissions (the reference's card)
    expect(titles(detail(mcpItem("open-api"), { mcp: mcp({ "open-api": { ok: true, tools: [{ name: "search" }] } }) }))).toEqual(["Tool permissions", "Details"]);
    // a refused key: an account (its keys) applies again
    act(() => root?.unmount());
    expect(titles(detail(mcpItem("open-api"), { mcp: mcp({ "open-api": { ok: false, reason: "keys", status: 401, error: "refused" } }) }))).toEqual(["Accounts", "Tools", "Details"]);
  });

  it("one card per section: the GitHub connection, the GitHub account line, a sign-in and its client form draw no box of their own", () => {
    const githubPage = detail(github, { githubSection: createElement(GithubAccountSection, { connection: createElement("div", null, "CONNECTION") }) });
    const githubCard = card(githubPage, "Accounts")!;
    expect(githubCard.querySelector("[data-accounts-github]")).not.toBeNull();
    expect(boxesIn(githubCard)).toEqual([]);
    // [M-20261211-003] its server is a row of the Connectors card (was the Tools card): no box but its mark's tile
    expect(boxesIn(card(githubPage, "Connectors1")!).filter((node) => !node.matches("[data-neutral-tile], [data-glyph-tile]"))).toEqual([]);
    act(() => root?.unmount());

    const usesPage = detail(usesGithub);
    const usesCard = card(usesPage, "Accounts")!;
    expect(usesCard.querySelector("[data-plugin-github-account]")).not.toBeNull();
    expect(boxesIn(usesCard)).toEqual([]);
    act(() => root?.unmount());

    const signIn = detail(mcpItem("tickets"), { mcp: mcp({}, {
      waiting: { tickets: true },
      clientDraft: { tickets: { clientId: "", clientSecret: "", redirectUri: "http://127.0.0.1/callback" } },
    }) });
    const signInCard = card(signIn, "Accounts")!;
    expect(signInCard.querySelector("[data-mcp-client-form]")).not.toBeNull();
    expect(boxesIn(signInCard)).toEqual([]);
  });
});

// [M-20261211-003, D-20261206-088] was "the plugin page's tabs": the reference's page has no tabs; Skills and
// Connectors are stacked cards with their count, the grey line that says how they are used under their rows
describe("the plugin page's stacked cards and its quiet Details block (#4453)", () => {
  const skills = [{ name: "code-review", description: "Reviews a pull request", onOpen: vi.fn() }];
  const connectors = [{ key: "mcp:notes", name: "Notes", item: { kind: "mcp" as const, name: "Notes" }, state: { tone: "fix" as const, text: "Needs sign-in", onFix: vi.fn() }, word: "needsSignIn" as const, onOpen: vi.fn() }];
  const withParts = (parts: Partial<PluginDetailProps>) => {
    act(() => root?.unmount());
    host?.remove();
    return render({ item: items[0]!, subtitle: "", busy: false, details: [], ...parts });
  };

  it("draws no tabs at all, and no card for a plugin that brings nothing", () => {
    const page = withParts({});
    expect(page.querySelector('[role="tablist"]')).toBeNull();
    expect(titles(page)).toEqual(["Details"]);
  });

  it("draws Connectors and Skills as cards with their count, only for the parts it has", () => {
    const page = withParts({ skills, connectors });
    expect(page.querySelector('[role="tab"]')).toBeNull();
    expect(titles(page)).toEqual(["Connectors1", "Skills1", "Details"]);
    expect(titles(withParts({ skills }))).toEqual(["Skills1", "Details"]);
  });

  it("Skills: a row per skill with \"/name\" and its line, then one grey line on how they are used", () => {
    const page = withParts({ skills, connectors });
    const panel = page.querySelector("[data-plugin-detail-panel='skills']")!;
    expect(panel.textContent).toContain("Invoke by typing / in chat");
    expect(panel.querySelector("li")?.textContent).toContain("/code-review");
    expect(panel.querySelector("li")?.textContent).toContain("Reviews a pull request");
  });

  it("Connectors: rows with the name, its state in words and the action that fixes it, then a line", () => {
    const page = withParts({ skills, connectors });
    const panel = page.querySelector("[data-plugin-detail-panel='connectors']")!;
    expect(panel.textContent).toContain("Tools and data sources this connects to.");
    expect(panel.querySelector("li")?.textContent).toContain("Notes");
    expect(panel.querySelector("[data-detail-connector='needsSignIn']")?.textContent).toContain("Needs sign-in");
    const fix = panel.querySelector("[data-detail-connector-fix]") as HTMLElement;
    expect(fix.textContent).toBe("Sign in");
    act(() => fix.click());
    expect(connectors[0]!.onOpen).toHaveBeenCalled();
  });

  it("keeps everything the Details table held, in a quiet block at the bottom of Overview", () => {
    const page = withParts({ details: [{ label: "Source", value: "market" }, { label: "Identifier", value: "kit@market", mono: true }, { label: "Update", value: "1.0.0 → 1.1.0" }] });
    const block = page.querySelector("[data-plugin-details-block]")!;
    expect(block.className).not.toMatch(/rounded|bg-/);
    expect([...block.querySelectorAll("dt")].map((node) => node.textContent)).toEqual(["Source", "Identifier", "Update"]);
    expect(block.textContent).toContain("1.0.0 → 1.1.0");
  });
});

// How the row wraps is visual: docs/screenshots/mcp-sign-in-resume shows it.
describe("an account row with an action", () => {
  it("says connected once on each signed-in account and keeps both sign-out actions", () => {
    const listed: McpServerListing[] = [{
      name: "notes", type: "http", url: "https://notes.example.test/mcp", headerKeys: [], enabled: true, auth: "connected",
      accounts: [{ id: "default", auth: "connected" }, { id: "acct-work01", label: "Work account", auth: "connected" }],
    }];
    const page = detail(mcpItem("notes"), { mcp: mcp({}, { servers: listed }) });
    const rows = page.querySelectorAll("[data-plugin-accounts] > li");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.textContent).toContain("Connected");
      expect(row.textContent).not.toContain("Signed in");
      expect(row.querySelector("button")).not.toBeNull();
    }
  });

  it("keeps the action and Sign out together, apart from the name", () => {
    const listed: McpServerListing[] = [{
      name: "notes", type: "http", url: "https://notes.example.test/mcp", headerKeys: [], enabled: true, auth: "connected",
      accounts: [{ id: "default", auth: "connected" }, { id: "acct-work01", label: "Work account", auth: "required", authPending: true }],
    }];
    const page = detail(mcpItem("notes"), { mcp: mcp({}, { servers: listed }) });
    const row = [...page.querySelectorAll("[data-plugin-accounts] > li")][1]!;
    const [name, trailing] = [...row.children] as HTMLElement[];
    expect(name!.textContent).toContain("Work account");
    expect(name!.querySelector("button")).toBeNull();
    const [resume, signOut] = [...trailing!.querySelectorAll("button")];
    expect(resume!.textContent).toBe("Resume sign-in");
    expect(signOut!.parentElement).toBe(resume!.parentElement);
    expect(resume!.parentElement).not.toBe(trailing);
  });
});

// A row with only a status (a first account that still needs a sign-in) holds
// nothing after it, so the status sits on the card's edge.
describe("an account row with neither an action nor Sign out", () => {
  it("does not render an empty action slot after the status", () => {
    const page = detail(mcpItem("tickets"));
    const row = page.querySelector("[data-plugin-accounts] > li")!;
    const cluster = row.children[1] as HTMLElement;
    expect(cluster.textContent).toContain("Needs sign-in");
    expect(cluster.querySelector("button")).toBeNull();
    expect(cluster.children).toHaveLength(1);
  });
});
