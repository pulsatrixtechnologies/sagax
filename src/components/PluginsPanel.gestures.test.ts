// @vitest-environment happy-dom
// Connections (Capabilities before #2104), the whole panel (PluginsPanel)
// driven the way the owner uses it (#4453, 2026-11-16: three kinds, Skills,
// Connectors and Plugins, each with Yours and Discover, the install scope,
// one refresh, one search and one + Add; Bot templates, My apps and
// Sources under the title bar's "...", each under a "< Connections" back
// row); a click on the GitHub row (not its "...") opens its page over the
// whole pane, with a back button to its kind; marketplace plugins wear their real
// mark; the engine accounts show a Claude section beside Grok even when
// Claude's connectors cannot be read, with the way to connect. The /api
// answers are a stand-in shaped like an organization member's (names
// neutral).
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { PAGE_MOVES } from "@/lib/settings-sections";

let harness: unknown;
let owner = true;
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => owner }));
const API: Record<string, unknown> = {
  "/api/mcp/servers": { servers: [
    { name: "twilio-docs", type: "http", url: "https://mcp.twilio.com/docs", enabled: true, source: "twilio", headerKeys: [], auth: "none" },
    { name: "github", type: "http", url: "https://api.githubcopilot.com/mcp/", enabled: true, headerKeys: ["Authorization"], auth: "none" },
    { name: "github-github", type: "http", url: "https://api.githubcopilot.com/mcp/", enabled: true, source: "claude-plugins-official", headerKeys: ["Authorization"], auth: "none" },
  ], reserved: [] },
  "/api/marketplaces": { marketplaces: [
    { name: "claude-plugins-official", source: "anthropics/claude-plugins-official", visibility: "org", plugins: [
      { name: "github", description: "GitHub's MCP server", installed: true, servers: ["github-github"], skills: [], category: "development" },
      { name: "frontend-design", description: "Distinctive interfaces", installed: true, servers: [], skills: ["frontend-design"], category: "design", homepage: "https://design.example.com/plugin" },
      { name: "code-review", description: "Reviews a pull request", installed: true, servers: [], skills: ["code-review"], category: "development", homepage: "https://github.com/example/code-review" },
    ] },
    { name: "example-ops", source: "example-org/ops-marketplace", visibility: "org", plugins: [
      { name: "ops-flow", description: "Service desk routines", installed: true, servers: [], skills: ["triage"], category: "productivity", icon: "https://ops.example.com/icon.png" },
    ] },
  ] },
  "/api/skills-library": { skills: [
    { name: "frontend-design", description: "", source: "claude-plugins-official", enabled: true },
    { name: "code-review", description: "", source: "claude-plugins-official", enabled: true },
    { name: "triage", description: "", source: "example-ops", enabled: true },
  ] },
  "/api/plugins/search": { featured: [
    { id: "stripe", name: "Stripe", description: "Look up customers, payments and subscriptions, and use the Stripe docs.", url: "https://mcp.stripe.com", domain: "mcp.stripe.com", auth: "oauth", category: "finance" },
    { id: "notion", name: "Notion", description: "Pages", url: "https://mcp.notion.com/mcp", domain: "mcp.notion.com", site: "notion.so", auth: "oauth", category: "productivity" },
  ], results: [], nextCursor: null, registryAvailable: true },
  "/api/bots/bot-a/plugins": {
    marketplaces: [{ name: "claude-plugins-official", source: "anthropics/claude-plugins-official", visibility: "org", addedAt: 1, updatedAt: 1, plugins: [
      { name: "github", description: "GitHub's MCP server", installed: false, external: false, category: "development", contents: { agents: [], commands: [], skills: [] } },
    ] }],
    plugins: [], policy: { mode: "any" }, engine: { loadsPlugins: true }, canChange: true,
  },
  // Browse Bots' lists (the Bots tab and the one search, 2026-10-29); neutral names
  "/api/bot-catalog": { organization: true, viewer: { principalId: "p-1", admin: false, canCreate: true }, entries: [
    { id: "bot-a", name: "Rocket", title: "Planner", description: "Plans the week", look: { color: "orange" }, owner: { principalId: "p-1", name: "Example member" }, source: "mine", archived: false, primary: true },
    { id: "bot-c", name: "Quill", title: "Release notes", description: "Turns merged changes into notes", look: { color: "green" }, owner: { principalId: "p-2", name: "Example teammate" }, source: "shared", archived: false, primary: false },
  ] },
  "/api/team-library/xai": { label: "xAI Bot Marketplace", url: "https://x.ai/bot/marketplace", fetchedAt: 1, bots: [] },
  "/api/bot-presets": { presets: [] },
  "/api/pages": { pages: [{ id: "pg1", title: "Weekly KPIs", status: "published", access: "private", expiresAt: null, currentVersion: 1, botId: "bot-a", threadId: "t1", createdAt: 1, updatedAt: 2, expired: false, versions: [{ n: 1, kind: "html", title: "Weekly KPIs", createdAt: 1, state: "published", bytes: 10, botId: "bot-a" }] }] },
};

API["/api/me/plugins"] = { marketplaces: [{ name: "my-tools", source: "example/my-tools", addedAt: 1, updatedAt: 1,
  plugins: [{ name: "personal-review", description: "Reviews my work", installed: true, external: false, updateKey: "plugin:me:me:personal-review@my-tools", contents: { agents: [], commands: [], skills: [] } }],
}], plugins: [{ key: "personal-review@my-tools", name: "personal-review", marketplace: "my-tools", enabled: true, removed: [], declaredMcpServers: [] }],
  policy: { mode: "any" }, engine: { loadsPlugins: true }, canChange: true };
API["/api/me/skills-library"] = { skills: [{ name: "my-writing", description: "Write my notes", source: "local-import", enabled: true, tags: [], warnings: [], assignedBots: [] }] };

const dispatch = vi.fn();
const updatePosts: unknown[] = [];
let updatesOutstanding: Array<Record<string, unknown>> = [];
const state = {
  pluginsSurface: "apps", pluginsPage: null, pluginsBotId: null, pluginsFocusApps: null, selectedId: "bot-a",
  groups: [],
  bots: [{ id: "bot-a", name: "Rocket", instanceId: "claude-main", ownerUserId: "p-1" }],
  instances: [{ instanceId: "grok-main", driverKind: "grokAgent", displayName: "Grok", access: "subscription", snapshot: { state: "available", authenticated: true } }],
  config: { viewer: { role: "member", principalId: "p-1" }, features: {} },
};
vi.mock("@/state/store", async () => {
  class ApiError extends Error { body?: unknown; }
  return {
    ApiError,
    useStore: () => ({ state, dispatch }),
    // PersonAvatar reads the store when a row draws a face. Null is the
    // reading outside a provider (static renders and these tests).
    useStoreOptional: () => null,
    api: vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
      const pathname = path.split("?")[0]!;
      // #4504: one update runs; the answer names it
      if (pathname === "/api/me/capability-updates" && init?.method === "POST") {
        updatePosts.push(JSON.parse(String(init.body)));
        updatesOutstanding = [];
        return { results: [{ key: "plugin:me:me:personal-review@my-tools", kind: "plugin", name: "Personal Review", status: "updated", from: "1.0.0", to: "1.1.0" }], count: 0 };
      }
      if (pathname === "/api/me/capability-updates") {
        return { count: updatesOutstanding.filter((entry) => entry.canUpdate).length, checkedAt: 1, checking: false, items: updatesOutstanding };
      }
      if (pathname === "/api/me/harness-connectors") return harness;
      if (pathname in API) return structuredClone(API[pathname]);
      throw new Error(`no stand-in for ${pathname}`);
    }),
  };
});
// Browse Bots' pane: what the Bots tab hands it
let paneProps: { tabLabel?: string; focus?: { key: string } | null; sources?: unknown } | null = null;
// 1dc046846: the pane moved into its own lazy module to break the cycle.
vi.mock("./lazy-bot-catalog", async () => {
  const { createElement: h } = await import("react");
  return {
    BotCatalogPane: Object.assign((props: NonNullable<typeof paneProps>) => {
      paneProps = props;
      return h("div", { "data-test-bot-pane": props.focus?.key ?? "" }, props.tabLabel);
    }, { preload: () => Promise.resolve() }),
  };
});

const { PluginsPanel } = await import("./PluginsPanel");
const { PluginsMainView } = await import("./plugins/plugins-page");

let host: HTMLDivElement;
let root: Root;
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const click = async (element: HTMLElement | null) => {
  expect(element).not.toBeNull();
  await act(async () => { element!.click(); });
  await settle();
};
const lastPane = () => paneProps;
/** Type in the one search, as a person does. */
const type = async (text: string) => {
  // [M-20261211-003] the one search sits on the catalog
  if (!$("[data-plugins-search]")) await go("discover");
  const input = $("[data-plugins-search]") as HTMLInputElement;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};
const key = async (name: string) => {
  const input = $("[data-plugins-search]")!;
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  await settle();
};
const groups = () => [...document.querySelectorAll<HTMLElement>("[data-plugins-search-group]")].map((group) => group.getAttribute("data-plugins-search-group"));
/** The view on screen: installed (Yours), discover, bots, pages or sources. */
const selected = () => $("[data-plugins-main]")?.getAttribute("data-plugins-main") ?? null;
const title = () => $("#plugins-title")?.textContent;
/** Out of any page, back to the catalog or the manage page. */
const home = async () => {
  while ($("[data-plugins-subpage]") && $("[data-plugins-back]")) await click($("[data-plugins-back]"));
  if (selected() !== "installed" && selected() !== "discover") await click($("[data-plugins-home]"));
};
/** [M-20261211-003, D-20261206-088] the way a person reaches a view, after the owner's reference (was: "the
 * one list is home, the catalog is + Add"): the window opens on the catalog; "N connected ›" opens the
 * manage page (the old one list, "installed"), whose "‹ Connections" goes back; Bot templates, Pages and
 * Sources are on the catalog's head. */
const go = async (view: "installed" | "discover" | "bots" | "pages" | "sources") => {
  await home();
  if (view === "installed") {
    if (selected() !== "installed") await click($("[data-plugins-connected]"));
    return;
  }
  if (selected() !== "discover") await click($("[data-plugins-home]"));
  if (view === "discover") return;
  if (view === "bots") return click($("[data-plugins-bot-templates]"));
  await click($("[data-plugins-more-button]"));
  await click($(`[data-plugins-view-link="${view}"]`));
};
/** A kind is a section of the one list. Scrolling to it does not hide the others. */
const section = (name: "skills" | "connectors" | "plugins") => document.querySelector<HTMLElement>(`[data-plugins-kind-section="${name}"]`);
const kind = (name: "skills" | "connectors" | "plugins") => {
  section(name)?.scrollIntoView();
};
const installedNames = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>("[data-installed-entry]")].map((row) => row.querySelector("span.truncate")?.textContent);

beforeEach(async () => {
  // any raw request (no server here) answers 404 at once
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "test" }), { status: 404, headers: { "content-type": "application/json" } })));
  setLocale("en");
  try { window.localStorage.clear(); } catch { /* none */ }
  owner = true;
  harness = { manageUrl: "https://claude.ai/customize/connectors", claude: { available: true, connectors: [{ name: "Gmail", status: "connected" }, { name: "Canva", status: "needs_auth" }] }, codex: { available: false } };
  dispatch.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const open = async (personal = false) => {
  await act(async () => { root.render(createElement(PluginsPanel)); });
  await settle();
  if (personal) return;
  await go("installed");
  await home();
};
/** Opened from a bot's page: the window works on that bot (#4453: no scope control, the bot is the scope). */
const openFromBot = async () => {
  await act(async () => root.render(createElement("div")));
  (state as { pluginsBotId: string | null }).pluginsBotId = "bot-a";
  await open(true);
};
const fromBotDone = () => { (state as { pluginsBotId: string | null }).pluginsBotId = null; };

describe("Plugins in the Claude layout (#10941)", () => {
  const draw = async (mainView: boolean) => {
    const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
    await act(async () => { interfaceLayoutChoice.set("claude"); });
    await act(async () => { root.render(mainView ? createElement(PluginsMainView, null, createElement(PluginsPanel)) : createElement(PluginsPanel)); });
    await settle();
  };
  afterEach(async () => {
    const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
    act(() => interfaceLayoutChoice.set("sagax"));
  });
  const panel = () => $("[data-tour='apps-panel']")!;

  it("is a page of the main column as the shell's view: named after its place, keeping no focus to itself, left with Escape", async () => {
    await draw(true);
    expect(panel().getAttribute("role")).toBe("region");
    expect(panel().hasAttribute("aria-modal")).toBe(false);
    expect(panel().parentElement!.className).not.toContain("fixed");
    expect(title()).toBe("Plugins");
    const last = [...panel().querySelectorAll<HTMLElement>("button:not([disabled])")].at(-1)!;
    last.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => { last.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(false);
    dispatch.mockClear();
    await act(async () => { last.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(dispatch).toHaveBeenCalled();
  });

  it("stays the centred window when a profile opens it over itself", async () => {
    await draw(false);
    expect(panel().getAttribute("role")).toBe("dialog");
    expect(panel().getAttribute("aria-modal")).toBe("true");
    expect(panel().parentElement!.className).toContain("fixed");
    expect(title()).toBe("Connections");
  });
});

describe("Plugins, driven like the owner does", () => {
  it("assigns a local library skill without replacing a bot's other skills", async () => {
    const original = API["/api/skills-library"];
    const skill = { name: "proofread", source: "local-import", description: "Review prose", enabled: true, warnings: [], assignedBots: [] };
    API["/api/skills-library"] = { skills: [skill] };
    API["/api/skills-library/proofread"] = { text: "Review prose" };
    API["/api/bots/bot-a/skills"] = { assignedSkills: ["notes"] };
    API["/api/bots/bot-a/skills-library"] = {};
    try {
      await open();
      await click($("[data-plugin-skill]"));
      await click($("[data-bots-for] [role=switch]"));
      expect((await import("@/state/store")).api).toHaveBeenCalledWith("/api/bots/bot-a/skills-library", {
        method: "PUT", body: JSON.stringify({ skills: ["notes", "proofread"] }),
      });
    } finally {
      API["/api/skills-library"] = original;
      delete API["/api/skills-library/proofread"];
      delete API["/api/bots/bot-a/skills"];
      delete API["/api/bots/bot-a/skills-library"];
    }
  });

  it("links just the chosen bots from a personal skill and can take it back from one", async () => {
    owner = false;
    const original = API["/api/me/skills-library"];
    const detail = "/api/me/skills-library/my-writing";
    API[detail] = { text: "---\nname: my-writing\ndescription: Write my notes\n---\nNotes" };
    const extra = ["b", "c", "d"].map(id => ({ ...state.bots[0]!, id: "bot-" + id, name: id, ownerUserId: id === "d" ? "p-2" : "p-1" }));
    state.bots.push(...extra);
    try {
      await open(true);
      await go("installed");
      await click(section("skills")!.querySelector("[data-plugin-skill]"));
      const switches = () => [...host.querySelectorAll("[data-bots-for] [role=switch]")].map(el => el.getAttribute("aria-checked"));
      expect(switches()).toEqual(["false", "false", "false"]);
      const field = $("[data-skill-field=name]") as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "draft");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const choose = async (id: string, assignedBots: typeof state.bots) => {
        const path = "/api/bots/" + id + "/skills/my-writing";
        API[path] = { ok: true };
        API["/api/me/skills-library"] = { skills: [{ name: "my-writing", description: "Write my notes", source: "local-import", enabled: true, warnings: [], assignedBots }] };
        await click($(`[data-bots-for="${id}"] [role=switch]`));
        expect((await import("@/state/store")).api).toHaveBeenCalledWith(path, {
          method: "PATCH", body: JSON.stringify({ personalLink: assignedBots.some(bot => bot.id === id) ? "attach" : "me" }),
        });
      };
      await choose("bot-a", state.bots.slice(0, 1));
      await choose("bot-b", state.bots.slice(0, 2));
      expect(switches()).toEqual(["true", "true", "false"]);
      await choose("bot-a", state.bots.slice(1, 2));
      expect(switches()).toEqual(["false", "true", "false"]);
      expect(field.value).toBe("draft");
      await click($("[data-plugins-back]"));
      expect(section("skills")?.querySelector("[data-row-scope]")?.textContent).toBe("1 bot");
    } finally {
      state.bots.splice(1);
      API["/api/me/skills-library"] = original;
      delete API[detail];
      for (const id of ["bot-a", "bot-b"]) delete API["/api/bots/" + id + "/skills/my-writing"];
    }
  });

  it("opens on Me without an organization permission and keeps its installs separate", async () => {
    owner = false;
    await open(true);
    await go("installed");
    expect($('[data-plugins-scope-note="me"]')).not.toBeNull();
    // #4453: no scope control at all; the window works on the person's own
    expect($("[data-plugins-scope-option]")).toBeNull();
    expect($("[data-plugins-scope]")?.getAttribute("data-plugins-scope")).toBe("me");
    await kind("plugins");
    expect(section("plugins")?.textContent).toContain("Personal Review");
    await kind("skills");
    expect(section("skills")?.textContent).toContain("my-writing");
    expect(section("skills")?.textContent).not.toContain("Personal Review");
    expect(host.textContent).not.toContain("Twilio Docs");
    // [M-20261211-003] "+ Add" sits on the catalog's search row
    await go("discover");
    expect($("[data-plugins-add]")).toBeTruthy();
    await click($("[data-plugins-add]"));
    expect($('[data-plugins-add-action="skill"]')).toBeTruthy();
    await click($("[data-plugins-add]"));
    await go("installed");
    await kind("plugins");
    expect(host.textContent).toContain("Personal Review");
    // opened from a bot's page the window works on that bot alone: the title carries its name
    try {
      await openFromBot();
      await go("installed");
      expect($("[data-plugins-scope]")?.getAttribute("data-plugins-scope")).toBe("bot");
      expect(title()).toBe("Connections \u00b7 Rocket");
      await kind("plugins");
      expect(host.textContent).not.toContain("Personal Review");
    } finally {
      fromBotDone();
    }
  });

  it("#4504: an item with an update says so on its row and in the header; one press updates it, the mark and the count go", async () => {
    owner = false;
    updatePosts.length = 0;
    updatesOutstanding = [{ key: "plugin:me:me:personal-review@my-tools", kind: "plugin", name: "Personal Review", scope: "me", installedVersion: "1.0.0", availableVersion: "1.1.0", updateAvailable: true, updateNotes: "Faster reviews.", canUpdate: true }];
    await open(true);
    await go("installed");
    await kind("plugins");
    expect($("[data-plugins-update-all]")?.getAttribute("aria-label")).toBe("Update all: 1 update");
    const row = $('[data-installed-entry="plugin:personal-review@my-tools"]')!;
    const mark = row.querySelector<HTMLButtonElement>("[data-row-update]")!;
    expect(mark.textContent).toBe("Update");
    // its menu offers Update too
    await click(row.querySelector("[data-entry-menu]"));
    expect(document.querySelector('[data-entry-action="update"]')).not.toBeNull();
    await click(row.querySelector("[data-entry-menu]"));
    // its page: the versions (from, to) and the notes
    await click(row.querySelector("button[aria-label]"));
    expect(host.textContent).toContain("1.0.0 \u2192 1.1.0");
    expect(host.textContent).toContain("Faster reviews.");
    await click($("[data-plugins-back]"));
    updatesOutstanding = [{ key: "plugin:me:me:personal-review@my-tools", kind: "plugin", name: "Personal Review", scope: "me", installedVersion: "1.0.0", availableVersion: "1.1.0", updateAvailable: true, canUpdate: true }];
    await click($('[data-installed-entry="plugin:personal-review@my-tools"] [data-row-update]'));
    expect(updatePosts).toEqual([{ keys: ["plugin:me:me:personal-review@my-tools"] }]);
    // done: the mark and the pill go
    expect($("[data-row-update]")).toBeNull();
    expect($("[data-plugins-update-all]")).toBeNull();
    updatesOutstanding = [];
  });

  it("#4504: the organization's item that has an update shows no mark (the console decides its version), and Update all is in the header only while updates wait", async () => {
    owner = false;
    updatesOutstanding = [{ key: "plugin:organization:organization:x", kind: "plugin", name: "Personal Review", scope: "organization", organization: "required", pinned: "1.0.0", updateAvailable: true, canUpdate: false }];
    await open(true);
    await go("installed");
    await kind("plugins");
    expect($("[data-row-update]")).toBeNull();
    expect($("[data-plugins-update-all]")).toBeNull();
    updatesOutstanding = [];
  });

  it("#4453: a person's plugin says where it is on, has its switch, and a right click opens its menu", async () => {
    owner = false;
    await open(true);
    await go("installed");
    await kind("plugins");
    const row = $('[data-installed-entry="plugin:personal-review@my-tools"]')!;
    expect(row).not.toBeNull();
    // the state icon column, the switch, then "...": the default scope is not printed
    expect(row.querySelector("[data-row-scope]")).toBeNull();
    expect(row.querySelector("[data-row-switch]")?.getAttribute("aria-checked")).toBe("true");
    expect(row.querySelector("[data-entry-menu]")).not.toBeNull();
    // a right click anywhere on the row opens the same menu
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 30 });
    await act(async () => { row.querySelector("span.truncate")!.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    const lines = [...document.querySelectorAll("[data-entry-action]")].map((item) => item.getAttribute("data-entry-action"));
    expect(lines).toEqual(expect.arrayContaining(["off", "detail", "remove"]));
    // a person's plugin is on for all their bots already: no Turn on
    expect(lines).not.toContain("all");
    // See the detail opens the plugin's page
    await click(document.querySelector('[data-entry-action="detail"]'));
    expect($("[data-plugins-subpage]")).not.toBeNull();
  });

  it("shows the reviewed catalog description in French in search results", async () => {
    setLocale("fr");
    await open(true);
    await type("Stripe");
    expect($("[data-plugins-results]")?.textContent).toContain("tes abonnements et la documentation de Stripe");
  });

  // [M-20261211-003, D-20261206-088] was "[M-20261207-078]: one list, catalog from + Add...": the window
  // opens on the reference's catalog; "N connected ›" opens the manage page (the one list), whose back row
  // returns; Bot templates, Pages and Sources are on the catalog's head, each with a way back to it.
  it("[M-20261211-003]: the catalog first; N connected › opens the manage page; Bot templates, Pages and Sources from the catalog's head with a way back", async () => {
    paneProps = null;
    await act(async () => { root.render(createElement(PluginsPanel)); });
    await settle();
    expect(selected()).toBe("discover");
    expect(title()).toBe("Connections");
    expect($("[data-plugins-search]")).not.toBeNull();
    expect($("[data-plugins-bot-templates]")).not.toBeNull();
    expect(document.querySelector("[data-plugins-kind-tab]")).toBeNull();
    expect(document.querySelector("[data-plugins-view]")).toBeNull();
    // the search has the focus on open
    expect(document.activeElement).toBe($("[data-plugins-search]"));
    await click($("[data-plugins-connected]"));
    expect(selected()).toBe("installed");
    expect(title()).toBe("Manage plugins and skills");
    expect([...document.querySelectorAll("[data-plugins-kind-section]")].map((node) => node.getAttribute("data-plugins-kind-section"))).toEqual(["connectors", "plugins"]);
    expect($("[data-plugins-search]")).toBeNull();
    await click($("[data-plugins-home]"));
    expect(selected()).toBe("discover");
    await click($("[data-plugins-more-button]"));
    expect([...document.querySelectorAll("[data-plugins-view-link]")].map((link) => link.getAttribute("data-plugins-view-link"))).toEqual(["pages", "sources"]);
    expect(document.querySelector("[data-plugins-kind-menu]")).toBeNull();
    await click($("[data-plugins-more-button]"));
    for (const view of ["pages", "sources", "bots"] as const) {
      await go(view);
      expect(selected(), view).toBe(view);
      expect($(`[data-plugins-manage="${view}"]`), view).not.toBeNull();
      expect($("[data-plugins-home]")?.textContent, view).toBe("Connections");
    }
    await click($("[data-plugins-home]"));
    expect(selected()).toBe("discover");
    expect($("[data-apps-back]")).toBeNull();
  });

  // [M-20261211-003] a search belongs to the catalog. Left typed, "N connected ›" kept it, the manage
  // page has no field, and a page refused to draw while results existed, so a row opened nothing.
  it("a search left typed is emptied by N connected ›, so a row opens its page", async () => {
    await open();
    await go("discover");
    await type("review");
    expect($("[data-plugins-results]")).not.toBeNull();
    await click($("[data-plugins-connected]"));
    expect(selected()).toBe("installed");
    expect($("[data-plugins-search]")).toBeNull();
    expect($("[data-plugins-results]")).toBeNull();
    await kind("plugins");
    const row = [...document.querySelectorAll<HTMLElement>("[data-installed-entry] button[aria-label]")].find((button) => button.textContent?.includes("GitHub"))!;
    await click(row);
    expect($("[data-plugins-subpage]")).not.toBeNull();
    expect($("[data-plugins-detail-name]")?.textContent).toBe("GitHub");
  });

  it("leaves Escape to the input method while composing in search", async () => {
    await open();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }));
    });
    await settle();
    expect(selected()).toBe("installed");
    await type("review");
    const input = $("[data-plugins-search]") as HTMLInputElement;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }));
    });
    await settle();
    expect(input.value).toBe("review");
  });

  it("gives the catalog menu the first Escape without also closing Connections", async () => {
    await open();
    await go("discover");
    const more = $("[data-plugins-more-button]")!;
    await click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    dispatch.mockClear();
    const escape = () => act(async () => {
      more.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await escape();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "togglePlugins", open: false }));
    await escape();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "togglePlugins", open: false }));
  });

  it("[M-20261211-003]: Escape steps back to the catalog from the manage page, then closes", async () => {
    await open();
    expect(selected()).toBe("installed");
    dispatch.mockClear();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(selected()).toBe("discover");
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "togglePlugins", open: false }));
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "togglePlugins", open: false }));
  });

  it("Bots opens from \"...\" or a search result; the scope is not drawn there; no Browse Bots button (#2104, #4453)", async () => {
    paneProps = null;
    await open();
    expect($('[data-plugins-manage="discover"] [data-plugins-discover] input')).toBeNull();
    expect($("[data-plugins-browse-bots]")).toBeNull();
    expect(host.textContent).not.toContain("Browse bots");
    await type("quill");
    await click($('[data-plugins-search-group="bots"] [role="option"]'));
    expect(selected()).toBe("bots");
    expect($("[data-test-bot-pane]")?.textContent).toBe("Bots");
    expect(lastPane()?.sources).toBeTruthy();
    // the install scope does not apply to bots
    expect($("[data-plugins-scope-slot]")).toBeNull();
    await click($("[data-plugins-home]"));
    expect(["installed", "discover"]).toContain(selected());
    await go("bots");
    expect(selected()).toBe("bots");
  });

  // [M-20261211-003, D-20261206-088] was "...empty, the one list is back": the search is the catalog's, so
  // emptied, the catalog is back
  it("one search looks everywhere, grouped by kind; empty, the catalog is back", async () => {
    await open();
    await go("discover");
    expect(document.querySelectorAll("[data-plugins-search]")).toHaveLength(1);
    await type("review");
    expect($("[data-plugins-results]")).not.toBeNull();
    expect($("[data-plugins-discover]")).toBeNull();
    expect(groups()).toEqual(["plugins", "skills"]);
    await type("quill");
    expect(groups()).toEqual(["bots"]);
    expect($("[data-plugins-search-results]")?.textContent).toContain("Quill");
    await type("weekly");
    expect(groups()).toEqual(["pages"]);
    await type("ops");
    // Ops Flow, its skill (Triage, from example-ops), the example-ops source
    const order = ["plugins", "apps", "skills", "mcp", "bots", "templates", "pages", "sources"];
    expect(groups()).toEqual(order.filter((id) => groups().includes(id)));
    expect(groups()).toContain("plugins");
    expect(groups()).toContain("sources");
    await type("nothing like this");
    expect($("[data-plugins-search-empty]")?.textContent).toContain("Nothing matches");
    await type("");
    expect($("[data-plugins-results]")).toBeNull();
    expect($("[data-plugins-discover]")).not.toBeNull();
  });

  // [M-20261211-003, D-20261206-088] was "...; quiet kinds | Yours/Discover row; head stays out of the scrolling
  // list": the catalog's head scrolls away as the reference's and its search row stays on top (sticky); the
  // category chips are back under it; "N connected ›" is a link to the manage page, no pressed state
  it("#5988: title + N connected › + \"...\"; search row holds search, Bot templates and Add; the chips under it; the search row stays on top", async () => {
    await open();
    await go("discover");
    const head = $("[data-plugins-head]")!;
    expect(head.querySelector("#plugins-title")).not.toBeNull();
    expect(head.querySelector("[data-plugins-connected]")).not.toBeNull();
    expect(head.querySelector("[data-plugins-more-button]")).not.toBeNull();
    expect(head.querySelector("[data-plugins-search]")).toBeNull();
    expect(head.querySelector("[data-plugins-add]")).toBeNull();
    const searchRow = $("[data-plugins-search-row]")!;
    expect(searchRow.querySelector("[data-plugins-search-slot] [data-plugins-search]")).not.toBeNull();
    expect(searchRow.querySelector("[data-plugins-bot-templates]")).not.toBeNull();
    expect(searchRow.querySelector("[data-plugins-add]")).not.toBeNull();
    expect(searchRow.querySelector("[data-plugins-sort-button]")).not.toBeNull();
    expect(searchRow.className).toContain("sticky");
    expect($("[data-plugins-kind-row]")).toBeNull();
    expect($("[data-plugins-chips] [data-plugins-chip=\"all\"]")?.getAttribute("aria-pressed")).toBe("true");
    expect($("[data-plugins-view]")).toBeNull();
    expect(head.querySelector("[data-plugins-connected]")?.hasAttribute("aria-pressed")).toBe(false);
    expect($("[data-plugins-list]")?.contains(searchRow)).toBe(true);
  });

  // [M-20261211-003, D-20261206-088] was "[M-20261207-078]: the connected count filters the one list...": the
  // filter is the manage page's "Connected only" pill now ("N connected ›" opens that page); same state
  it("Connected only filters the manage page and a second click restores it; one search covers every section", async () => {
    owner = false;
    await open(true);
    await go("installed");
    const list = $("[data-plugins-one-list]")!;
    expect([...list.querySelectorAll("[data-plugins-kind-section]")].map((node) => node.getAttribute("data-plugins-kind-section"))).toEqual(["connectors", "plugins", "skills"]);
    const toggle = $("[data-plugins-connected-only]")!;
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    await click(toggle);
    expect($("[data-plugins-connected-only]")?.getAttribute("aria-pressed")).toBe("true");
    expect($('[data-installed-entry="account:claude:Gmail"]')).not.toBeNull();
    expect($('[data-installed-entry="account:claude:Canva"]')).toBeNull();
    await click($("[data-plugins-connected-only]"));
    expect($("[data-plugins-connected-only]")?.getAttribute("aria-pressed")).toBe("false");
    expect($('[data-installed-entry="account:claude:Canva"]')).not.toBeNull();
    await type("Gmail");
    expect($("[data-plugins-search-results]")?.textContent).toContain("Gmail");
    expect(groups()).toContain("apps");
    await type("personal-review");
    expect($("[data-plugins-search-results]")?.textContent).toContain("personal-review");
    expect(groups()).toContain("plugins");
    await type("my-writing");
    expect($("[data-plugins-search-results]")?.textContent).toContain("my-writing");
    expect(groups()).toContain("skills");
    await type("");
    expect($("[data-plugins-discover]")).not.toBeNull();
  });

  // [M-20261211-003, D-20261206-088] the filter is the manage page's "Connected only" and "+ Add" sits on the
  // catalog: a server's form opens on the manage page, the filter still pressed
  it("an add or paste form stays visible while the connected filter is pressed", async () => {
    await open();
    await go("installed");
    await click($("[data-plugins-connected-only]"));
    expect($("[data-plugins-connected-only]")?.getAttribute("aria-pressed")).toBe("true");
    expect($("[data-mcp-editor-cancel]")).toBeNull();
    await go("discover");
    await click($("[data-plugins-add]"));
    await click($('[data-plugins-add-action="server"]'));
    expect(selected()).toBe("installed");
    expect($("[data-plugins-connected-only]")?.getAttribute("aria-pressed")).toBe("true");
    expect($("[data-mcp-editor-cancel]")).not.toBeNull();
    expect(host.textContent).toContain("Add MCP server");
    await click($("[data-mcp-editor-cancel]"));
    expect($("[data-mcp-editor-cancel]")).toBeNull();
    await go("discover");
    await click($("[data-plugins-add]"));
    await click($('[data-plugins-add-action="paste"]'));
    expect($("[data-plugins-connected-only]")?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[aria-label='Paste config']")).not.toBeNull();
  });

  it("the keyboard: arrows light a row, Enter opens it (a bot opens on its page in Bots), Escape empties first", async () => {
    paneProps = null;
    await open();
    await type("quill");
    const input = $("[data-plugins-search]")!;
    expect(input.getAttribute("role")).toBe("combobox");
    await key("ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe("connect-apps-result-0");
    expect($("#connect-apps-result-0")?.getAttribute("aria-selected")).toBe("true");
    await key("Enter");
    expect(selected()).toBe("bots");
    expect(lastPane()?.focus?.key).toBe("bot:bot-c");
    // back on the list, the field is empty
    await click($("[data-plugins-home]"));
    expect(($("[data-plugins-search]") as HTMLInputElement).value).toBe("");
    // Escape with text empties the field and keeps the window open
    await type("review");
    dispatch.mockClear();
    await key("Escape");
    expect(($("[data-plugins-search]") as HTMLInputElement).value).toBe("");
    expect(dispatch).not.toHaveBeenCalled();
    expect($("[data-plugins-results]")).toBeNull();
  });

  it("a result opens its page or its view: a plugin its page, a page and a source their view", async () => {
    await open();
    await type("code review");
    await click($('[data-plugins-search-group="plugins"] [role="option"]'));
    expect($("[data-plugins-subpage]")).not.toBeNull();
    expect(host.textContent).toContain("Code Review");
    await home();
    await type("weekly");
    await click($('[data-plugins-search-group="pages"] [role="option"]'));
    expect(selected()).toBe("pages");
    await home();
    await type("example-ops");
    await click($('[data-plugins-search-group="sources"] [role="option"]'));
    expect(selected()).toBe("sources");
  });

  it("Pages opens from \"...\": the way to Your apps there, nothing about pages left in Yours, no scope (#2104, #4453)", async () => {
    await open();
    await go("installed");
    expect($("[data-plugins-pages]")).toBeNull();
    expect($('[data-plugins-manage="installed"]')?.textContent).not.toContain("Your apps");
    expect($('[data-plugins-manage="installed"] [data-settings-card="pages"]')).toBeNull();
    await go("pages");
    expect($('[data-plugins-manage="pages"] [data-settings-card="pages"]')).not.toBeNull();
    // the person's pages are on their own page (the account menu): this tab
    // leads there and lists none of them a second time
    expect($('[data-plugins-manage="pages"]')?.textContent).toContain("Your apps");
    expect($('[data-plugins-manage="pages"] [data-pages-open-page]')?.textContent).toBe("Open My apps");
    expect($('[data-plugins-manage="pages"]')?.textContent).not.toContain("Weekly KPIs");
    expect($("[data-plugins-scope-slot]")).toBeNull();
  });

  it("every option once: no scope bar, one refresh, one + Add by kind, no service pills, one Manage per engine (#2104, #4453)", async () => {
    await open();
    // [M-20261211-003] the title bar's "..." and "+ Add" are the catalog's
    await go("discover");
    expect(document.querySelectorAll("[data-plugins-scope-bar]")).toHaveLength(0);
    // Refresh left the header: it is the first line of the title bar's "..." menu
    expect(document.querySelectorAll('button[aria-label^="Refresh"]')).toHaveLength(0);
    expect($("[data-plugins-refresh]")).toBeNull();
    await click($("[data-plugins-more-button]"));
    expect([...document.querySelectorAll('[role="menu"] [role="menuitem"]')][0]?.getAttribute("data-plugins-refresh")).toBe("");
    expect([...document.querySelectorAll('[role="menu"] [role="menuitem"]')][0]?.textContent).toBe("Refresh");
    await click($("[data-plugins-more-button]"));
    expect(document.querySelectorAll("[data-plugins-add]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-plugins-add-server]")).toHaveLength(0);
    expect(document.querySelectorAll("[data-plugins-new-skill]")).toHaveLength(0);
    expect(document.querySelectorAll("[data-accounts-service-pill]")).toHaveLength(0);
    expect(document.querySelectorAll("[data-connect-from-engine]")).toHaveLength(0);
    expect(host.textContent).not.toContain("See all");
    // Manage on <engine> lives in each account row's menu on the manage page, and once per engine on Discover's section heads (#2306)
    await go("installed");
    await kind("connectors");
    expect(document.querySelectorAll("[data-harness-manage]")).toHaveLength(0);
    await go("discover");
    const addMenu = async () => {
      await click($("[data-plugins-add]"));
      const ids = [...document.querySelectorAll("[data-plugins-add-action]")].map((item) => item.getAttribute("data-plugins-add-action"));
      return ids;
    };
    // one menu: every kind's ways, each once, in kind order; [M-20261211-003, D-20261206-088] "From the
    // catalog" and "From a marketplace" are gone: they led to the catalog the menu sits on
    expect(await addMenu()).toEqual(["connections", "my-connections", "server", "paste", "url", "marketplace", "skill"]);
    await click($('[data-plugins-add-action="marketplace"]'));
    expect(selected()).toBe("sources");
    await go("discover");
    await addMenu();
    await click($('[data-plugins-add-action="server"]'));
    expect(selected()).toBe("installed");
    expect($("[data-plugins-add-action]")).toBeNull();
    expect(host.textContent).toContain("Add MCP server");
  });

  it("#4453: each kind's section lists its own rows", async () => {
    await open();
    await go("installed");
    expect($("[data-plugins-kind-count]")).toBeNull();
    // GitHub, Code Review, Frontend Design, Ops Flow are plugins; Twilio Docs and the engine accounts' rows connectors
    expect(section("plugins")!.querySelectorAll("[data-installed-entry]")).toHaveLength(4);
    expect(section("connectors")!.querySelectorAll("[data-installed-entry]").length).toBeGreaterThanOrEqual(3);
  });

  it("opens a pinned account connector directly over Manage", async () => {
    try {
      Object.assign(state, { pluginsPage: "manage", pluginsFocusApps: ["account:Gmail"] });
      await open(true);
      expect($('[data-account-page="claude:Gmail"]')).not.toBeNull();
      await click($("[data-plugins-back]"));
      expect(selected()).toBe("installed");
    } finally {
      Object.assign(state, { pluginsPage: null, pluginsFocusApps: null });
    }
  });

  it("an old link to My accounts or Providers opens Manage, with the Providers section; a link to the pages opens Pages", async () => {
    try {
      for (const old of ["accounts", "providers"]) {
        (state as { pluginsPage: string | null }).pluginsPage = old;
        await open();
        if (selected() !== "installed") await go("installed");
        expect(selected()).toBe("installed");
        expect($("#connections-section-connectors")).not.toBeNull();
        expect($('[data-plugins-manage="installed"] [data-plugins-providers]')).not.toBeNull();
        expect($('[data-plugins-manage="installed"] [data-installed-entry^="account:"]')).not.toBeNull();
        await act(async () => root.render(createElement("div")));
      }
      owner = false;
      for (const kindName of ["skills", "connectors", "plugins"] as const) {
        (state as { pluginsPage: string | null }).pluginsPage = kindName;
        await open(true);
        expect(selected()).toBe("installed");
        expect($(`#connections-section-${kindName}`)).not.toBeNull();
        await act(async () => root.render(createElement("div")));
      }
      (state as { pluginsPage: string | null }).pluginsPage = "pages";
      await open(true);
      expect(selected()).toBe("pages");
      expect($('[data-plugins-manage="pages"]')?.textContent).toContain("Your apps");
      await act(async () => root.render(createElement("div")));
      (state as { pluginsPage: string | null }).pluginsPage = "bots";
      await open(true);
      expect(selected()).toBe("bots");
      expect($("[data-plugins-home]")).not.toBeNull();
    } finally {
      (state as { pluginsPage: string | null }).pluginsPage = null;
    }
  });

  // [M-20261211-003] every way in, old → new: a plain open (the sidebar, the palette, the tour, a record's
  // Connect, the wizard's Tools, a bot's Add > Apps) lands on the catalog; "manage" (a pod's Manage) on the
  // manage page; a kind (Skills in a profile) on its section of the manage page; "mac-messages" (the bot
  // profile's Messages) on the Messages page; the old Providers links, Pages, Sources and Bots as before
  it("every way in lands on its new screen", async () => {
    try {
      const landing = async (page: string | null) => {
        (state as { pluginsPage: string | null }).pluginsPage = page;
        await act(async () => { root.render(createElement(PluginsPanel)); });
        await settle();
        const where = $("[data-plugins-subpage] [data-messages-setup]") ? "mac-messages" : selected();
        await act(async () => root.render(createElement("div")));
        return where;
      };
      expect(await landing(null)).toBe("discover");
      expect(await landing("manage")).toBe("installed");
      expect(await landing("mac-messages")).toBe("mac-messages");
      for (const page of ["skills", "connectors", "plugins", "providers"]) expect(await landing(page), page).toBe("installed");
      expect(await landing("pages")).toBe("pages");
      expect(await landing("sources")).toBe("sources");
      expect(await landing("bots")).toBe("bots");
    } finally {
      (state as { pluginsPage: string | null }).pluginsPage = null;
    }
  });

  it("keeps search + Bot templates + Add on the search row; kinds | Yours/Discover quiet; no scope anywhere, Sources included (#4453, #5988)", async () => {
    await open();
    // [M-20261211-003, D-20261206-088] the search row is the catalog's, with the reference's chips under it
    await go("discover");
    expect($("[data-plugins-scope-bar]")).toBeNull();
    expect($("[data-plugins-scope-slot]")).toBeNull();
    expect($("[data-plugins-kind-row]")).toBeNull();
    expect($("[data-plugins-chips]")).not.toBeNull();
    expect($("[data-plugins-view]")).toBeNull();
    expect($("[data-plugins-search-row] [data-plugins-search]")).not.toBeNull();
    expect($("[data-plugins-search-row] [data-plugins-add]")).not.toBeNull();
    expect($("[data-plugins-bot-templates]")).not.toBeNull();
    // the filter is Discover's alone; the sort trails inside the search field
    expect($("[data-plugins-filter]")).toBeNull();
    expect($("[data-plugins-sort]")).not.toBeNull();
    await go("sources");
    expect($("[data-plugins-scope-bar]")).toBeNull();
    expect($("[data-plugins-scope-slot]")).toBeNull();
  });

  it("Yours: one row per installed thing in its kind, each with its real mark; the puzzle only without one", async () => {
    await open();
    await go("installed");
    await kind("connectors");
    // a server, then the engine accounts' connectors, connected first (#2306)
    const connectors = section("connectors")!;
    expect(installedNames(connectors)[0]).toBe("Twilio Docs");
    expect(connectors.querySelectorAll("[data-installed-entry]")[1]?.getAttribute("data-installed-entry")).toBe("account:claude:Gmail");
    await kind("plugins");
    const plugins = section("plugins")!;
    const rows = [...plugins.querySelectorAll<HTMLElement>("[data-installed-entry]")];
    expect(installedNames(plugins)).toEqual(["Code Review", "Frontend Design", "GitHub", "Ops Flow"]);
    const mark = (name: string) => {
      const row = rows.find((candidate) => candidate.querySelector("span.truncate")?.textContent === name)!;
      const framed = row.querySelector("iframe[data-outside-picture]");
      if (framed) return framed.getAttribute("data-outside-picture");
      const img = row.querySelector("img");
      return img ? img.getAttribute("src") : row.querySelector("svg.lucide-puzzle") ? "puzzle" : "other";
    };
    expect(mark("GitHub")).toContain("github.com");
    expect(mark("Frontend Design")).toContain("design.example.com");
    expect(mark("Ops Flow")).toBe("https://ops.example.com/icon.png");
    // a homepage that is only its repository on a code host is not its mark
    expect(mark("Code Review")).toBe("puzzle");
  });

  it("a click on the GitHub row itself opens its page over the pane: a back button to its kind, the name once", async () => {
    await open();
    await go("installed");
    await kind("plugins");
    const row = () => [...document.querySelectorAll<HTMLElement>("[data-installed-entry] button[aria-label]")].find((button) => button.textContent?.includes("GitHub"))!;
    const openerKey = row().closest("[data-installed-entry]")!.getAttribute("data-installed-entry");
    row().focus();
    await click(row());
    expect($("[data-plugins-subpage]")).not.toBeNull();
    expect(selected()).toBe("installed");
    expect($("[data-plugins-back]")?.getAttribute("aria-label")).toBe("Back to Plugins");
    expect($("[data-plugins-detail-name]")?.textContent).toBe("GitHub");
    // the real mark, not the generic plugin piece: since #10462 the domain's
    // mark comes from this server (data-plugin-site-icon), not an outside
    // picture service; a mark this server cannot give stays the server's ask,
    // then falls back to the tile (PluginParts.dom.test.ts)
    expect($("[data-plugins-detail-head] img[data-plugin-site-icon]")).not.toBeNull();
    expect($("[data-plugins-detail-meta]")?.textContent).toMatch(/^from anthropics\/claude-plugins-official/);
    expect([...document.querySelectorAll("[data-install-state]")].map((node) => node.textContent)).toEqual(["Installed for everyone", "Not installed on Rocket"]);
    // back to the list: the focus returns to the row that opened the page
    await click($("[data-plugins-back]"));
    expect($("[data-plugins-subpage]")).toBeNull();
    expect($('[data-plugins-manage="installed"]')).not.toBeNull();
    await act(async () => { await new Promise((done) => setTimeout(done, 80)); });
    expect(document.activeElement?.closest("[data-installed-entry]")?.getAttribute("data-installed-entry")).toBe(openerKey);
    // opened from a bot's page: its main action beside the name
    try {
      await openFromBot();
      await home();
    } finally {
      fromBotDone();
    }
    await type("github");
    await click($('[data-plugins-search-group="plugins"] [role="option"]'));
    expect($("[data-plugins-detail-primary]")?.textContent).toBe("Install for Rocket");
  });

  it("going back cancels the panel's pending look for the opener row: it never outlives the panel (#6986)", async () => {
    await open();
    await go("installed");
    await kind("plugins");
    const row = [...document.querySelectorAll<HTMLElement>("[data-installed-entry] button[aria-label]")].find((button) => button.textContent?.includes("GitHub"))!;
    row.focus();
    await click(row);
    expect($("[data-plugins-subpage]")).not.toBeNull();
    // Scheduled looks are captured instead of run: what stays pending is exactly the panel's poll.
    const pending = new Map<number, { fn: (...args: unknown[]) => void }>();
    let nextId = 1;
    const schedule = vi.spyOn(window, "setTimeout").mockImplementation(((fn: (...args: unknown[]) => void) => {
      const id = nextId++;
      pending.set(id, { fn });
      return id;
    }) as typeof window.setTimeout);
    const cancel = vi.spyOn(window, "clearTimeout");
    try {
      await act(async () => { $("[data-plugins-back]")!.click(); });
      const looks = [...pending.entries()].filter(([, entry]) => entry.fn.name === "look");
      expect(looks).toHaveLength(1);
      // A look left running fires once the panel's window is gone and throws
      // there: closing the panel cancels its pending look.
      await act(async () => root.unmount());
      expect(cancel.mock.calls.some(([id]) => looks.some(([lookId]) => id === lookId))).toBe(true);
    } finally {
      schedule.mockRestore();
      cancel.mockRestore();
    }
  });

  it("Manage > engine accounts: Claude beside Grok when its connectors cannot be read, with why and Connect Claude", async () => {
    harness = { manageUrl: "https://claude.ai/customize/connectors", claude: { available: false, reason: "not_signed_in", connectors: [] }, codex: { available: false } };
    await open();
    await go("installed");
    await kind("connectors");
    expect($("[data-accounts-service-pill]")).toBeNull();
    expect($("[data-harness-group]")).toBeNull();
    expect($('[data-harness-notice="not_signed_in"]')?.textContent).toContain("not signed in to Claude");
    await click($('[data-harness-setup="claude"]'));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "togglePlugins", open: false }));
    // D-20261211-004: Connect Claude opens engines, and PAGE_MOVES is the one
    // map that sends that former page to Account > Connected accounts. The
    // Connections window follows that same map [M-20261211-003], not a
    // hardcoded page id. The expectation named the old Providers page.
    // Changed on purpose [D-20261206-088].
    const moved = PAGE_MOVES.engines;
    expect(moved?.section).toBe("account");
    expect(moved?.subPage).toBe("providers.models");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "toggleAppSettings", open: true, section: moved?.section, subPage: moved?.subPage }));
  });

  it("Manage > engine accounts: the Claude account's connectors listed like Grok's when they are read", async () => {
    await open();
    await go("installed");
    await kind("connectors");
    expect($('[data-installed-entry="account:claude:Gmail"]')).not.toBeNull();
    if ($("[data-plugins-show-all]")) await click($("[data-plugins-show-all]"));
    expect($('[data-installed-entry="account:claude:Canva"] [data-harness-signin][data-harness-status="needs_auth"]')).not.toBeNull();
    expect($("[data-harness-notice]")).toBeNull();
  });

  it("GitHub lives on the GitHub plugin's page: not in the engine accounts; Sources and the plugin's server lead there", async () => {
    const servers = (API["/api/mcp/servers"] as { servers: Array<Record<string, unknown>> }).servers;
    const plugin = servers.find((server) => server.name === "github-github")!;
    plugin.github = "missing";
    const githubRow = () => [...document.querySelectorAll<HTMLElement>("[data-installed-entry] button[aria-label]")].find((button) => button.textContent?.includes("GitHub"))!;
    try {
      await open();
      // the engine accounts: no GitHub card nor section
      await go("installed");
      await kind("plugins");
      expect($('[data-accounts-service-pill="github"]')).toBeNull();
      expect($("[data-plugins-github-card]")).toBeNull();
      expect($("[data-accounts-github]")).toBeNull();
      // Manage > GitHub: the plugin's page holds the connection, first
      await click(githubRow());
      expect($("[data-plugins-detail]")?.getAttribute("data-plugins-detail")).toBe("plugin:github@claude-plugins-official");
      expect($("[data-plugins-detail] [data-accounts-github]")).not.toBeNull();
      // no link to itself
      expect($("[data-plugin-github-account]")).toBeNull();
      // Sources: one row that opens that same page, in Sources
      await go("sources");
      expect($("[data-plugins-marketplaces]")).not.toBeNull();
      expect($('[data-plugins-manage="sources"] [data-accounts-github]')).toBeNull();
      await click($("[data-plugins-sources-github-open]"));
      expect(selected()).toBe("sources");
      expect($("[data-plugins-detail]")?.getAttribute("data-plugins-detail")).toBe("plugin:github@claude-plugins-official");
      expect($("[data-accounts-github]")).not.toBeNull();
      // the plugin's server page: Open the GitHub plugin leads there too
      await go("installed");
      await click(githubRow());
      // [M-20261211-003, D-20261206-088] was "behind the collapsed Tools card": the plugin's page stacks its
      // Connectors card, the server one of its rows
      await click([...document.querySelectorAll<HTMLElement>("[data-plugin-detail-panel='connectors'] [data-detail-connector] button")].find((button) => button.textContent?.includes("github-github")) ?? null);
      expect($("[data-plugins-detail]")?.getAttribute("data-plugins-detail")).toBe("mcp:github-github");
      expect($("[data-mcp-open-github]")?.textContent).toBe("Open the GitHub plugin");
      await click($("[data-mcp-open-github]"));
      expect($("[data-plugins-detail]")?.getAttribute("data-plugins-detail")).toBe("plugin:github@claude-plugins-official");
      expect($("[data-accounts-github]")).not.toBeNull();
    } finally {
      delete plugin.github;
    }
  });

  it("no marketplace has the GitHub plugin: Sources opens a GitHub page of its own with the same connection", async () => {
    const markets = API["/api/marketplaces"] as { marketplaces: Array<{ plugins: Array<{ name: string }> }> };
    const saved = structuredClone(markets);
    markets.marketplaces[0]!.plugins = markets.marketplaces[0]!.plugins.filter((entry) => entry.name !== "github");
    try {
      await open();
      await go("sources");
      await click($("[data-plugins-sources-github-open]"));
      expect($("[data-plugins-github-page] [data-accounts-github]")).not.toBeNull();
      expect($("[data-plugins-page-title]")?.textContent).toBe("GitHub");
      await click($("[data-plugins-back]"));
      expect($('[data-plugins-manage="sources"]')).not.toBeNull();
    } finally {
      Object.assign(markets, saved);
    }
  });
});

describe("githubPluginKey: the page that holds the GitHub connection", () => {
  const item = (fields: Record<string, unknown>) => ({ kind: "plugin", name: "x", source: "m", status: "available", ...fields }) as never;
  it("the plugin named github, an installed one first; else one whose server reads the GitHub account; else none", async () => {
    const { githubPluginKey } = await import("./PluginsPanel");
    expect(githubPluginKey([])).toBeNull();
    expect(githubPluginKey([
      item({ key: "plugin:github@b", id: "github@b", installed: false }),
      item({ key: "plugin:github@a", id: "github@a", installed: true }),
    ])).toBe("plugin:github@a");
    expect(githubPluginKey([
      item({ key: "plugin:tools@a", id: "tools@a", installed: true }),
      { key: "mcp:tools-gh", kind: "mcp", id: "tools-gh", name: "tools-gh", parent: "plugin:tools@a", githubAccount: "connected" } as never,
    ])).toBe("plugin:tools@a");
    expect(githubPluginKey([item({ key: "plugin:tools@a", id: "tools@a", installed: true })])).toBeNull();
  });
});
