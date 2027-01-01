import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildPluginItems, type PluginItem } from "@/lib/plugins-model";
import { GROK_CLOUD_CONNECTORS } from "../../shared/grok-cloud-connectors";
import { grokConnectorDetail, grokRowAction, openGrokConnectors } from "./PluginsPanel";
import { ConnectAppsView, type ConnectAppsViewProps } from "./plugins/ConnectAppsView";
import { PluginPageHeader } from "./plugins/PluginParts";
import * as pluginsPage from "./plugins/plugins-page";
import { DiscoverView, type DiscoverViewProps } from "./plugins/DiscoverView";
import { discoverItems } from "@/lib/installed-model";
import { PluginDetailView } from "./plugins/PluginDetailView";
import { SkillPage } from "./plugins/SkillPage";

const items = buildPluginItems({
  servers: [{ name: "glitcho", enabled: true, url: "https://qc1.example.net/mcp", auth: "connected" }],
  featured: [{ id: "linear", name: "Linear", description: "Issues", url: "https://mcp.linear.app/mcp", domain: "linear.app", auth: "oauth" }],
  skills: [{ name: "release-notes", description: "Writes notes", source: "local-import", enabled: true }],
});
const noop = () => {};
vi.mock("@/state/store", () => ({ api: vi.fn(() => new Promise(() => {})), useStore: () => ({ state: {}, dispatch: vi.fn() }) }));

beforeEach(() => vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop }));
afterEach(() => vi.unstubAllGlobals());

describe("Plugins panel views", () => {
  const discoverProps: DiscoverViewProps = {
    items, filter: "all", onFilter: noop, type: "any", onType: noop,
    sourceLabel: (source: string) => source, onOpenItem: noop,
    renderAction: (item: PluginItem) => item.action ? createElement("button", { type: "button" }, item.action === "connect" ? "Connect" : "Add") : null,
  };
  const page = (overrides: Partial<ConnectAppsViewProps> = {}) => renderToStaticMarkup(createElement(ConnectAppsView, {
    tab: "discover", onTab: noop, kind: "connectors", kindCounts: { skills: 3, connectors: 2, plugins: 0 }, refreshing: false, onRefresh: noop,
    discover: createElement(DiscoverView, discoverProps), installed: "INSTALLED", pages: "PAGES", sources: "SOURCES", ...overrides,
  }));

  it("clears the drawer button only on the installed connectors page", () => {
    expect(page({ tab: "installed" })).not.toContain("max-drawer:pl-13");
    const mode = vi.spyOn(pluginsPage, "usePluginsAsPage").mockReturnValue(true);
    try {
      for (const props of [{ named: true }, { stuckTitle: null }]) {
        const header = renderToStaticMarkup(createElement(PluginPageHeader, { title: "Demo", onBack: noop, ...props }));
        expect(header).toMatch(/class="[^"]*max-drawer:pl-13[^"]*" data-plugins-page-bar/);
      }
      expect(page({ tab: "installed" })).toMatch(/class="[^"]*max-drawer:pl-13[^"]*" data-plugins-manage-bar/);
    } finally {
      mode.mockRestore();
    }
  });

  // [M-20261211-003, D-20261206-088] was "[M-20261207-078]: Connections title + N connected toggle...; no
  // category pills": the owner's reference opens on the catalog, with its category chips; "N connected ›"
  // opens the manage page ("Manage plugins and skills") instead of filtering one list.
  it("[M-20261211-003]: the catalog: title, N connected ›, \"...\"; full-width search + Bot templates + Add; the category chips; no kind tabs, no Yours/Discover", () => {
    const html = page({
      tab: "discover",
      search: createElement("input", { "data-plugins-search": "", placeholder: "ONE SEARCH" }),
      manageActions: createElement("button", { "data-test-add": "" }),
      sortControl: createElement("button", { "data-test-sort": "" }),
      connected: { count: 2, icons: items.filter((item) => item.status === "connected").slice(0, 2) },
      categoryPills: {
        chips: ["all", "productivity"] as const,
        more: ["data"] as const,
        filter: "all" as const,
        onPick: noop,
        label: (chip: string) => chip,
        extra: { id: "mac", label: "Mac", active: false, onPick: noop },
      },
    });
    expect(html).toMatch(/id="plugins-title"[^>]*>Connections<\/h2>/);
    // the reference's chips: All, Mac, the main categories, More
    expect(html).toMatch(/data-plugins-chips[\s\S]*?data-plugins-chip="all"[\s\S]*?data-plugins-chip="mac"[\s\S]*?data-plugins-chip="productivity"[\s\S]*?data-plugins-more-chips/);
    expect(html).toMatch(/data-plugins-chip="all"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-plugins-chip="all"/);
    expect(html).not.toContain("data-plugins-kind-tab");
    expect(html).not.toContain("data-plugins-kind-row");
    expect(html).not.toContain("data-plugins-view=");
    expect(html).not.toContain("Manage plugins and skills");
    expect(html).toContain("data-plugins-connected");
    expect(html).not.toMatch(/data-plugins-connected[^>]*aria-pressed/);
    expect(html).toMatch(/data-plugins-connected[\s\S]*?2 connected/);
    expect(html).toContain("data-plugins-more-button");
    expect(html).toMatch(/data-plugins-search-row[\s\S]*?data-plugins-search-slot[\s\S]*?ONE SEARCH[\s\S]*?data-plugins-bot-templates[\s\S]*?data-test-add/);
    expect(html.match(/data-plugins-search=""/g)).toHaveLength(1);
    expect(html).toMatch(/data-plugins-search-slot[\s\S]*?data-test-sort/);
    expect(html).not.toContain("data-plugins-kind-count");
    expect(html).not.toContain("data-plugins-refresh");
    expect(html).not.toContain("data-plugins-scope-slot");
    expect(html).toContain("data-plugins-discover");
    // the search row stays on top of the scrolled catalog: it is sticky inside the one scrolling list
    expect(html).toMatch(/class="[^"]*sticky top-0[^"]*"[^>]*data-plugins-search-row/);
    expect(page({ tabs: ["installed", "discover"], tab: "discover" })).toContain("data-plugins-more-button");
    expect(page({ tabs: ["installed", "discover"], tab: "discover" })).not.toContain("data-plugins-bot-templates");
    // the manage page: "‹ Connections" back to the catalog, its title, what is installed
    const manage = page({ tab: "installed" });
    expect(manage).toContain("INSTALLED");
    expect(manage).toMatch(/id="plugins-title"[^>]*>Manage plugins and skills</);
    expect(manage).toMatch(/data-plugins-home[^>]*>[\s\S]*?Connections/);
    expect(manage).not.toContain("data-plugins-search");
    expect(manage).not.toContain("data-plugins-discover");
    // the old filter control is not drawn; the sort stays by the search
    expect(page({ tab: "discover", search: createElement("input", { "data-plugins-search": "" }), filterControl: createElement("button", { "data-test-filter": "" }) })).not.toContain("data-test-filter");
    const results = page({ tab: "discover", results: "RESULTS" });
    expect(results).toContain("data-plugins-results");
    expect(results).toContain("RESULTS");
    expect(results).not.toContain("data-plugins-discover");
    const bots = page({ tab: "bots", bots: "BOTS" });
    expect(bots).toContain("BOTS");
    expect(bots).toMatch(/data-plugins-manage="bots"/);
    expect(bots).toMatch(/data-plugins-home[^>]*>[\s\S]*?Connections/);
    expect(bots).not.toContain("data-apps-back");
    expect(page({ tab: "sources" })).toContain("SOURCES");
    expect(page({ tab: "pages" })).toContain("PAGES");
  });

  // [M-20261211-003, D-20261206-088] was "...every category pill...": the chips are the catalog's head
  // (ConnectAppsView), the featured banner is gone (the reference has none), the rows are the reference's
  it("Discover: no search of its own, no chip row of its own and no Browse Bots button, sections in two columns of rows, no banner (#2948)", () => {
    const html = renderToStaticMarkup(createElement(DiscoverView, discoverProps));
    expect(html).not.toContain("placeholder=");
    expect(html).not.toContain("data-plugins-search");
    expect(html).not.toContain("Browse Bots");
    expect(html).not.toContain("data-plugins-chip=");
    expect(html).not.toContain("data-plugins-more-chips");
    expect(html).not.toContain("data-featured-banner");
    // two columns of rows, one when the list is narrow
    expect(html).toContain("@container -mx-3 grid grid-cols-2");
    expect(html).not.toContain("auto-fill");
    expect(html).toMatch(/data-plugin-row="featured:linear"[\s\S]*?>Connect</);
    expect(html).not.toContain("data-plugins-browse-bots");
    expect(html).not.toMatch(/Browse bots/i);
  });

  it("[M-20261211-003] a bundle the organization offers carries the Team badge; the catalog's own rows do not", () => {
    const bundle = { key: "vendor:harbor", kind: "plugin" as const, id: "harbor", name: "Harbor Suite", description: "Service desk", category: "other" as const, installed: false, status: "available" as const, action: "add" as const, source: "console" };
    const html = renderToStaticMarkup(createElement(DiscoverView, { ...discoverProps, bundleCards: [{ item: bundle, from: "2 connectors", title: "From Console", onOpen: noop, action: null }] }));
    expect(html).toMatch(/data-plugin-row="vendor:harbor"[\s\S]*?Harbor Suite<\/span>[\s\S]*?data-team-badge[^>]*>[\s\S]*?Team</);
    expect(html).not.toMatch(/data-plugin-row="featured:linear"[\s\S]*?data-team-badge[\s\S]*?data-plugin-row="vendor:harbor"/);
  });

  it("[M-20261211-003] This Mac: a section after Recommended; the Mac chip shows it alone with the way to the other devices", () => {
    const mac = createElement("section", { "data-plugins-mac": "catalog" }, "MAC");
    const html = renderToStaticMarkup(createElement(DiscoverView, { ...discoverProps, macApps: mac }));
    const sections = [...html.matchAll(/data-plugins-(?:section|mac)="([^"]+)"/g)].map((match) => match[1]);
    expect(sections.indexOf("catalog")).toBeGreaterThan(-1);
    expect(sections.indexOf("catalog")).toBeLessThan(sections.findIndex((id) => id !== "recommended" && id !== "catalog"));
    const alone = renderToStaticMarkup(createElement(DiscoverView, { ...discoverProps, macApps: mac, macOnly: true }));
    expect(alone).toContain("data-plugins-mac-only");
    expect(alone).toContain("MAC");
    expect(alone).not.toContain("data-plugin-row");
  });

  it("Recommended for you is the first section, with each pick's why on the shared row (#4207); no From Sagax (#4453)", () => {
    const rows = buildPluginItems({
      featured: [
        { id: "linear", name: "Linear", description: "Issues", url: "https://mcp.linear.app/mcp", domain: "linear.app", auth: "oauth" },
        { id: "slack", name: "Slack", description: "Channels", url: "https://mcp.slack.com/mcp", domain: "slack.com", auth: "oauth" },
        { id: "stripe", name: "Stripe", description: "Payments", url: "https://mcp.stripe.com", domain: "stripe.com", auth: "oauth" },
      ],
      tailscale: { description: "Private network", connected: false },
    });
    const html = renderToStaticMarkup(createElement(DiscoverView, {
      ...discoverProps, items: rows, owned: ["Stripe"],
    }));
    const sections = [...html.matchAll(/data-plugins-section="([^"]+)"/g)].map((match) => match[1]);
    // [M-20261211-003, D-20261206-088] was "both are slides of the one featured block, none is left for a
    // shelf": the reference has no banner; the two curated picks are Recommended's rows, first
    expect(sections[0]).toBe("recommended");
    expect(sections).not.toContain("featured");
    expect(sections).not.toContain("from-sagax");
    const featured = html.slice(html.indexOf('data-plugins-section="recommended"'));
    // the basics first (chat before tickets), what the person has left out, the private network tool not picked
    expect(featured).toMatch(/data-plugin-row="featured:slack"[\s\S]*?data-plugin-row="featured:linear"/);
    expect(featured).not.toContain("featured:tailscale");
    expect(featured).toContain("Reads and posts in your team&#x27;s chat and meetings");
    expect(featured).toMatch(/>Connect</);
    // an account connector counts only once connected: one waiting for a sign-in leaves chat open
    const teams = (status: "connected" | "needs_auth") => [{
      group: { id: "claude" as const, name: "Claude", source: "From Anthropic", manageUrl: "", connectors: [] },
      rows: [{ key: "claude:Microsoft Teams", engine: "claude" as const, provider: "Claude", name: "Microsoft Teams", status, manageUrl: "", category: "communication" as const, capabilities: ["teams" as const] }],
    }];
    // the picks: the featured banner and the recommended shelf
    const shelfOf = (markup: string) => markup.split('data-plugins-section="').slice(1)
      .filter((part) => part.startsWith("featured") || part.startsWith("recommended"))
      .flatMap((part) => [...part.matchAll(/data-plugin-row="([^"]+)"/g)].map((match) => match[1]));
    expect(shelfOf(renderToStaticMarkup(createElement(DiscoverView, { ...discoverProps, items: rows, owned: ["Stripe"], accounts: teams("needs_auth") })))).toContain("featured:slack");
    expect(shelfOf(renderToStaticMarkup(createElement(DiscoverView, { ...discoverProps, items: rows, owned: ["Stripe"], accounts: teams("connected") })))).not.toContain("featured:slack");
    // nothing left to recommend: no section at all
    const none = renderToStaticMarkup(createElement(DiscoverView, { ...discoverProps, items: rows, owned: ["Slack", "Linear", "Stripe"] }));
    expect(none).not.toContain('data-plugins-section="recommended"');
  });

  it("Discover leaves out what is installed and the engines' connectors, keeps an app a conversation needs until it connects", () => {
    const rows = buildPluginItems({
      servers: [{ name: "glitcho", enabled: true, url: "https://qc1.example.net/mcp", auth: "connected" }],
      featured: [
        { id: "linear", name: "Linear", description: "Issues", url: "https://mcp.linear.app/mcp", domain: "linear.app", auth: "oauth" },
      ],
      grok: { connectors: GROK_CLOUD_CONNECTORS, description: "Not verifiable: Grok catalog" },
    });
    const keys = discoverItems(rows).map((item) => item.key);
    expect(keys).toContain("featured:linear");
    expect(keys).not.toContain("mcp:glitcho");
    expect(keys.some((key) => key.startsWith("grok:"))).toBe(false);
  });

  it("skill page: header, Delete Skill in red, the description, then Name, Description, Instructions and Save", () => {
    const skill = { name: "release-notes", description: "Writes notes", source: "local-import", enabled: true, tags: [], version: null, importedAt: "2026-10-08T00:00:00Z", warnings: [], assignedBots: [] };
    const html = renderToStaticMarkup(createElement(SkillPage, { skill, onBack: noop, onSaved: noop, onDeleted: noop }));
    expect(html).toContain("Private skill");
    expect(html).toMatch(/data-skill-delete[^>]*class="[^"]*text-danger[^"]*"[\s\S]*?Delete Skill/);
    expect(html).toMatch(/data-skill-publish[\s\S]*?Publish/);
    expect(html).toContain("Writes notes");
    for (const field of ["name", "description", "instructions"]) expect(html).toContain(`data-skill-field="${field}"`);
    expect(html).toMatch(/type="submit"[^>]*>Save</);
    // nothing changed yet: Save is off
    expect(html).toMatch(/type="submit"[^>]*disabled=""/);
    const readOnly = renderToStaticMarkup(createElement(SkillPage, { skill, readOnlyReason: "The plugin kit brought this skill: uninstall the plugin to remove it.", onBack: noop, onSaved: noop, onDeleted: noop }));
    expect(readOnly).not.toContain("Delete Skill");
    expect(readOnly).not.toContain('type="submit"');
  });

  it("detail page: the switch, the \"...\" menu and Uninstall by the name, accounts, collapsible tools, details", () => {
    const item = items.find((entry) => entry.key === "mcp:glitcho")!;
    const html = renderToStaticMarkup(createElement(PluginDetailView, {
      item, subtitle: "https://qc1.example.net/mcp", busy: false, onBack: noop, onUninstall: noop,
      enabled: { value: true, onToggle: noop, label: "Turn glitcho off" },
      accounts: [{ id: "oauth", label: "qc1.example.net", status: "connected" }],
      tools: { list: [{ name: "search", enabled: true }, { name: "delete", enabled: false }], loading: false, onToggle: noop },
      details: [{ label: "Source", value: "Added manually" }, { label: "Transport", value: "HTTP" }],
    }));
    expect(html).toContain('aria-label="Back to Connections"');
    // [M-20261211-003, D-20261206-088] was "Uninstall is in it, never a second pill": the reference's
    // Uninstall is its own pill at the header's right, said once (no longer in the "..." menu); the switch stays
    expect(html).toContain('data-row-switch=""');
    expect(html).toMatch(/data-plugin-action="uninstall"[^>]*>Uninstall</);
    expect(html).not.toContain("data-entry-menu");
    const withEdit = renderToStaticMarkup(createElement(PluginDetailView, { item, subtitle: "", busy: false, onBack: noop, onEdit: noop, details: [] }));
    expect(withEdit).toContain("data-entry-menu");
    // with no Update, Test, Edit or Uninstall there is no menu
    expect(renderToStaticMarkup(createElement(PluginDetailView, { item, subtitle: "", busy: false, onBack: noop, details: [] }))).not.toContain("data-entry-menu");
    expect(html).toContain("Accounts");
    expect(html).toMatch(/qc1\.example\.net[\s\S]*?Connected/);
    expect(html).toContain("1 of 2 enabled");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Added manually");
    expect(html).toContain("HTTP");
  });

  it("xAI connectors are a catalog managed on Grok: no connect action or status, a Grok link, a separate row", () => {
    const withGrok = buildPluginItems({
      grok: { connectors: GROK_CLOUD_CONNECTORS, description: "Not verifiable: Grok catalog" },
    });
    const html = renderToStaticMarkup(createElement(DiscoverView, {
      items: withGrok, filter: "all", onFilter: noop, type: "any", onType: noop,
      sourceLabel: (source) => source, onOpenItem: noop,
      renderAction: (item) => grokRowAction(item) ?? (item.action ? createElement("button", { type: "button" }, "Connect") : null),
    }));
    const row = (key: string) => {
      const start = html.indexOf(`data-plugin-row="${key}"`);
      expect(start).toBeGreaterThan(-1);
      const next = html.indexOf("data-plugin-row=", start + 1);
      return html.slice(start, next === -1 ? undefined : next);
    };
    const grokGmail = row("grok:gmail");
    expect(grokGmail).toContain("data-grok-manage");
    expect(grokGmail).toContain("Manage on Grok");
    expect(grokGmail).not.toContain("data-plugin-status");
    expect(grokGmail).not.toContain(">Connect<");

    const detail = renderToStaticMarkup(createElement(PluginDetailView, {
      ...grokConnectorDetail(withGrok.find((item) => item.key === "grok:gmail")!), onBack: noop,
    }));
    expect(detail).toContain("Not verifiable: Grok catalog");
    expect(detail).toContain("Grok (xAI)");
    expect(detail).toContain("data-grok-manage");
    expect(detail).not.toContain("No account needed");
    expect(detail).not.toContain('data-plugin-status="connected"');
  });

  it("Manage on Grok opens grok.com/connectors: the desktop bridge, the window's link path when the bridge refuses, an error to show when neither opens", async () => {
    const desktop = vi.fn(async () => true);
    const open = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop, ogb: { openExternal: desktop }, open });
    expect(await openGrokConnectors()).toBeNull();
    expect(desktop).toHaveBeenCalledWith("https://grok.com/connectors");
    expect(open).not.toHaveBeenCalled();
    vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop, ogb: { openExternal: vi.fn(async () => { throw new Error("not this window"); }) }, open });
    expect(await openGrokConnectors()).toBeNull();
    expect(open).toHaveBeenCalledWith("https://grok.com/connectors", "_blank", "noopener,noreferrer");
    vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop, open: vi.fn(() => { throw new Error("blocked"); }) });
    expect(await openGrokConnectors()).toBe("This link cannot be opened from here.");
    warn.mockRestore();
  });
});
