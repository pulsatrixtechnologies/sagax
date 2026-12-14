// @vitest-environment happy-dom
// A page that refreshes itself opens in the page reader like any page
// (D-20261211-001): Share, Refresh now and its versions are there, it holds
// its refresh lease while on screen, and its new data (the app's live
// stream, page.changed) is handed to its wrapper, which relays it to the
// page's frame (sagax-artifact-data): the frame is not drawn again. A page
// that does not refresh itself is unchanged.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "art_salesboard1";
let summary: Record<string, unknown>;
let stored: { value: unknown; at: number };
const asked: Array<{ method: string; path: string; body?: unknown }> = [];

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    asked.push({ method: init?.method ?? "GET", path, ...(init?.body ? { body: JSON.parse(init.body) } : {}) });
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (path === "/api/artifacts/watch") return { ok: true };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "proposed", previewPath: `/pages/preview/${String(summary.id)}/${version[1]}` } };
    if (path === `/api/bots/b1/artifacts/${ID}/refresh`) {
      stored = { value: { count: 9 }, at: 3_000 };
      return { artifact: artifactNow() };
    }
    if (path === `/api/bots/b1/artifacts/${ID}`) return { artifact: artifactNow() };
    return { page: summary };
  }),
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));
vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "light", css: "" }) }));
vi.mock("./PageCapabilityStrip", () => ({
  usePageCapabilityBroker: () => ({
    start: async () => {}, onMessage: async () => false, guardOpen: () => false, refocused: () => {},
    dataChanged: () => false, connectorChanged: () => false, storeChanged: () => {}, resolveApproval: () => false, resolveLink: () => false, refreshNow: async () => {},
    getState: () => ({ loaded: true, caps: null, reads: [], approvals: [], links: [], refresh: null }), subscribe: () => () => {},
  }),
  useCapabilityStripVisible: () => false,
  PageCapabilityStrip: () => null,
}));

import { publishLiveFrame } from "@/lib/live-events";
import { PageSurface } from "./PageViewer";
import { pageDataChanged } from "../../shared/page-changed";
import { ARTIFACT_DATA_MESSAGE } from "../../shared/artifacts";
import type { ServerFrame } from "../../shared/wire";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const version = (n: number) => ({ n, kind: "html", title: "Sales board", createdAt: n, state: "proposed", bytes: 10, botId: "b1" });
const source = { kind: "tool", tool: "sales_count", args: {} };
function artifactNow() {
  return { id: ID, botId: "b1", threadId: "t1", ownerPrincipalId: "pr_a", title: "Sales board", html: "<p id=n></p>", source, intervalSeconds: 300, favorite: false, popped: false, createdAt: 1, updatedAt: 2, rev: 7, refresh: { state: "ok", failures: 0, lastRunAt: stored.at, lastOkAt: stored.at }, data: stored };
}

let root: Root | null = null;
let host: HTMLElement;
let posted: unknown[];

beforeEach(() => {
  asked.length = 0;
  posted = [];
  stored = { value: { count: 5 }, at: 1_000 };
  const { html: _html, data: _data, ...rest } = artifactNow();
  summary = { id: ID, title: "Sales board", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false,
    versions: [version(1), version(2)], audience: { kind: "person" }, artifact: { ...rest, dataAt: stored.at } };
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
const shown = () => host.querySelector<HTMLIFrameElement>("iframe[data-page-viewer-frame]")!;
const live = async (frame: ServerFrame) => { await act(async () => { publishLiveFrame(frame); }); await flush(); };
/** The page's wrapper, as the reader posts to it. */
function wrapperCatches(frame: HTMLIFrameElement) {
  Object.defineProperty(frame, "contentWindow", { configurable: true, get: () => ({ frames: [{}], postMessage: (message: unknown) => posted.push(message) }) });
}
async function open() {
  act(() => root!.render(createElement(PageSurface, { pageId: String(summary.id), onClose: () => {} } as never)));
  await flush();
}

describe("a self-refreshing page in the page reader (D-20261211-001)", () => {
  it("opens like any page, with Share, Refresh now, its versions and its refresh state, and holds its lease", async () => {
    await open();
    expect(shown().getAttribute("src")).toContain(`/pages/preview/${ID}/2`);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-more] button, button[data-page-more]")!.click(); });
    expect(document.querySelector<HTMLButtonElement>("[data-page-share]")!.disabled).toBe(false);
    expect(document.querySelector("[data-page-source-refresh]")).not.toBeNull();
    expect(host.querySelector("[data-page-source-state]")!.getAttribute("data-page-source-state")).toBe("ok");
    expect(asked.filter((call) => call.path === "/api/artifacts/watch").map((call) => call.body)).toEqual([{ ids: [ID] }]);
    expect([...document.querySelectorAll("[data-page-versions]")].some((item) => /2/.test(item.textContent ?? "") && /ersion/.test(item.textContent ?? ""))).toBe(true);
  });

  it("hands its new data to its wrapper when the live stream says so: the frame is not drawn again", async () => {
    await open();
    const drawn = shown();
    wrapperCatches(drawn);
    stored = { value: { count: 6 }, at: 2_000 };
    await live(pageDataChanged(ID, { audience: "pr_a" }) as unknown as ServerFrame);
    expect(asked.some((call) => call.path === `/api/bots/b1/artifacts/${ID}`)).toBe(true);
    expect(posted).toEqual([{ type: ARTIFACT_DATA_MESSAGE, data: { count: 6 }, at: 2_000 }]);
    expect(shown()).toBe(drawn);
    expect(host.querySelectorAll("iframe")).toHaveLength(1);
    // the same data again (its refresh state changed): nothing more
    await live(pageDataChanged(ID, { audience: "pr_a" }) as unknown as ServerFrame);
    expect(posted).toHaveLength(1);
    // another page's change: nothing
    await live(pageDataChanged("art_otherboard2") as unknown as ServerFrame);
    expect(posted).toHaveLength(1);
  });

  it("Refresh now runs its source with its person's route and hands the page the answer", async () => {
    await open();
    wrapperCatches(shown());
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-more] button, button[data-page-more]")!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>("[data-page-source-refresh]")!.click(); });
    await flush();
    expect(asked.filter((call) => call.method === "POST" && call.path.endsWith("/refresh")).map((call) => call.path)).toEqual([`/api/bots/b1/artifacts/${ID}/refresh`]);
    expect(posted).toEqual([{ type: ARTIFACT_DATA_MESSAGE, data: { count: 9 }, at: 3_000 }]);
  });

  it("a page that does not refresh itself has no Refresh, no lease, and is drawn again for new data as before", async () => {
    summary = { ...summary, id: "plainPage0001", artifact: undefined };
    await open();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-more] button, button[data-page-more]")!.click(); });
    expect(document.querySelector("[data-page-source-refresh]")).toBeNull();
    expect(host.querySelector("[data-page-source-state]")).toBeNull();
    expect(asked.some((call) => call.path === "/api/artifacts/watch")).toBe(false);
    wrapperCatches(shown());
    await live(pageDataChanged("plainPage0001") as unknown as ServerFrame);
    expect(posted).toEqual([]);
  });
});
