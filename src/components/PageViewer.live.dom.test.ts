// @vitest-environment happy-dom
// An open page shows its new version and its new data at once (M-20261210-015,
// D-20261210-026): the app's live stream says so (a page.changed frame), never
// a timer. A new version is drawn in place with the old drawing kept over it
// until the new one loaded (no flash); new data the page watches goes into
// its frame, which stays; new data it does not watch draws it again at the
// same place; what the person typed in the page is never wiped.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let summary: Record<string, unknown>;
const pageAsks: string[] = [];

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string) => {
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "proposed", previewPath: `/pages/preview/livePage0001/${version[1]}` } };
    pageAsks.push(path);
    return { page: summary };
  }),
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));
vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "light", css: "" }) }));

// the page's bridge: what it watches is the test's to say
const watched = new Set<string>();
const told: string[] = [];
vi.mock("./PageCapabilityStrip", () => ({
  usePageCapabilityBroker: () => broker,
  useCapabilityStripVisible: () => false,
  PageCapabilityStrip: () => null,
}));
const broker = {
  start: async () => {}, onMessage: async () => false, guardOpen: () => false, refocused: () => {},
  dataChanged: (name: string) => { told.push(name); return watched.has(name); },
  connectorChanged: (name: string) => { told.push(`connector:${name}`); return watched.has(`connector:${name}`); },
  storeChanged: () => {}, resolveApproval: () => false, resolveLink: () => false, refreshNow: async () => {},
  getState: () => ({ loaded: true, caps: { data: ["sales"] }, reads: [], approvals: [], links: [], refresh: null }),
  subscribe: () => () => {},
};

import { publishLiveFrame } from "@/lib/live-events";
import { PageSurface } from "./PageViewer";
import { pageDataChanged, pageVersionChanged, PAGE_TYPING_MESSAGE } from "../../shared/page-changed";
import type { ServerFrame } from "../../shared/wire";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const version = (n: number) => ({ n, kind: "html", title: "Sales", createdAt: n, state: "proposed", bytes: 10, botId: "b1" });
let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  pageAsks.length = 0;
  told.length = 0;
  watched.clear();
  summary = { id: "livePage0001", title: "Sales", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, versions: [version(1)] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
const frames = () => [...host.querySelectorAll<HTMLIFrameElement>("iframe")];
const shown = () => host.querySelector<HTMLIFrameElement>("iframe[data-page-viewer-frame]")!;
const live = async (frame: ServerFrame) => { await act(async () => { publishLiveFrame(frame); }); await flush(); };

async function open(props: Record<string, unknown> = {}) {
  act(() => root!.render(createElement(PageSurface, { pageId: "livePage0001", onClose: () => {}, ...props } as never)));
  await flush();
}

/** The page's own frame inside the preview wrapper, as the viewer finds it. */
function innerFrameOf(frame: HTMLIFrameElement): Window {
  const inner = {} as Window;
  Object.defineProperty(frame, "contentWindow", { configurable: true, get: () => ({ frames: [inner], postMessage: () => {} }) });
  return inner;
}
function typing(inner: Window, value: boolean) {
  act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: PAGE_TYPING_MESSAGE, v: 1, typing: value }, source: inner as never })); });
}

describe("an open page follows its page.changed frames", () => {
  it("draws a new version in place, keeping the old drawing over it until the new one loaded", async () => {
    await open();
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/1");
    const before = shown();
    summary = { ...summary, versions: [version(1), version(2)] };
    await live(pageVersionChanged("livePage0001", 2, false));
    // asked again with the person's own rights, then drawn
    expect(pageAsks.length).toBeGreaterThan(1);
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/2");
    // no flash: the old drawing stays, over the new one, until it loaded
    const leaving = host.querySelector<HTMLIFrameElement>("iframe[data-page-frame-leaving]");
    expect(leaving).toBe(before);
    expect(leaving!.getAttribute("src")).toContain("/pages/preview/livePage0001/1");
    expect(leaving!.style.pointerEvents).toBe("none");
    act(() => { shown().dispatchEvent(new Event("load")); });
    expect(host.querySelector("iframe[data-page-frame-leaving]")).toBeNull();
    expect(frames()).toHaveLength(1);
  });

  it("ignores another page's frames", async () => {
    await open();
    const asked = pageAsks.length;
    summary = { ...summary, versions: [version(1), version(2)] };
    await live(pageVersionChanged("otherPage0002", 2, true));
    expect(pageAsks.length).toBe(asked);
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/1");
  });

  it("new data the page watches goes into its frame, which is not drawn again", async () => {
    await open();
    watched.add("sales");
    const before = shown();
    await live(pageDataChanged("livePage0001", { sources: ["sales"] }));
    expect(told).toEqual(["sales"]);
    expect(shown()).toBe(before);
    expect(frames()).toHaveLength(1);
  });

  it("new data the page does not watch draws it again, at the same place", async () => {
    await open();
    const before = shown();
    await live(pageDataChanged("livePage0001", { sources: ["sales"], connectors: ["crm"] }));
    expect(told).toEqual(["sales", "connector:crm"]);
    expect(shown()).not.toBe(before);
    expect(shown().getAttribute("src")).toBe(before.getAttribute("src"));
  });

  it("never wipes what the person is typing: the quiet line waits for their Reload", async () => {
    await open();
    const inner = innerFrameOf(shown());
    typing(inner, true);
    summary = { ...summary, versions: [version(1), version(2)] };
    await live(pageVersionChanged("livePage0001", 2, false));
    // still the drawing they type in
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/1");
    expect(host.querySelector("[data-page-updated]")).not.toBeNull();
    // new data while typing waits the same way
    await live(pageDataChanged("livePage0001", { sources: ["sales"] }));
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/1");
    act(() => host.querySelector<HTMLButtonElement>("[data-page-updated-reload]")!.click());
    await flush();
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/2");
    expect(host.querySelector("[data-page-updated]")).toBeNull();
  });

  it("a page whose fields are saved again takes the next version at once", async () => {
    await open();
    const inner = innerFrameOf(shown());
    typing(inner, true);
    typing(inner, false);
    summary = { ...summary, versions: [version(1), version(2)] };
    await live(pageVersionChanged("livePage0001", 2, false));
    expect(shown().getAttribute("src")).toContain("/pages/preview/livePage0001/2");
    expect(host.querySelector("[data-page-updated]")).toBeNull();
  });
});
