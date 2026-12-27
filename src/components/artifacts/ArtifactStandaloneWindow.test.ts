// @vitest-environment happy-dom
// The detached artifact uses the shared page reader and contributes its
// Dock to side action to the shared menu, including for restored windows.
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const syncLook = vi.hoisted(() => vi.fn());
vi.mock("@/lib/page-look-sync", () => ({ usePageLookSync: syncLook }));
const signal = vi.hoisted(() => vi.fn());
const dock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/state/store", () => ({
  StoreProvider: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children),
  useStore: () => ({ state: { hydrated: true, config: { language: "en" } } }),
}));
vi.mock("@/lib/artifact-events", () => ({ signalArtifactReattach: signal }));
vi.mock("./artifact-windows", async (original) => ({
  ...await original<typeof import("./artifact-windows")>(),
  dockArtifactWindow: dock,
}));
vi.mock("../BotChatWindow", () => ({ BotChatWindow: () => null }));
// M-20261212-003 shares Dock between the menu and bar. Exercise the same action through its descriptor.
vi.mock("../PageViewer", async () => {
  const { useEffect } = await import("react");
  return {
    PageSurface: ({ pageId, onChange, extraAction }: {
      pageId: string;
      onChange(page: { id: string; botId: string; title: string }): void;
      extraAction?: import("../PageToolbar").PageAction | null;
    }) => {
      useEffect(() => onChange({ id: pageId, botId: "b1", title: "Sample board" }), []);
      return extraAction && createElement("button", { onClick: extraAction.run }, extraAction.label);
    },
  };
});

import { ArtifactStandaloneWindow, readArtifactWindowTarget, windowPageId } from "./ArtifactStandaloneWindow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  vi.restoreAllMocks();
  syncLook.mockClear();
  signal.mockClear();
  dock.mockClear();
  location.hash = "";
});

describe("a window of its own draws a page (D-20261211-001)", () => {
  it("a self-refreshing page under its own id is the page reader's page, like a page window", () => {
    expect(windowPageId("art_salesboard1")).toBe("art_salesboard1");
    expect(windowPageId("page:art_salesboard1")).toBe("art_salesboard1");
    expect(windowPageId("page:pg_notes12345")).toBe("pg_notes12345");
    const retained = `art_${"a".repeat(60)}`;
    expect(windowPageId(`page:${retained}`)).toBe(retained);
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


describe("Dock to side in the shared menu", () => {
  it.each(["art_salesboard1", "page:art_salesboard1", "page:pg_notes12345"])("returns %s to the main window when it is an artifact", async (id) => {
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    location.hash = `bot=b1&artifact=${id}`;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(createElement(ArtifactStandaloneWindow)); });
      expect(syncLook).toHaveBeenCalledWith(true);
      const button = host.querySelector("button");
      if (id === "page:pg_notes12345") {
        expect(button).toBeNull();
        return;
      }
      expect(button?.textContent).toBe("Dock to side");
      await act(async () => { button?.click(); });
      expect(signal).toHaveBeenCalledWith({ botId: "b1", artifactId: "art_salesboard1", title: "Sample board" });
      expect(close).toHaveBeenCalledOnce();
      if (id.startsWith("page:")) expect(dock).not.toHaveBeenCalled();
      else expect(dock).toHaveBeenCalledWith({ id: "art_salesboard1", botId: "b1" });
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
