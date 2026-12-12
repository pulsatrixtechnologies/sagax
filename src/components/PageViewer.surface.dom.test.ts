// @vitest-environment happy-dom
// The page view (2026-10-28, the reference design's open page): the title pill
// renames on Enter and cancels on Escape; a newer version named by the
// conversation (the bot changed the page) draws the page again at the place
// its reader had; the × closes.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ path: string; init?: RequestInit }> = [];
let summary: Record<string, unknown>;
let artifactDenied = false;

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path.startsWith("/api/bots/b1/artifacts/")) {
      if (artifactDenied) throw Object.assign(new Error("No such artifact"), { status: 404 });
      return {
        artifact: { id: summary.id, html: "<p>Live artifact</p>", data: { value: 9, at: 2 } },
        versions: [{ rev: 1, html: "<p>Historical artifact</p>", data: { value: 4, at: 1 } }],
      };
    }
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (/\/export\?/.test(path)) return { filename: "bilan.html", html: "<p>Bilan</p>" };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "proposed", previewPath: `/pages/preview/abcdefgh12345678/${version[1]}` } };
    if (init?.method === "PATCH") {
      summary = { ...summary, title: JSON.parse(String(init.body)).title };
      return { page: summary };
    }
    return { page: summary };
  }),
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));

// Keep the real iframe sandbox attributes for the former artifact cases.
vi.mock("./WidgetFrame", async (importOriginal) => ({
  ...await importOriginal<typeof import("./WidgetFrame")>(),
  useWidgetTheme: () => ({ scheme: "dark", css: "" }),
}));

import { resetOpenPage, rememberPagePlace } from "@/lib/open-page";
import { PageSurface } from "./PageViewer";
import { t } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const version = (n: number) => ({ n, kind: "html", title: "Bilan", createdAt: n, state: "proposed", bytes: 10, botId: "b1" });
let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  calls.length = 0;
  artifactDenied = false;
  resetOpenPage();
  summary = { id: "abcdefgh12345678", title: "Bilan", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, versions: [version(1)] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };

function render(props: Record<string, unknown>) {
  act(() => root!.render(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, ...props } as never)));
}

const frameSrc = () => host.querySelector("iframe[data-page-viewer-frame]")?.getAttribute("src") ?? "";

// D-20261211-020 moves the former toolbar buttons into a portal.
function menu() {
  const button = host.querySelector<HTMLButtonElement>("[data-page-more]")!;
  if (button.getAttribute("aria-expanded") !== "true") act(() => button.click());
  return document.querySelector<HTMLElement>('[role="menu"]')!;
}

describe("the open page", () => {
  it("draws the page bare, in the app's theme, at the place its reader had", async () => {
    rememberPagePlace("abcdefgh12345678", 320);
    render({});
    await flush();
    expect(frameSrc()).toMatch(/^\/pages\/preview\/abcdefgh12345678\/1\?bare=1&theme=(light|dark)&y=320&appearance=application$/);
    // Ordinary registry previews continue to use their server URL.
    expect(host.querySelector("iframe[srcdoc]")).toBeNull();
  });

  it.each([undefined, 1])("opens an authorized former artifact inside the reader (selected version %s)", async (selected) => {
    const id = `art_${"a".repeat(60)}`;
    summary = { ...summary, id, artifactPreview: true, versions: [version(1), version(2)] };
    render({ pageId: id, ...(selected === undefined ? {} : { version: selected }) });
    await flush();
    const frame = host.querySelector<HTMLIFrameElement>("iframe[data-page-viewer-frame]");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.getAttribute("srcdoc")).toContain("connect-src 'none'");
    expect(frame?.getAttribute("srcdoc")).toContain(selected === undefined ? "Live artifact" : "Historical artifact");
    expect(calls.some(({ path }) => path === `/api/bots/b1/artifacts/${id}`)).toBe(true);
    expect(menu().querySelector("[data-page-share], [data-page-comments], [data-page-rename], [data-page-edit], [data-page-annotate], [data-page-source], [data-page-download-item]")).toBeNull();
    expect(menu().querySelector("[data-page-versions]")).not.toBeNull();
  });

  it("removes the fallback frame when the artifact route refuses the read", async () => {
    const id = "art_salesboard1";
    summary = { ...summary, id, artifactPreview: true };
    artifactDenied = true;
    render({ pageId: id });
    await flush();
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector("[data-page-unavailable=gone]")).not.toBeNull();
  });

  it("the title pill renames on Enter, and Escape leaves the title as it was", async () => {
    render({});
    await flush();
    const rename = menu().querySelector<HTMLButtonElement>("[data-page-rename]")!;
    act(() => rename.click());
    const input = host.querySelector("[data-page-title-edit] input") as HTMLInputElement;
    expect(input).not.toBeNull();
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector("[data-page-title-edit]")).toBeNull();
    expect(calls.some((call) => call.init?.method === "PATCH")).toBe(false);

    const reopen = menu().querySelector<HTMLButtonElement>("[data-page-rename]")!;
    act(() => reopen.click());
    const field = host.querySelector("[data-page-title-edit] input") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(field, "  Bilan   du mois ");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      (host.querySelector("[data-page-title-edit]") as HTMLFormElement).requestSubmit();
    });
    await flush();
    const patch = calls.find((call) => call.init?.method === "PATCH");
    expect(patch?.path).toBe("/api/pages/abcdefgh12345678");
    expect(JSON.parse(String(patch!.init!.body))).toEqual({ title: "Bilan du mois" });
    expect(host.querySelector("[data-page-title]")?.textContent).toContain("Bilan du mois");
  });

  it("a newer version from the bot is drawn in place, at the same place", async () => {
    render({ latestVersion: 1 });
    await flush();
    expect(frameSrc()).toContain("/1?");
    rememberPagePlace("abcdefgh12345678", 900);
    summary = { ...summary, versions: [version(1), version(2)] };
    render({ latestVersion: 2 });
    await flush();
    expect(frameSrc()).toMatch(/\/2\?bare=1&theme=(light|dark)&y=900&appearance=application$/);
  });

  it("the round × closes", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    act(() => (host.querySelector("[data-page-close]") as HTMLButtonElement).click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("in a window of its own there is no × at all: the system's window buttons close the window (M-20261207-067)", async () => {
    const onClose = vi.fn();
    (window as unknown as { artifactWindowSelf: unknown }).artifactWindowSelf = {
      fitContent: async () => null,
      isAlwaysOnTop: async () => false,
      setAlwaysOnTop: async () => true,
      onPointer: () => () => {},
    };
    try {
      render({ follow: true, onClose });
      await flush();
      expect(host.querySelector("[data-page-close]")).toBeNull();
      // the bar keeps its row and its other controls; nothing was disabled
      expect(menu().querySelector("[data-page-pin-bar]")).not.toBeNull();
      expect(host.querySelector("[data-page-download]")).toBeNull();
      expect(host.querySelector("[data-page-title]")).not.toBeNull();
    } finally {
      delete (window as unknown as { artifactWindowSelf?: unknown }).artifactWindowSelf;
    }
  });

  it("over its conversation (My apps, a bot) the × stays, and closes (D-20261207-005)", async () => {
    const onClose = vi.fn();
    // even followed (My apps opens it in a window), with no own-window
    // bridge it is the main window's bar: the × stays
    render({ follow: true, onClose });
    await flush();
    const close = host.querySelector("[data-page-close]") as HTMLButtonElement;
    expect(close).not.toBeNull();
    act(() => close.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers Always on top only in an own desktop window (#2046)", async () => {
    render({ follow: true });
    await flush();
    act(() => (host.querySelector("[data-page-more]") as HTMLButtonElement).click());
    // the menu portals to document.body
    expect(document.querySelector("[data-page-always-on-top]")).toBeNull();
    // close the menu and remount so open state does not carry over
    act(() => root!.unmount());
    host.innerHTML = "";
    root = createRoot(host);

    const setAlwaysOnTop = vi.fn(async () => true);
    const isAlwaysOnTop = vi.fn(async () => false);
    (window as unknown as { artifactWindowSelf: { isAlwaysOnTop: typeof isAlwaysOnTop; setAlwaysOnTop: typeof setAlwaysOnTop } }).artifactWindowSelf = {
      isAlwaysOnTop,
      setAlwaysOnTop,
    };
    render({ follow: true });
    await flush();
    act(() => (host.querySelector("[data-page-more]") as HTMLButtonElement).click());
    await flush();
    const row = document.querySelector("[data-page-always-on-top]") as HTMLButtonElement;
    expect(row).not.toBeNull();
    expect(row.getAttribute("aria-checked")).toBe("false");
    await act(async () => { row.click(); });
    await flush();
    expect(setAlwaysOnTop).toHaveBeenCalledWith(true);
    delete (window as unknown as { artifactWindowSelf?: unknown }).artifactWindowSelf;
  });
});

describe("top bar: chat toggle and download (#4099)", () => {
  const header = () => host.querySelector("[data-page-header]") as HTMLElement;
  it("download is a row of the menu, not an icon of the bar, and saves the shown version (M-20261207-079)", async () => {
    const createObjectURL = vi.fn(() => "blob:page");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render({});
    await flush();
    expect(header().querySelector("[data-page-download]")).toBeNull();
    act(() => (host.querySelector("[data-page-more]") as HTMLButtonElement).click());
    const items = [...document.querySelectorAll<HTMLButtonElement>("[data-page-download-item]")];
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain(t("pages.download"));
    expect(menu().querySelectorAll("[data-page-pin-bar]")).toHaveLength(1);
    await act(async () => { items[0].click(); });
    await flush();
    expect(calls.some((call) => call.path.endsWith("/api/pages/abcdefgh12345678/versions/1/export?theme=dark") && call.init?.method === "GET")).toBe(true);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    clicked.mockRestore();
  });

  it("pins the page to the chat top bar and unpins it again (#5463)", async () => {
    const { resetWebPanelsForTests, latestWebPanels } = await import("@/lib/web-panel-preferences");
    resetWebPanelsForTests();
    render({});
    await flush();
    const pin = menu().querySelector<HTMLButtonElement>("[data-page-pin-bar]")!;
    expect(pin).not.toBeNull();
    expect(pin.getAttribute("aria-checked")).toBe("false");
    expect(pin.textContent).toBe(t("pages.pinToBar"));
    act(() => pin.click());
    expect(latestWebPanels()).toEqual([{
      id: "panel-1",
      name: "Bilan",
      page: { pageId: "abcdefgh12345678", botId: "b1", threadId: "t1" },
    }]);
    const unpin = menu().querySelector<HTMLButtonElement>("[data-page-pin-bar]")!;
    expect(unpin.getAttribute("aria-checked")).toBe("true");
    expect(unpin.textContent).toBe(t("pages.unpinFromBar"));
    act(() => unpin.click());
    expect(latestWebPanels()).toEqual([]);
    resetWebPanelsForTests();
  });

  it("hides Pin when all slots are occupied", async () => {
    const { setWebPanels } = await import("@/lib/web-panel-preferences");
    const { MAX_WEB_PANELS } = await import("@/lib/web-panels");
    setWebPanels(Array.from({ length: MAX_WEB_PANELS }, (_, i) => ({
      id: `panel-${i + 1}`, name: `Report ${i}`, page: { pageId: `report00${i}`, botId: "b1", threadId: "t1" },
    })));
    try {
      render({});
      await flush();
      expect(menu().querySelector("[data-page-pin-bar]")).toBeNull();
    } finally {
      act(() => setWebPanels([]));
    }
  });

  it("a narrow bar (390 px) still has one download row and one pin row (M-20261207-079)", async () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { width: this.hasAttribute("data-page-header") ? 390 : 0, height: 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      render({});
      await flush();
      expect(header().querySelector("[data-page-download]")).toBeNull();
      expect(header().querySelector("[data-page-pin-bar]")).toBeNull();
      act(() => (host.querySelector("[data-page-more]") as HTMLButtonElement).click());
      expect(document.querySelectorAll("[data-page-download-item]")).toHaveLength(1);
      expect(menu().querySelectorAll("[data-page-pin-bar]")).toHaveLength(1);
    } finally {
      rect.mockRestore();
    }
  });

  it("the chat toggle appears in Options, says its state and calls back", async () => {
    const onToggle = vi.fn();
    render({ chat: { open: false, onToggle } });
    await flush();
    const toggle = menu().querySelector<HTMLButtonElement>("[data-page-chat-toggle]")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.textContent).toBe(t("pages.showConversation"));
    act(() => toggle.click());
    expect(onToggle).toHaveBeenCalledTimes(1);
    render({ chat: { open: true, onToggle } });
    await flush();
    const pressed = menu().querySelector<HTMLButtonElement>("[data-page-chat-toggle]")!;
    expect(pressed.getAttribute("aria-checked")).toBe("true");
    expect(pressed.textContent).toBe(t("pages.hideConversation"));
    // a narrow host can only cover: no toggle at all (hidden, not greyed),
    // but one still takes the conversation away if it is beside
    render({ chat: { open: false, disabled: true, onToggle } });
    await flush();
    expect(menu().querySelector("[data-page-chat-toggle]")).toBeNull();
    render({ chat: { open: true, disabled: true, onToggle } });
    await flush();
    expect(menu().querySelector<HTMLButtonElement>("[data-page-chat-toggle]")!.disabled).toBe(false);
  });

  it("a page with no conversation beside it (its own window) has no chat toggle", async () => {
    render({ follow: true });
    await flush();
    expect(menu().querySelector("[data-page-chat-toggle]")).toBeNull();
    expect(header().querySelector("[data-page-download]")).toBeNull();
    expect(menu().querySelector("[data-page-pin-bar]")).not.toBeNull();
  });
});

describe("page Full screen (#2043)", () => {
  let requestFullscreen: ReturnType<typeof vi.fn>;
  let exitFullscreen: ReturnType<typeof vi.fn>;
  let fullscreenElement: Element | null = null;

  beforeEach(() => {
    fullscreenElement = null;
    requestFullscreen = vi.fn(async function (this: Element) {
      fullscreenElement = document.documentElement;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    exitFullscreen = vi.fn(async () => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: requestFullscreen });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exitFullscreen });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreenElement });
    delete (window as { ogb?: unknown }).ogb;
  });

  afterEach(() => {
    delete (window as { ogb?: unknown }).ogb;
  });

  it("keeps Full screen and Share together in Options (D-20261211-020)", async () => {
    render({});
    await flush();
    expect(menu().querySelector("[data-page-fullscreen]")).not.toBeNull();
    expect(menu().querySelector("[data-page-share]")).not.toBeNull();
  });

  it("asks the OS for full screen during the click and toggles the label", async () => {
    render({});
    await flush();
    const button = () => menu().querySelector<HTMLButtonElement>("[data-page-fullscreen]")!;
    expect(button().getAttribute("aria-checked")).toBe("false");
    let duringClick = false;
    let requestedDuringClick = false;
    requestFullscreen.mockImplementation(async function (this: Element) {
      if (duringClick) requestedDuringClick = true;
      fullscreenElement = document.documentElement;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    await act(async () => {
      duringClick = true;
      button().click();
      duringClick = false;
    });
    expect(requestedDuringClick).toBe(true);
    expect(button().getAttribute("aria-checked")).toBe("true");
    await act(async () => { button().click(); });
    expect(exitFullscreen).toHaveBeenCalled();
  });

  it("uses Electron setFullScreen when the preload bridge is present", async () => {
    const set = vi.fn(async () => true);
    const listeners = new Set<(fullscreen: boolean) => void>();
    window.ogb = {
      windowFullscreen: {
        set,
        state: async () => ({ fullscreen: false }),
        onChanged: (cb: (fullscreen: boolean) => void) => {
          listeners.add(cb);
          return () => { listeners.delete(cb); };
        },
      },
    } as unknown as Window["ogb"];
    render({});
    await flush();
    const fullscreen = menu().querySelector<HTMLButtonElement>("[data-page-fullscreen]")!;
    await act(async () => { fullscreen.click(); });
    expect(set).toHaveBeenCalledWith(true);
    expect(requestFullscreen).not.toHaveBeenCalled();
    await act(async () => { for (const listener of listeners) listener(true); });
    const exit = menu().querySelector<HTMLButtonElement>("[data-page-fullscreen]")!;
    expect(exit.getAttribute("aria-checked")).toBe("true");
    await act(async () => { exit.click(); });
    await act(async () => { for (const listener of listeners) listener(false); });
    // A previous OS exit must not clear the next mode before its own
    // asynchronous fullscreen confirmation arrives.
    const present = menu().querySelector<HTMLButtonElement>("[data-page-present]")!;
    await act(async () => { present.click(); });
    expect(host.querySelector("[data-page-mode]")?.getAttribute("data-page-mode")).toBe("present");
    await act(async () => { for (const listener of listeners) listener(true); });
    await act(async () => { for (const listener of listeners) listener(false); });
    expect(host.querySelector("[data-page-mode]")).toBeNull();
  });

  it("Escape does not close the page while OS full screen is on", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    const fullscreen = menu().querySelector<HTMLButtonElement>("[data-page-fullscreen]")!;
    await act(async () => { fullscreen.click(); });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
