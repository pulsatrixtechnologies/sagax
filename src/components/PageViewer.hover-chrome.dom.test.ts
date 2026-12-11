// @vitest-environment happy-dom
// #2336: a page in a window of its own shows only its content until the
// pointer is over the window or the keyboard focus is inside it; the header
// then shows the last refresh on the left and the controls on the right.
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
let pointer: ((inside: boolean) => void) | null = null;
const unsubscribe = vi.fn();
let host: HTMLElement;
beforeEach(() => {
  pointer = null;
  unsubscribe.mockClear();
  window.artifactWindowSelf = {
    fitContent: async () => null,
    isAlwaysOnTop: async () => false,
    setAlwaysOnTop: async () => true,
    onPointer: (cb) => { pointer = cb; return unsubscribe; },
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

describe("own page window: chrome until hover (#2336)", () => {
  it("hides the header while idle and shows it on hover", async () => {
    render({ follow: true });
    await flush();
    expect(surface().dataset.pageChrome).toBe("hidden");
    expect(header().className).toContain("opacity-0");
    // the drag strip is there while the header is hidden too (#6379): a
    // page window moves by grabbing anywhere along its top, first try
    const strip = host.querySelector("[data-page-drag]");
    expect(strip?.className).toContain("window-drag");
    act(() => { surface().dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
    expect(surface().dataset.pageChrome).toBe("shown");
    expect(header().className).not.toContain("opacity-0");
    // the same strip, still the window's drag region (no native title bar)
    expect(host.querySelectorAll("[data-page-drag]").length).toBe(1);
    expect(host.querySelector("[data-page-drag]")?.className).toContain("window-drag");
    act(() => { surface().dispatchEvent(new MouseEvent("pointerout", { bubbles: true })); });
    expect(surface().dataset.pageChrome).toBe("hidden");
  });

  it("shows the header on keyboard focus and hides it when focus leaves", async () => {
    render({ follow: true });
    await flush();
    // no × here (M-20261207-067: the system's buttons close the window).
    // The icon actions fold into one button (D-20261210-029): that button
    // stays in the tab order and reveals the header. The icons inside stay
    // out of the tab order until the button opens, then a focused one
    // reveals the header too.
    const control = host.querySelector("[data-page-actions]") as HTMLButtonElement;
    const pin = host.querySelector("[data-page-pin-bar]") as HTMLButtonElement;
    expect(control.tabIndex).toBe(0);
    expect(pin.tabIndex).toBe(-1);
    act(() => { control.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(surface().dataset.pageChrome).toBe("shown");
    act(() => { control.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })); });
    expect(surface().dataset.pageChrome).toBe("hidden");
    act(() => { control.click(); });
    expect(pin.tabIndex).toBe(0);
    act(() => { pin.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(surface().dataset.pageChrome).toBe("shown");
  });

  it("no × in the bar: the system's window buttons already close the window (M-20261207-067)", async () => {
    render({ follow: true });
    await flush();
    expect(host.querySelector("[data-page-close]")).toBeNull();
  });

  it("shows the last refresh on the left, relative, with the exact time in the tooltip", async () => {
    render({ follow: true });
    await flush();
    const refreshed = host.querySelector("[data-page-refreshed]") as HTMLElement;
    expect(refreshed).not.toBeNull();
    expect(refreshed.textContent).toMatch(/\S/);
    expect(refreshed.title).toMatch(/\S/);
    const header = host.querySelector("[data-page-header]")!;
    // order: last refresh ... title ... controls. The last refresh sits in the
    // bar's start cell since the title is centred in its own column (#4099,
    // #4354), so the order is read in the document, not among the header's
    // direct children.
    const pin = host.querySelector("[data-page-pin-bar]")!;
    expect(header.contains(refreshed)).toBe(true);
    expect(refreshed.parentElement!.querySelectorAll("button")).toHaveLength(0);
    expect(refreshed.compareDocumentPosition(pin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("follows the cursor that main reports, even over the content frame", async () => {
    render({ follow: true });
    await flush();
    expect(pointer).not.toBeNull();
    act(() => pointer!(true));
    expect(surface().dataset.pageChrome).toBe("shown");
    act(() => pointer!(false));
    expect(surface().dataset.pageChrome).toBe("hidden");
    act(() => root!.unmount());
    expect(unsubscribe).toHaveBeenCalled();
    root = createRoot(host);
  });

  it("keeps the header in a browser tab (no desktop window, native chrome stays)", async () => {
    delete window.artifactWindowSelf;
    render({ follow: true });
    await flush();
    expect(surface().dataset.pageChrome).toBeUndefined();
    expect(header().className).not.toContain("opacity-0");
  });

  it("keeps the header always shown in the page over a conversation (no own window)", async () => {
    render({});
    await flush();
    expect(surface().dataset.pageChrome).toBeUndefined();
    expect(header().className).not.toContain("opacity-0");
    expect(host.querySelector("[data-page-refreshed]")).toBeNull();
    expect(header().querySelector("[data-page-drag]")?.classList.contains("window-drag")).toBe(true);
  });
});
