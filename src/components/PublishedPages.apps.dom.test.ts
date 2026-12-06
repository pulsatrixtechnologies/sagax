// @vitest-environment happy-dom
// The pages screen's three kinds of work stay apart (#6381): what is online,
// the samples, and what is not published yet. A sample is a card with a live
// thumbnail and the "Sample" mark (#6419): Open shows it full size without a
// copy, Use as a start sends the sample's copy and the new page lands in the
// person's own list.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ApiError } = vi.hoisted(() => ({
  ApiError: class ApiError extends Error {
    status: number;
    body?: Record<string, unknown>;
    constructor(message: string, status: number, body?: Record<string, unknown>) {
      super(message);
      this.status = status;
      this.body = body;
    }
  },
}));

const calls: Array<{ path: string; init?: RequestInit }> = [];
let myPages: unknown[] = [];
let samples: unknown[] = [];

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (path === "/api/pages/samples") return { samples };
    if (path === "/api/pages") return { pages: myPages };
    const copy = /^\/api\/pages\/samples\/([a-z0-9-]+)\/copy$/.exec(path);
    if (copy) return { page: { ...page(copy[1]!), status: "draft", currentVersion: null, versions: [{ n: 1, kind: "html", title: "Service desk (copy)", createdAt: 1, state: "proposed", bytes: 10, botId: "sample-service-desk", author: "person" }] } };
    throw new ApiError("unexpected", 500);
  }),
  useStore: () => ({ state: { groups: [], config: null }, dispatch: vi.fn() }),
  ApiError,
}));

vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "light", css: "", tokens: {} }) }));
vi.mock("@/lib/open-page", () => ({ openPage: vi.fn() }));

import { PublishedPagesSettings } from "./PublishedPages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Page ${id}`, status: "published", access: "private", expiresAt: null, currentVersion: 1,
  botId: "bot1", threadId: "t1", createdAt: 1, updatedAt: 2, expired: false, versions: [], ...extra,
});

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  calls.length = 0;
  myPages = [];
  samples = [
    { id: "sample-service-desk", title: "Service desk", summary: "A year of tickets.", kind: "html", bytes: 32000, previewPath: "/pages/preview/sample-service-desk/1", capabilities: null, state: {} },
    { id: "sample-later", title: "A later sample", summary: "Its own words, until the catalog has them.", kind: "html", bytes: 10, previewPath: "/somewhere/else", capabilities: { data: [], viewer: true, open: false, files: [] }, state: {} },
  ];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => { await Promise.resolve(); });
};

const mount = async (props: Record<string, unknown> = {}) => {
  act(() => root!.render(createElement(PublishedPagesSettings, props)));
  await flush();
};

describe("the pages screen (#6381)", () => {
  it("keeps published, samples and unpublished apart, each in its own group", async () => {
    myPages = [
      page("page-live"),
      page("page-draft", { status: "draft", currentVersion: null, versions: [{ n: 1, kind: "html", title: "Draft", createdAt: 1, state: "proposed", bytes: 10, botId: "bot1" }] }),
    ];
    await mount();
    const published = host.querySelector('[data-settings-group="pages.apps.published"]')!;
    const unpublished = host.querySelector('[data-settings-group="pages.apps.unpublished"]')!;
    const gallery = host.querySelector('[data-settings-group="pages.apps.samples"]')!;
    expect(published.textContent).toContain("Page page-live");
    expect(published.querySelector("[data-published-page]")).not.toBeNull();
    expect(unpublished.textContent).toContain("Page page-draft");
    expect(unpublished.querySelector('[data-published-page="page-live"]')).toBeNull();
    expect(gallery.querySelector('[data-page-sample="sample-service-desk"]')).not.toBeNull();
    // the order on screen: published, then the samples, then what is not online
    const groups = [...host.querySelectorAll("[data-settings-group]")].map((group) => group.getAttribute("data-settings-group"));
    expect(groups.indexOf("pages.apps.samples")).toBeGreaterThan(groups.indexOf("pages.apps.published"));
    expect(groups.indexOf("pages.apps.unpublished")).toBeGreaterThan(groups.indexOf("pages.apps.samples"));
  });

  it("draws each sample as a card: a live thumbnail of its own preview, the Sample mark, Open and Use as a start", async () => {
    await mount();
    const card = host.querySelector('[data-page-sample="sample-service-desk"]')!;
    expect(card.textContent).toContain("Service desk");
    expect(card.querySelector("[data-page-sample-mark]")!.textContent).toBe("Sample");
    expect(card.textContent).toMatch(/Sample data/);
    // the thumbnail is the sample itself, through the preview wrapper, inert
    const thumb = card.querySelector("iframe[data-page-thumb-frame]") as HTMLIFrameElement;
    expect(thumb.getAttribute("src")).toBe("/pages/preview/sample-service-desk/1?bare=1&theme=light");
    expect(thumb.tabIndex).toBe(-1);
    const buttons = [...card.querySelectorAll("button")].map((button) => button.textContent);
    expect(buttons).toEqual(["Open", "Use as a start"]);
    // nothing is copied or published by looking at the gallery
    expect(calls.map((call) => call.path)).toContain("/api/pages/samples");
    expect(calls.every((call) => call.init?.method !== "POST")).toBe(true);
    // an address that is not a preview address is never framed; a sample the
    // catalog does not know reads in its own words and says what it declares
    const later = host.querySelector('[data-page-sample="sample-later"]')!;
    expect(later.querySelector("iframe")).toBeNull();
    expect(later.querySelector("[data-page-thumb-unavailable]")).not.toBeNull();
    expect(later.textContent).toContain("A later sample");
    expect(later.querySelector("[data-page-sample-caps]")).not.toBeNull();
    expect((later.querySelector("[data-page-sample-open]") as HTMLButtonElement).disabled).toBe(true);
  });

  it("Open shows the sample full size without a copy, and Escape closes it", async () => {
    await mount();
    const card = host.querySelector('[data-page-sample="sample-service-desk"]')!;
    act(() => (card.querySelector("[data-page-sample-open]") as HTMLButtonElement).click());
    await flush();
    const opened = document.querySelector('[data-page-sample-window="sample-service-desk"]')!;
    expect(opened.getAttribute("role")).toBe("dialog");
    const frame = opened.querySelector("iframe[data-page-viewer-frame]") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/pages/preview/sample-service-desk/1?bare=1&theme=light");
    expect(opened.querySelector("[data-page-sample-start]")!.textContent).toBe("Use as a start");
    expect(calls.every((call) => call.init?.method !== "POST")).toBe(true);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });
    await flush();
    expect(document.querySelector("[data-page-sample-window]")).toBeNull();
  });

  it("Use as a start sends the sample's copy, which lands in Not published yet, from the card or from the open sample", async () => {
    await mount();
    const card = host.querySelector('[data-page-sample="sample-service-desk"]')!;
    act(() => (card.querySelector("[data-page-sample-copy]") as HTMLButtonElement).click());
    await flush();
    const copy = calls.find((call) => call.init?.method === "POST");
    expect(copy!.path).toBe("/api/pages/samples/sample-service-desk/copy");
    const unpublished = host.querySelector('[data-settings-group="pages.apps.unpublished"]')!;
    expect(unpublished.querySelector("[data-published-page]")).not.toBeNull();
    expect(host.textContent).toMatch(/Your copy is in Not published yet/);
    expect(card.textContent).toMatch(/1 copies in your pages/);

    act(() => (card.querySelector("[data-page-sample-open]") as HTMLButtonElement).click());
    await flush();
    act(() => (document.querySelector("[data-page-sample-start]") as HTMLButtonElement).click());
    await flush();
    expect(calls.filter((call) => call.init?.method === "POST")).toHaveLength(2);
    // the open sample closes on the copy: the person is back on their pages
    expect(document.querySelector("[data-page-sample-window]")).toBeNull();
  });

  it("says so when no sample ships", async () => {
    samples = [];
    await mount();
    expect(host.querySelector('[data-settings-group="pages.apps.samples"]')?.textContent).toMatch(/No sample ships/);
  });
});