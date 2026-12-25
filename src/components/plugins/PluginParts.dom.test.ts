// @vitest-environment happy-dom
// #10462: the Plugins page keeps each plugin's real mark, asked of this server
// only. A test on what the page would request: every picture a plugin icon
// draws is same origin (the server's own copy of the site mark), and none goes
// to a third-party favicon service.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { PluginIcon, ServiceIcon } from "./PluginParts";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** Every address the drawn icons would ask of the network. */
function drawnSources(): string[] {
  return [...host.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "");
}

describe("a plugin icon asks this server for the site's mark (#10462)", () => {
  it("draws the plugin's mark from this server, never from a third-party favicon service", () => {
    act(() => root.render(createElement(PluginIcon, {
      item: { kind: "plugin", name: "Notes", domain: "notes.example.test" },
    })));
    const sources = drawnSources();
    expect(sources).toEqual(["/api/plugins/icon?domain=notes.example.test"]);
    for (const source of sources) {
      expect(source, `a third-party icon request slipped in: ${source}`).not.toMatch(/^(https?:)?\/\//);
      expect(source).not.toContain("favicons");
    }
  });

  it("ServiceIcon with a domain does the same, for every view that draws one", () => {
    act(() => root.render(createElement(ServiceIcon, {
      card: { label: "Notes", logo: null, domain: "mcp.notes.example.test" },
    })));
    const sources = drawnSources();
    expect(sources).toEqual(["/api/plugins/icon?domain=mcp.notes.example.test"]);
    for (const source of sources) expect(source).not.toContain("google.com");
  });

  it("a mark the server cannot give falls back to the generic tile, still no outside request", () => {
    act(() => root.render(createElement(PluginIcon, {
      item: { kind: "plugin", name: "Notes", domain: "gone.example.test" },
    })));
    act(() => {
      for (const img of host.querySelectorAll("img")) img.dispatchEvent(new Event("error", { bubbles: true }));
    });
    expect(drawnSources()).toEqual([]);
    // the generic tile: the shipped glyph or the puzzle, drawn in the page
    expect(host.querySelector("svg")).toBeTruthy();
  });
});