// #10491: the site-mark route answers only for a domain the plugin catalog
// or an installed plugin names, read from the same sources the page reads
// them from.
import { describe, expect, it } from "vitest";

import { knownPluginIconDomains } from "./plugin-known-domains.ts";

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
