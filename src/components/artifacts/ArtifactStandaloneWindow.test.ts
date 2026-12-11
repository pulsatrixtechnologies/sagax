// A window of its own (#1140). Since D-20261211-001 a page that refreshes
// itself, popped out under its own id by a bot or an older Sagax, draws the
// page reader there like any page (PageSurface, with Share, Refresh and its
// versions): there is no second viewer. The artifact window's own chrome
// (Full screen, Dock to side) left with its body; the page reader's Full
// screen is tested with the page window (PageWindowChrome.dom.test.ts,
// PageViewer.surface.dom.test.ts).
import { describe, expect, it } from "vitest";

import { readArtifactWindowTarget, windowPageId } from "./ArtifactStandaloneWindow";

describe("a window of its own draws a page (D-20261211-001)", () => {
  it("a self-refreshing page under its own id is the page reader's page, like a page window", () => {
    expect(windowPageId("art_salesboard1")).toBe("art_salesboard1");
    expect(windowPageId("page:art_salesboard1")).toBe("art_salesboard1");
    expect(windowPageId("page:pg_notes12345")).toBe("pg_notes12345");
  });

  it("anything else draws no page", () => {
    expect(windowPageId("chat:bot-1")).toBeNull();
    expect(windowPageId("other:art_salesboard1")).toBeNull();
    expect(windowPageId("short")).toBeNull();
    expect(windowPageId("")).toBeNull();
  });

  it("reads its target from the window's address", () => {
    expect(readArtifactWindowTarget("#bot=b1&artifact=art_salesboard1")).toEqual({ botId: "b1", artifactId: "art_salesboard1" });
    expect(readArtifactWindowTarget("#bot=b1")).toBeNull();
  });
});
