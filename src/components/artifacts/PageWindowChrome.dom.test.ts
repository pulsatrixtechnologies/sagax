// @vitest-environment happy-dom
// M-20261207-027: an app (a published page) in a window of its own showed no
// window buttons (macOS: traffic lights on hover only, under the page's ×;
// Windows and Linux: a frameless window with none at all) and was very hard to
// move: its header is covered by controls, and the « ⋯ » and Share buttons
// sat inside the drag strip with no no-drag of their own. The window now has
// the main window's chrome (electron/artifact-window.mjs); here: the page
// draws it the way the main window's page does, from the first frame, and
// every control of the header is cut out of the drag region.
import { readFileSync } from "node:fs";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let summary: Record<string, unknown>;
vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string) => {
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "published", previewPath: `/pages/preview/abcdefgh12345678/${version[1]}` } };
    return { page: summary };
  }),
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));
vi.mock("../WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "dark", css: "" }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Platform = "darwin" | "win32" | "linux" | null;
const controls = {
  minimize: vi.fn(async () => true),
  toggleMaximize: vi.fn(async () => true),
  close: vi.fn(async () => true),
  state: vi.fn(async () => ({ maximized: false })),
  onMaximizedChanged: vi.fn(() => () => {}),
};

/** The page window's modules as its preload leaves them: the capabilities are
 * read once, from window.ogb, when the module loads (as in the window). */
async function load(platform: Platform) {
  vi.resetModules();
  const bridge = window as unknown as { ogb?: unknown };
  if (platform) bridge.ogb = { platform, windowControls: controls, windowFullscreen: { set: async () => true, state: async () => ({ fullscreen: false }), onChanged: () => () => {} } };
  else delete bridge.ogb;
  const chrome = await import("./PageWindowChrome");
  const viewer = await import("../PageViewer");
  const openPage = await import("@/lib/open-page");
  openPage.resetOpenPage();
  return { ...chrome, PageSurface: viewer.PageSurface };
}

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  window.artifactWindowSelf = {
    fitContent: async () => null,
    isAlwaysOnTop: async () => false,
    setAlwaysOnTop: async () => true,
    onPointer: () => () => {},
  };
  summary = {
    id: "abcdefgh12345678", title: "Rapport mensuel", status: "published", access: "link", expiresAt: null, currentVersion: 1,
    botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, comments: 0,
    versions: [{ n: 1, kind: "html", title: "Rapport mensuel", createdAt: 1, state: "published", bytes: 10, botId: "b1" }],
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  delete window.artifactWindowSelf;
  delete (window as unknown as { ogb?: unknown }).ogb;
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
const draw = (node: ReactNode) => act(() => root!.render(node));

// The styles.css rule that opts controls back out of a drag region (from
// .window-no-drag on, its comments dropped), split on its top-level commas
// (happy-dom's matches() drops a list after a :has()).
const styles = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
const noDragRule = /(\.window-no-drag,[\s\S]*?)\{\s*-webkit-app-region: no-drag;/.exec(styles)![1].replace(/\/\*[\s\S]*?\*\//g, "");
const noDragSelectors: string[] = [];
{
  let depth = 0;
  let current = "";
  for (const character of noDragRule) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      noDragSelectors.push(current.trim());
      current = "";
      continue;
    }
    current += character;
  }
  noDragSelectors.push(current.trim());
}
const matches = (element: Element, selector: string) => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};
/** An element's own -webkit-app-region: its inline style (read off the
 * attribute: happy-dom's CSSStyleDeclaration drops the Electron-only
 * property, so inline styles are checked on server markup), else styles.css. */
const region = (element: Element): "drag" | "no-drag" | null => {
  const inline = /(?:^|;)\s*-webkit-app-region:\s*([^;]+)/.exec(element.getAttribute("style") ?? "")?.[1].trim();
  if (inline === "drag" || inline === "no-drag") return inline;
  if (element.classList.contains("window-drag")) return "drag";
  if (noDragSelectors.some((selector) => matches(element, selector))) return "no-drag";
  return null;
};
/** Server markup of `node` in a fresh document, inline styles kept. */
const markup = (node: ReactNode) => {
  const view = new Window();
  view.document.body.innerHTML = renderToStaticMarkup(node as never);
  return view.document.body as unknown as HTMLElement;
};
/** An element's -webkit-app-region as Blink computes it: its own, else its
 * parent's (the property inherits; headless Chromium reports it so). */
const effective = (element: Element | null): "drag" | "no-drag" | null => {
  for (let node = element; node; node = node.parentElement) {
    const own = region(node);
    if (own) return own;
  }
  return null;
};
/** Electron's drag region is built from the boxes Blink reports in document
 * order: every element with a region adds (drag) or cuts (no-drag) its own
 * box, a later box over an earlier one. The elements after `strip` whose box
 * would cut into it, but for the `allowed` ones (the controls up there). */
function cutsAfter(strip: Element, allowed: (element: Element) => boolean): Element[] {
  const all = [...strip.ownerDocument.body.querySelectorAll("*")];
  return all.slice(all.indexOf(strip) + 1).filter((element) => !strip.contains(element) && effective(element) === "no-drag" && !allowed(element));
}
const after = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & 4);

describe("a page's own window: which document it is", () => {
  it("is a page window only on /artifact-window with a page id", async () => {
    const { isPageWindowLocation } = await load(null);
    expect(isPageWindowLocation({ pathname: "/artifact-window", hash: "#bot=b1&artifact=page%3AabcdEFGH1234" })).toBe(true);
    expect(isPageWindowLocation({ pathname: "/artifact-window", hash: "#bot=b1&artifact=chat%3Adumpling" })).toBe(false);
    expect(isPageWindowLocation({ pathname: "/artifact-window", hash: "#bot=b1&artifact=art_1" })).toBe(false);
    expect(isPageWindowLocation({ pathname: "/", hash: "#bot=b1&artifact=page%3AabcdEFGH1234" })).toBe(false);
  });
});

describe("a page's own window: the system's buttons and the drag strip, from the first frame (M-20261207-027)", () => {
  it("Windows: the drag strip first, the caption buttons last, cut out of every drag region", async () => {
    const { PageWindowFrame } = await load("win32");
    const frame = markup(createElement(PageWindowFrame, null, createElement("main", { "data-child": "" }, "Loading")));
    const [strip, child, captions] = [...frame.children];
    expect(strip!.hasAttribute("data-window-drag-strip")).toBe(true);
    expect(region(strip!)).toBe("drag");
    expect(strip!.className).toContain("top-0");
    expect(strip!.className).toContain("inset-x-0");
    expect(child!.hasAttribute("data-child")).toBe(true);
    expect(region(captions!)).toBe("no-drag");
    expect([...captions!.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Minimize", "Maximize", "Close"]);
    // while the app loads: the top moves the window, nothing but the caption
    // buttons (after it, no-drag) cuts into it, so they still click
    expect(effective(child!)).toBeNull();
    expect(cutsAfter(strip!, (element) => captions!.contains(element))).toEqual([]);
    for (const button of captions!.querySelectorAll("button")) {
      expect(effective(button)).toBe("no-drag");
      expect(after(strip!, button)).toBe(true);
    }
  });

  it("Windows: the caption buttons act on this window (its preload's controls)", async () => {
    const { PageWindowFrame } = await load("win32");
    draw(createElement(PageWindowFrame, null, createElement("main", null, "Loading")));
    const buttons = [...host.querySelectorAll("button")] as HTMLButtonElement[];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Minimize", "Maximize", "Close"]);
    act(() => buttons.forEach((button) => button.click()));
    expect(controls.minimize).toHaveBeenCalledTimes(1);
    expect(controls.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(controls.close).toHaveBeenCalledTimes(1);
    expect(controls.onMaximizedChanged).toHaveBeenCalled();
  });

  it("macOS: the drag strip, no drawn buttons (the system draws the traffic lights)", async () => {
    const { PageWindowFrame } = await load("darwin");
    const frame = markup(createElement(PageWindowFrame, null, createElement("main", null, "Loading")));
    const strip = frame.querySelector("[data-window-drag-strip]")!;
    expect(region(strip)).toBe("drag");
    expect(cutsAfter(strip, () => false)).toEqual([]);
    expect(frame.querySelectorAll("button")).toHaveLength(0);
  });

  it("Linux and a browser tab: nothing drawn, the native frame or the browser's stays", async () => {
    for (const platform of ["linux", null] as const) {
      const { PageWindowFrame } = await load(platform);
      draw(createElement(PageWindowFrame, null, createElement("main", null, "Loading")));
      expect(host.querySelector("[data-window-drag-strip]")).toBeNull();
      expect(host.querySelectorAll("button")).toHaveLength(0);
      expect(host.children).toHaveLength(1);
    }
  });
});

describe("a page's own window: its header keeps clear of the system's buttons and drags the window (M-20261207-027)", () => {
  const surface = async (platform: Platform) => {
    const { PageSurface, PageWindowFrame } = await load(platform);
    draw(createElement(PageWindowFrame, null, createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, follow: true } as never)));
    await flush();
    return host.querySelector("[data-page-header]") as HTMLElement;
  };
  const headerControls = (header: HTMLElement) => [
    ...header.querySelectorAll("button, input, [data-page-refreshed]"),
  ];

  it("macOS: room left of the traffic lights; Windows: room right of the caption buttons", async () => {
    const mac = await surface("darwin");
    expect(mac.className).toContain("ps-20");
    expect(mac.className).not.toContain("pe-[140px]");
    act(() => root!.unmount());
    root = createRoot(host);
    const windows = await surface("win32");
    expect(windows.className).toContain("pe-[140px]");
    expect(windows.className).not.toContain("ps-20");
    // the caption buttons come after the page in the document: last word
    expect(host.lastElementChild!.querySelector("button[aria-label='Close']")).not.toBeNull();
  });

  it("the top of the window drags it: nothing after the header's strip cuts it out but the controls", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const header = await surface(platform);
      const strip = header.querySelector("[data-page-drag]")!;
      expect(effective(strip)).toBe("drag");
      // the Windows caption buttons (none on macOS: the system draws its own)
      const captions = host.querySelector("button[aria-label='Close']")?.parentElement ?? null;
      expect(captions === null).toBe(platform === "darwin");
      // before: the page's body (after the header, from the top edge) inherited
      // the surface's no-drag and cut the whole strip out
      const cuts = cutsAfter(strip, (element) => header.contains(element) || captions?.contains(element) === true || element.closest("[role=menu], [role=dialog]") !== null);
      expect(cuts.map((element) => element.outerHTML.slice(0, 60)), platform).toEqual([]);
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it("every control of the header is cut out of the drag region", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const header = await surface(platform);
      const strip = header.querySelector("[data-page-drag]")!;
      const named = headerControls(header);
      // ×, last refresh, title pill, Download, pin, « ⋯ », Full screen, Share
      for (const selector of ["[data-page-close]", "[data-page-refreshed]", "[data-page-title]", "[data-page-download]", "[data-page-pin-bar]", "[data-page-more] button, button[data-page-more]", "[data-page-fullscreen]", "[data-page-share]"]) {
        expect(header.querySelector(selector), `${platform}: ${selector}`).not.toBeNull();
      }
      for (const control of named) {
        expect(effective(control), `${platform}: ${control.outerHTML.slice(0, 80)}`).toBe("no-drag");
        expect(after(strip, control)).toBe(true);
      }
      expect(strip.className).toContain("inset-x-0");
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it("a page over its conversation (the main window) is unchanged: no room, no strip, no drawn buttons", async () => {
    delete window.artifactWindowSelf;
    const { PageSurface } = await load("win32");
    draw(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {} } as never));
    await flush();
    const header = host.querySelector("[data-page-header]") as HTMLElement;
    expect(header.className).not.toContain("pe-[140px]");
    expect(header.className).not.toContain("ps-20");
    expect(host.querySelector("[data-page-drag]")).toBeNull();
    expect(host.querySelector("button[aria-label='Close']")).toBeNull();
    expect((host.querySelector("[data-page-surface]") as HTMLElement).className).toContain("window-no-drag");
  });
});
