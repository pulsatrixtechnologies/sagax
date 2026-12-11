// @vitest-environment happy-dom
// D-20261211-001: every way of opening a page that refreshes itself (the
// chat card, the Library, the palette, the Outputs) lands in the page
// reader like any page: over its conversation when it is on screen, else in
// the page's own window. No side panel of its own, no second viewer.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Retained artifact ids can exceed the page registry length.
const retainedId = `art_${"a".repeat(60)}`;
const listed = [
  { id: retainedId, botId: "b1", threadId: "t3", title: "Retained", favorite: false, popped: false, createdAt: 1, updatedAt: 2, rev: 3, refresh: { state: "ok", failures: 0 } },
  { id: "art_salesboard1", botId: "b1", threadId: "t1", title: "Sales board", favorite: false, popped: false, createdAt: 1, updatedAt: 2, rev: 3, refresh: { state: "ok", failures: 0 } },
  { id: "art_oldwindow01", botId: "b1", threadId: "t2", title: "Queue", favorite: false, popped: true, createdAt: 1, updatedAt: 2, rev: 3, refresh: { state: "ok", failures: 0 } },
];
const patched: Array<{ id: string; flags: unknown }> = [];
vi.mock("@/lib/artifacts", () => ({
  useAllArtifacts: () => ({ artifacts: listed, error: false, reload: () => {}, patch: () => {} }),
  setArtifactFlags: async (_botId: string, id: string, flags: unknown) => { patched.push({ id, flags }); return {}; },
}));

import { ARTIFACT_REATTACH_STORAGE_KEY, openArtifact, openArtifactWindow } from "@/lib/artifact-events";
import { setLibraryPage, useLibraryPage } from "@/lib/library-page";
import { currentOpenPage, registerPagePanelHost, resetOpenPage } from "@/lib/open-page";
import { ArtifactsHost } from "./ArtifactsHost";
import { resetArtifactWindows } from "./artifact-windows";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const opened: unknown[] = [];
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); }); };
beforeEach(async () => {
  resetArtifactWindows();
  patched.length = 0;
  opened.length = 0;
  (window as unknown as { ogb: unknown }).ogb = { artifactWindow: { open: async (input: unknown) => { opened.push(input); return "created"; }, close: async () => true, onClosed: () => () => {} } };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ArtifactsHost)));
  await settle();
  // at start, a window a bot popped out comes back, quietly, as before
  expect(opened).toEqual([{ botId: "b1", artifactId: "art_oldwindow01", title: "Queue", focus: false }]);
  opened.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  resetOpenPage();
  setLibraryPage(null);
  document.body.innerHTML = "";
  delete (window as { ogb?: unknown }).ogb;
});

describe("a self-refreshing page opens in the page reader (D-20261211-001)", () => {
  it("Open on the side opens it over its conversation, as any page", async () => {
    const leave = registerPagePanelHost("b1");
    await act(async () => { openArtifact({ botId: "b1", artifactId: "art_salesboard1", title: "Sales board" }); });
    await settle();
    expect(currentOpenPage()).toMatchObject({ pageId: "art_salesboard1", botId: "b1", threadId: "t1", title: "Sales board" });
    // nothing opened a window, nothing changed on the server
    expect(opened).toEqual([]);
    expect(patched).toEqual([]);
    leave();
  });

  it("with its conversation not on screen, and Window, it opens in the page's own window", async () => {
    await act(async () => { openArtifact({ botId: "b1", artifactId: "art_salesboard1", title: "Sales board" }); });
    await settle();
    await act(async () => { openArtifactWindow({ botId: "b1", artifactId: "art_salesboard1", title: "Sales board" }); });
    await settle();
    expect(currentOpenPage()).toBeNull();
    expect(opened).toEqual([
      { botId: "b1", artifactId: "page:art_salesboard1", title: "Sales board" },
      { botId: "b1", artifactId: "page:art_salesboard1", title: "Sales board" },
    ]);
  });

  it("opens a retained artifact with its original id in the shared window", async () => {
    await act(async () => { openArtifactWindow({ botId: "b1", artifactId: retainedId, title: "Retained" }); });
    expect(opened).toEqual([{ botId: "b1", artifactId: `page:${retainedId}`, title: "Retained" }]);
  });

  it("docks in the main window when the conversation is elsewhere", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const subscriber = createRoot(host);
    const library = vi.fn();
    function Library() { library(useLibraryPage()); return null; }
    const detail = { botId: "b1", artifactId: retainedId, title: "Retained" };
    try {
      act(() => subscriber.render(createElement(Library)));
      await act(async () => {
        window.dispatchEvent(new StorageEvent("storage", { key: ARTIFACT_REATTACH_STORAGE_KEY, newValue: JSON.stringify(detail) }));
      });
      expect(library).toHaveBeenLastCalledWith({ ...detail, kind: "artifact", threadId: "t3" });
      expect(opened).toEqual([]);
    } finally {
      act(() => subscriber.unmount());
    }
  });

  it("a window an older Sagax popped out is docked as the page opens in the reader", async () => {
    const leave = registerPagePanelHost("b1");
    await act(async () => { openArtifact({ botId: "b1", artifactId: "art_oldwindow01", title: "Queue" }); });
    await settle();
    expect(currentOpenPage()).toMatchObject({ pageId: "art_oldwindow01", threadId: "t2" });
    expect(patched).toEqual([{ id: "art_oldwindow01", flags: { popped: false } }]);
    leave();
  });
});
