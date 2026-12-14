import { afterEach, describe, expect, it, vi } from "vitest";

import { GROK_CONNECTORS_URL } from "../../shared/grok-cloud-connectors";
import { openExternalLink, safeHttpUrl } from "./app-links";

afterEach(() => vi.unstubAllGlobals());

describe("safeHttpUrl", () => {
  it("answers only a web address, so a link the server hands the page cannot start anything else", () => {
    expect(safeHttpUrl("https://example.com/key")).toBe("https://example.com/key");
    expect(safeHttpUrl("http://127.0.0.1:4100/pages/demo/")).toBe("http://127.0.0.1:4100/pages/demo/");
    for (const refused of ["javascript:alert(1)", "data:text/html,<p>demo</p>", "mailto:ada@example.com", "demo-app://run", "file:///tmp/demo", "//example.com", "not a url", "", null, undefined]) {
      expect(safeHttpUrl(refused), String(refused)).toBeNull();
    }
  });
});

describe("openExternalLink (Manage on Grok, Connect cards)", () => {
  it("desktop: hands the link to the default browser through the bridge", async () => {
    const openExternal = vi.fn(async () => true);
    const open = vi.fn();
    vi.stubGlobal("window", { ogb: { openExternal }, open });
    await openExternalLink(GROK_CONNECTORS_URL);
    expect(openExternal).toHaveBeenCalledWith(GROK_CONNECTORS_URL);
    expect(open).not.toHaveBeenCalled();
  });

  it("web: a new tab, without opener", async () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    await openExternalLink(GROK_CONNECTORS_URL);
    expect(open).toHaveBeenCalledWith(GROK_CONNECTORS_URL, "_blank", "noopener,noreferrer");
  });

  it("desktop bridge refused (a page the main process does not trust for it): falls back to the window's own link path", async () => {
    const openExternal = vi.fn(async () => { throw new Error("desktop:open-external is only available in this app's own window"); });
    const open = vi.fn();
    vi.stubGlobal("window", { ogb: { openExternal }, open });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await openExternalLink(GROK_CONNECTORS_URL);
    expect(open).toHaveBeenCalledWith(GROK_CONNECTORS_URL, "_blank", "noopener,noreferrer");
    // the refusal is logged, never swallowed
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("open-external"), expect.any(Error));
    warn.mockRestore();
  });

  it("neither path opens it: the caller gets an error it can show", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("window", { ogb: { openExternal: vi.fn(async () => { throw new Error("refused"); }) }, open: vi.fn(() => { throw new Error("blocked"); }) });
    await expect(openExternalLink(GROK_CONNECTORS_URL)).rejects.toThrow(/could not be opened/);
    warn.mockRestore();
  });
});

it("checks browser destinations while retaining local pages, calls and mail", async () => {
  const open = vi.fn();
  vi.stubGlobal("window", { open, location: { href: "https://studio.example/chat" } });
  for (const url of [" java\nscript:void(0)", "data:text/plain,note", "file:///draft", "https://alias@studio.example", "tel:abc", "/notes", "tel:555-0147", "mailto:desk@example.org"]) {
    await openExternalLink(url);
  }
  expect(open.mock.calls.map(([url]) => url)).toEqual(["https://studio.example/notes", "tel:5550147", "mailto:desk@example.org"]);
});
