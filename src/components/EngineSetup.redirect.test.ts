import { afterEach, describe, expect, it, vi } from "vitest";

import { redirectPasteOpen } from "./EngineSetup";

describe("redirectPasteOpen", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the paste-the-redirect step on a Cloud", () => {
    vi.stubGlobal("window", { ogb: { remoteClient: { active: false } } });
    expect(redirectPasteOpen(true)).toBe(true);
  });

  it("opens it on a desktop paired to another computer's server", () => {
    vi.stubGlobal("window", { ogb: { remoteClient: { active: true } } });
    expect(redirectPasteOpen(false)).toBe(true);
  });

  it("keeps it folded on the person's own computer", () => {
    vi.stubGlobal("window", { ogb: { remoteClient: { active: false } } });
    expect(redirectPasteOpen(false)).toBe(false);
  });

  // Upstream #5056: a page another computer's server serves (a browser, or
  // the desktop app showing a server) cannot reach that server's 127.0.0.1.
  it("opens it on a page served by another computer's server", () => {
    vi.stubGlobal("window", { location: { hostname: "sagax.example.com" } });
    expect(redirectPasteOpen(false)).toBe(true);
    vi.stubGlobal("window", { ogb: {}, location: { hostname: "10.0.0.8" } });
    expect(redirectPasteOpen(false)).toBe(true);
  });

  it("keeps it folded on a page this computer's own server serves", () => {
    for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
      vi.stubGlobal("window", { location: { hostname } });
      expect(redirectPasteOpen(false)).toBe(false);
    }
  });
});
