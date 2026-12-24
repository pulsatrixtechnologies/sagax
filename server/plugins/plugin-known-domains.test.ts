// #10491: the site-mark route answers only for a domain the page's rows can
// ask for, read from the same sources the page reads them from; #10498
// rework: every source the page draws a mark from is walked below, so the
// guard breaks when a source is added on one side only.
import { describe, expect, it } from "vitest";

import { PLUGIN_CATALOG } from "../../shared/plugin-catalog.ts";
import { BUILT_IN_PLUGIN_ICON_DOMAINS } from "../../shared/plugin-icon.ts";
import { KNOWN_APP_SITES, hostOf, providerMark } from "../../shared/plugin-marks.ts";
import type { PersonProduct } from "../../shared/person-products.ts";
import { knownPluginIconDomains, knownProductIconDomains, pluginIconDomainGate } from "./plugin-known-domains.ts";

describe("the domains the site-mark route answers for (#10491)", () => {
  it("names the reviewed catalog's own domains", () => {
    const domains = knownPluginIconDomains();
    expect(domains.has("notion.com")).toBe(true);
    expect(domains.has("stripe.com")).toBe(true);
    // the entry's address host too (a row that shows a region asks for it)
    expect(domains.has("mcp.notion.com")).toBe(true);
  });

  it("names an installed server's own host and the site its row asks for", () => {
    const domains = knownPluginIconDomains({
      servers: [
        { name: "linear", url: "https://mcp.linear.app/mcp" },
        { name: "GitHub", url: "https://api.githubcopilot.com/mcp/" },
        { name: "custom", url: "https://tools.example.org/mcp" },
        { name: "stdio only" },
      ],
    });
    expect(domains.has("mcp.linear.app")).toBe(true);
    expect(domains.has("linear.app")).toBe(true); // the row's mark: the host without its mcp. part
    expect(domains.has("github.com")).toBe(true); // a known MCP host's provider site
    expect(domains.has("tools.example.org")).toBe(true);
    expect(domains.has("example.org")).toBe(false);
  });

  it("names the marketplaces' plugin homepages and the page's built-in rows", () => {
    const domains = knownPluginIconDomains({
      marketplaces: [
        { name: "Notes", homepage: "https://www.notes.example.test/guide" },
        { name: "notion" },
      ],
    });
    expect(domains.has("notes.example.test")).toBe(true); // the homepage site, www aside
    expect(domains.has("notion.so")).toBe(true); // the app a marketplace plugin is named for
    expect(domains.has("tailscale.com")).toBe(true);
    expect(domains.has("grok.com")).toBe(true);
    expect(domains.has("whop.com")).toBe(true);
  });

  it("leaves out a domain nothing names", () => {
    const domains = knownPluginIconDomains({ servers: [{ name: "x", url: "https://mcp.example.test/mcp" }] });
    expect(domains.has("example.test")).toBe(true); // the site behind the installed server's mcp. host
    expect(domains.has("evil.example")).toBe(false);
    expect(domains.has("not-installed.example")).toBe(false);
    expect(domains.has("169.254.169.254")).toBe(false);
  });
});

describe("every source the page draws a mark from is known (#10498 rework)", () => {
  it("walks each source and finds its domain known to the server", () => {
    const domains = knownPluginIconDomains();
    // the reviewed catalog: each entry's own domain, address host and regions
    for (const entry of PLUGIN_CATALOG) {
      expect(domains.has(entry.domain), `catalog ${entry.id}`).toBe(true);
      const urlHost = hostOf(entry.url);
      if (urlHost) expect(domains.has(urlHost), `catalog ${entry.id} url`).toBe(true);
      for (const region of entry.regions ?? []) {
        const regionHost = hostOf(region.url);
        if (regionHost) expect(domains.has(regionHost), `catalog ${entry.id} region`).toBe(true);
      }
    }
    // account connectors: a name is all a connector row has, so the site its
    // row asks for is whatever the shared mark table names for it
    for (const site of KNOWN_APP_SITES) {
      expect(domains.has(site), `known app site ${site}`).toBe(true);
      const named = providerMark(site.split(".")[0]!);
      expect(named.site === null || domains.has(named.site), `mark of ${site}`).toBe(true);
    }
    // the page's built-in rows
    for (const site of BUILT_IN_PLUGIN_ICON_DOMAINS) {
      expect(domains.has(site), `built-in ${site}`).toBe(true);
    }
    // the account connectors the review saw answered 404, by name
    for (const name of ["Outlook", "Microsoft Teams", "SharePoint", "OneDrive", "GitHub", "Notion", "Slack", "Microsoft 365", "Twilio", "Gmail", "Google Drive", "Google Calendar", "Google Docs", "Google Sheets"]) {
      const site = providerMark(name).site;
      expect(site, `site of ${name}`).not.toBeNull();
      expect(domains.has(site!), `connector ${name}`).toBe(true);
    }
  });

  it("names the console's icon domains of the person's products", () => {
    const products: PersonProduct[] = [
      { id: "p1", name: "One", icon: { domain: "Console.Example.Test" } },
      { id: "p2", name: "Two", group: { id: "g", name: "G", icon: { domain: "line.example.test" } } },
      { id: "p3", name: "Three", icon: { url: "https://cdn.example.test/i.png" } },
    ] as unknown as PersonProduct[];
    const domains = knownProductIconDomains(products);
    expect(domains.has("console.example.test")).toBe(true);
    expect(domains.has("line.example.test")).toBe(true);
    expect(domains.has("cdn.example.test")).toBe(false); // a logo address, not a site mark
  });
});

describe("the route's gate: shared sources plus the caller's own products (#10498 rework)", () => {
  const products: PersonProduct[] = [{ id: "p1", name: "One", icon: { domain: "console.example.test" } }] as unknown as PersonProduct[];
  const caller = { kind: "loopback", scopes: [] } as const;
  const stranger = { kind: "loopback", scopes: ["admin"], trust: "service" } as const;
  const gate = pluginIconDomainGate({
    servers: () => [{ name: "linear", url: "https://mcp.linear.app/mcp" }],
    marketplaces: () => [],
    owner: (auth) => (auth === caller ? { principalId: "me" } : null),
    products: async () => products,
  });

  it("answers for a shared source and for the caller's product domains", async () => {
    expect(await gate("mcp.notion.com", caller)).toBe(true);
    expect(await gate("console.example.test", caller)).toBe(true);
  });

  it("answers 404 for a domain no source names, whoever asks", async () => {
    expect(await gate("console.example.test", stranger)).toBe(false);
    expect(await gate("evil.example", caller)).toBe(false);
  });
});