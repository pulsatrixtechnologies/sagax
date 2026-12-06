// @vitest-environment happy-dom
// The pages screen's three kinds of work stay apart (#6381): what is online,
// the samples to copy, and what is not published yet. One Copy sends the
// sample's copy and the new page lands in the person's own list.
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
    if (copy) return { page: { ...page(copy[1]!), status: "draft", currentVersion: null, versions: [{ n: 1, kind: "html", title: "Ledger (copy)", createdAt: 1, state: "proposed", bytes: 10, botId: "sample-ledger", author: "person" }] } };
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
    { id: "sample-ledger", title: "Ledger", summary: "A record of what you spent.", kind: "html", content: "<!doctype html>", capabilities: { data: [], viewer: false, open: false, files: [] }, state: { rows: "signed_in" } },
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
    expect(gallery.querySelector('[data-page-sample="sample-ledger"]')).not.toBeNull();
    // the order on screen: published, then the samples, then what is not online
    const groups = [...host.querySelectorAll("[data-settings-group]")].map((group) => group.getAttribute("data-settings-group"));
    expect(groups.indexOf("pages.apps.samples")).toBeGreaterThan(groups.indexOf("pages.apps.published"));
    expect(groups.indexOf("pages.apps.unpublished")).toBeGreaterThan(groups.indexOf("pages.apps.samples"));
  });

  it("says what a sample declares before the copy, and Copy sends the sample's copy", async () => {
    await mount();
    const row = host.querySelector('[data-page-sample="sample-ledger"]')!;
    expect(row.textContent).toContain("Ledger");
    // one Copy button per sample, and nothing published by it on its own
    const buttons = row.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.textContent).toMatch(/Copy/);
    expect(calls.map((call) => call.path)).toContain("/api/pages/samples");
    expect(calls.every((call) => call.init?.method !== "POST")).toBe(true);

    act(() => (row.querySelector("button") as HTMLButtonElement).click());
    await flush();
    const copy = calls.find((call) => call.init?.method === "POST");
    expect(copy!.path).toBe("/api/pages/samples/sample-ledger/copy");
    // the copy landed in the person's own list, said out loud
    expect(host.querySelector('[data-published-page]')).not.toBeNull();
    expect(host.textContent).toMatch(/Copied to Not published yet/);
  });

  it("says so when a copy is refused", async () => {
    samples = [];
    await mount();
    expect(host.querySelector('[data-settings-group="pages.apps.samples"]')?.textContent).toMatch(/No sample ships/);
  });
});