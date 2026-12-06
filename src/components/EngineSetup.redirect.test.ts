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
});
