// @vitest-environment happy-dom
// M-20261212-002 supersedes #2336: leaving the window must no longer hide controls.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let summary: Record<string, unknown>;
vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string) => {
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "proposed", previewPath: `/pages/preview/abcdefgh12345678/${version[1]}` } };
    return { page: summary };
  }),
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));
vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "dark", css: "" }) }));

import { resetOpenPage } from "@/lib/open-page";
import { PageSurface } from "./PageViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  window.artifactWindowSelf = {
    fitContent: async () => null,
    isAlwaysOnTop: async () => false,
    setAlwaysOnTop: async () => true,
  };
  resetOpenPage();
  summary = { id: "abcdefgh12345678", title: "Bilan", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, versions: [{ n: 1, kind: "html", title: "Bilan", createdAt: 1, state: "proposed", bytes: 10, botId: "b1" }] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  delete window.artifactWindowSelf;
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const render = (props: Record<string, unknown>) =>
  act(() => root!.render(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, ...props } as never)));
const surface = () => host.querySelector("[data-page-surface]") as HTMLElement;
const header = () => host.querySelector("[data-page-header]") as HTMLElement;

function expectVisibleControls() {
  for (const selector of ["[data-page-title]", "[data-page-more]"]) {
    const control = header().querySelector<HTMLElement>(selector);
    expect(control).not.toBeNull();
    // The entire surface has a separate opening animation (fadeOwnWindow).
    for (let node = control; node && node !== surface(); node = node.parentElement) {
      expect(node.hidden).toBe(false);
      expect(node.className).not.toMatch(/opacity-0|invisible|\bhidden\b|group-hover:/);
      expect(node.style.opacity).not.toBe("0");
    }
  }
}

describe("page bar visibility (M-20261212-002)", () => {
  it("keeps the title and Options visible at rest and after pointer exit", async () => {
    render({ follow: true });
    await flush();
    expectVisibleControls();
    for (const type of ["pointerover", "pointerout"]) {
      act(() => { surface().dispatchEvent(new MouseEvent(type, { bubbles: true })); });
      expectVisibleControls();
    }
  });

  it("keeps controls visible through keyboard focus, blur and menu navigation", async () => {
    render({ follow: true });
    await flush();
    // no × here (M-20261207-067: the system's buttons close the window).
    // D-20261211-020: menu actions enter the tab order only when open.
    const control = host.querySelector("[data-page-more]") as HTMLButtonElement;
    expect(control.tabIndex).toBe(0);
    expect(document.querySelector("[data-page-pin-bar]")).toBeNull();
    act(() => { control.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expectVisibleControls();
    act(() => { control.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })); });
    expectVisibleControls();
    act(() => { control.click(); });
    const pin = document.querySelector<HTMLButtonElement>("[data-page-pin-bar]")!;
    expect(pin.tabIndex).toBe(0);
    act(() => { pin.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expectVisibleControls();
  });

  it("no × in the bar: the system's window buttons already close the window (M-20261207-067)", async () => {
    render({ follow: true });
    await flush();
    expect(host.querySelector("[data-page-close]")).toBeNull();
  });

  it.each(["desktop", "browser"])("puts the relative refresh and exact tooltip only in Options (%s)", async (where) => {
    if (where === "browser") delete window.artifactWindowSelf;
    render({ follow: true });
    await flush();
    expect(header().querySelector("[data-page-refreshed]")).toBeNull();
    expect(header().textContent).not.toContain("Updated");
    act(() => { header().querySelector<HTMLButtonElement>("[data-page-more]")!.click(); });
    const caption = document.querySelector<HTMLElement>("[role=menu] [data-page-refreshed]")!;
    expect(caption.textContent).toMatch(/^Updated .+/);
    expect(caption.title).toMatch(/\S/);
    expect(caption.closest("button, a, [role^=menuitem], [tabindex='0']")).toBeNull();
    expect(document.querySelectorAll("[data-page-refreshed]")).toHaveLength(1);
  });

  it("keeps the header in a browser tab (no desktop window, native chrome stays)", async () => {
    delete window.artifactWindowSelf;
    render({ follow: true });
    await flush();
    expectVisibleControls();
  });

  it("keeps the header always shown in the page over a conversation (no own window)", async () => {
    render({});
    await flush();
    expectVisibleControls();
    expect(host.querySelector("[data-page-refreshed]")).toBeNull();
    expect(header().querySelector("[data-page-drag]")?.classList.contains("window-drag")).toBe(true);
  });
});
