// @vitest-environment happy-dom
// M-20261207-027: an app (a published page) in a window of its own showed no
// window buttons (macOS: traffic lights on hover only, under the page's ×;
// Windows and Linux: a frameless window with none at all) and was very hard to
// move: its header is covered by controls, and the « ⋯ » and Share buttons
// sat inside the drag strip with no no-drag of their own. The window now has
// the main window's chrome (electron/artifact-window.mjs); here: the page
// draws it the way the main window's page does, from the first frame, and
// every control of the header is cut out of the drag region. Review of
// b01553e: the bar floated over the app, so its drag strip covered the top
// of the app's own content (an app's own header, its buttons). In its own
// window the bar is now a row above the app: the drag region and the app
// never overlap, and the top of the app takes clicks.
import { readFileSync } from "node:fs";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_EDGE_FADE_PX } from "../ChatEdgeFade";

let summary: Record<string, unknown>;
// the app was deleted: its own address answers 404 not_found
let deleted = false;
vi.mock("@/state/store", () => {
  class ApiError extends Error {
    status = 0;
    body: unknown = null;
  }
  return {
    api: vi.fn(async (path: string) => {
      if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
      if (deleted && path === "/api/pages/abcdefgh12345678") throw Object.assign(new ApiError("not found"), { status: 404, body: { code: "not_found" } });
      const version = /\/versions\/(\d+)$/.exec(path);
      if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "published", previewPath: `/pages/preview/abcdefgh12345678/${version[1]}` } };
      return { page: summary };
    }),
    useStore: () => ({ state: {}, dispatch: vi.fn() }),
    ApiError,
  };
});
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
  const { PageBoundary } = await import("../PageBoundary");
  const openPage = await import("@/lib/open-page");
  openPage.resetOpenPage();
  return { ...chrome, PageSurface: viewer.PageSurface, PageBoundary };
}

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  deleted = false;
  window.artifactWindowSelf = {
    fitContent: async () => null,
    isAlwaysOnTop: async () => false,
    setAlwaysOnTop: async () => true,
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
 * property, so inline styles are checked on server markup; a rendered
 * useCaptionChrome().dragProps keeps its data-window-drag), else styles.css. */
type Region = "drag" | "no-drag" | "none";
const region = (element: Element): Region | null => {
  const inline = /(?:^|;)\s*-webkit-app-region:\s*([^;]+)/.exec(element.getAttribute("style") ?? "")?.[1].trim();
  if (inline === "drag" || inline === "no-drag") return inline;
  if (element.classList.contains("[-webkit-app-region:initial]")) return "none";
  if (element.classList.contains("window-drag") || element.hasAttribute("data-window-drag")) return "drag";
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
const effective = (element: Element | null): Region | null => {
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

// Geometry. happy-dom lays nothing out, so the vertical box each element
// takes in the window is read off its layout classes (Tailwind: h-14 is
// 56px, h-[52px] 52px, size-9 36px, mt-14 a 56px margin, pt-14 a 56px
// padding): an absolute box at top-0 sits at its parent's top (its padding
// box); an in-flow box starts under its parent's padding and stacks under the in-flow
// boxes before it in a column (a block, a flex-col or a grid), beside them
// in a row (flex); a row is as tall as its tallest child; an unknown height
// runs to the bottom of the window; a box never runs out of its parent's.
// scripts/capture/page-window-controls.mjs measures the same boxes in a real
// Chromium (run.jsonl).
type Span = { top: number; bottom: number };
const height = (element: Element): number => {
  for (const name of element.classList) {
    const scale = /^(?:h|size)-(\d+)$/.exec(name);
    if (scale) return Number(scale[1]) * 4;
    const exact = /^(?:h|size)-\[(\d+)px\]$/.exec(name);
    if (exact) return Number(exact[1]);
  }
  const row = element.classList.contains("flex") && !element.classList.contains("flex-col");
  return row && element.children.length ? Math.max(...[...element.children].map(height)) : Infinity;
};
const marginTop = (element: Element) => (element.classList.contains("mt-14") ? 56 : 0);
const paddingTop = (element: Element) => {
  if (element.classList.contains("pt-14")) return 56;
  // Without a skin loaded, the page's CSS variable uses the fade reach.
  const clearance = /padding-top:\s*var\(--chat-top-fade-clearance, (\d+)px\)/.exec(element.getAttribute("style") ?? "");
  return Number(clearance?.[1] ?? 0);
};
// Tailwind positions sr-only absolutely. The mode announcement before the
// header therefore takes no space in the column, even without a height class.
const outOfFlow = (element: Element) =>
  element.classList.contains("absolute") || element.classList.contains("fixed") || element.classList.contains("sr-only");
function span(element: Element): Span {
  const parent = element.parentElement!;
  const box = parent === host ? { top: 0, bottom: Infinity } : span(parent);
  let top = box.top;
  // sr-only also clips the entire box with inset(50%), leaving no hit area.
  if (element.classList.contains("sr-only")) return { top, bottom: top };
  if (outOfFlow(element)) {
    expect(element.classList.contains("top-0"), `an absolute box the model does not place: ${element.outerHTML.slice(0, 80)}`).toBe(true);
  } else {
    top += paddingTop(parent);
    if (!parent.classList.contains("flex") || parent.classList.contains("flex-col")) {
      for (let before = element.previousElementSibling; before; before = before.previousElementSibling) {
        if (!outOfFlow(before)) top += marginTop(before) + height(before);
      }
    }
  }
  top += marginTop(element);
  return { top, bottom: Math.min(top + height(element), box.bottom) };
}
const overlaps = (a: Span, b: Span) => a.top < b.bottom && b.top < a.bottom;

/** A page in its own window, as main.tsx draws it: its header. */
const surface = async (platform: Platform) => {
  const { PageSurface, PageWindowFrame } = await load(platform);
  draw(createElement(PageWindowFrame, null, createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, follow: true } as never)));
  await flush();
  return host.querySelector("[data-page-header]") as HTMLElement;
};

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
  const headerControls = (header: HTMLElement) => [
    ...header.querySelectorAll("button, input"),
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

  it("in the Claude layout too, the tab keeps that room (interface presets, lot D3c)", async () => {
    // the layout's pane draws the head as a tab; in its own window it stays
    // the window's row, with the room of the system's buttons
    const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
    interfaceLayoutChoice.set("claude");
    try {
      const mac = await surface("darwin");
      expect(mac.dataset.pageHeaderLook).toBe("tab");
      expect(mac.className).toContain("ps-20");
      expect(mac.className).toContain("border-b");
      act(() => root!.unmount());
      root = createRoot(host);
      const windows = await surface("win32");
      expect(windows.dataset.pageHeaderLook).toBe("tab");
      expect(windows.className).toContain("pe-[140px]");
    } finally {
      (await import("@/lib/interface-layout")).interfaceLayoutChoice.set("sagax");
    }
  });

  it("the bar is a row above the app: the window's drag region and the app's frame never overlap", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const header = await surface(platform);
      const frame = host.querySelector("[data-page-viewer-frame]")!;
      const app = span(frame);
      // the bar is a row the height of the main window's bars, at the top;
      // the app's frame starts right under it, no lower
      expect(span(header), platform).toEqual({ top: 0, bottom: 56 });
      expect(app.top, platform).toBe(56);
      // every drag box of the window: its own strip and the bar's
      const drags = [...host.querySelectorAll("*")].filter((element) => region(element) === "drag");
      expect(drags.map((element) => element.hasAttribute("data-window-drag-strip") || element.hasAttribute("data-page-drag")), platform).toEqual([true, true]);
      for (const box of drags) {
        expect(overlaps(span(box), app), `${platform}: ${box.outerHTML.slice(0, 80)}`).toBe(false);
        expect(span(box).bottom).toBeLessThanOrEqual(span(header).bottom);
      }
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it("a click at the top of the app reaches the app: nothing of the window is over it, and the app's column is no-drag", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      await surface(platform);
      const frame = host.querySelector("[data-page-viewer-frame]")!;
      // the part of the page that holds the app's frame (and its panels)
      const column = [...host.querySelector("[data-page-surface]")!.children].find((child) => child.contains(frame))!;
      // the app's top line, where its own header and buttons are
      const line = { top: span(frame).top, bottom: span(frame).top + 1 };
      // nothing outside the app's column reaches that line: not the bar, its
      // strip or its controls, not the window's strip, not the caption buttons
      const over = [...host.querySelectorAll("*")].filter((element) => !column.contains(element) && !element.contains(column) && overlaps(span(element), line));
      expect(over.map((element) => element.outerHTML.slice(0, 80)), platform).toEqual([]);
      // Electron resolves the boxes in document order: the app's column is
      // no-drag, so even a drag box drawn before it could not take its
      // clicks, and no drag box is drawn after it
      expect(effective(frame), platform).toBe("no-drag");
      expect([...host.querySelectorAll("*")].filter((element) => after(column, element) && !column.contains(element) && effective(element) === "drag"), platform).toEqual([]);
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it("the whole bar moves the window: nothing cuts into its strip but the bar's controls and the caption buttons", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const header = await surface(platform);
      for (const strip of [header.querySelector("[data-page-drag]")!, host.querySelector("[data-window-drag-strip]")!]) {
        expect(effective(strip), platform).toBe("drag");
        expect(strip.className).toContain("inset-x-0");
        const captions = host.querySelector("button[aria-label='Close']")?.parentElement ?? null;
        expect(captions === null).toBe(platform === "darwin");
        const cuts = cutsAfter(strip, (element) => header.contains(element) || captions?.contains(element) === true)
          .filter((element) => overlaps(span(element), span(strip)));
        expect(cuts.map((element) => element.outerHTML.slice(0, 60)), platform).toEqual([]);
      }
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it("every control of the header is cut out of the drag region", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const header = await surface(platform);
      const strip = header.querySelector("[data-page-drag]")!;
      // data-page-drag is the bar's own drag strip, not a control
      const named = headerControls(header).filter((control) => !control.hasAttribute("data-page-drag"));
      // M-20261212-002 moves the refresh time into Options.
      expect(header.querySelector("[data-page-refreshed]")).toBeNull();
      // No × in the bar: the system's buttons close the window (M-20261207-067).
      for (const selector of ["[data-page-title]", "[data-page-more]"]) {
        expect(header.querySelector(selector), `${platform}: ${selector}`).not.toBeNull();
      }
      expect(header.querySelector("[data-page-close]"), platform).toBeNull();
      for (const control of named) {
        expect(effective(control), `${platform}: ${control.outerHTML.slice(0, 80)}`).toBe("no-drag");
        expect(after(strip, control)).toBe(true);
      }
      expect(strip.className).toContain("inset-x-0");
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it.each([
    { where: "over its conversation", chatOpen: false },
    { where: "beside its conversation", chatOpen: true },
    { where: "from My apps", chatOpen: undefined },
  ])("$where: the floating bar drags between its controls", async ({ chatOpen }) => {
    delete window.artifactWindowSelf;
    const { PageSurface } = await load("win32");
    const chat = chatOpen === undefined ? undefined : { open: chatOpen, onToggle: vi.fn() };
    draw(createElement(PageSurface, {
      pageId: "abcdefgh12345678",
      onClose: vi.fn(),
      ...(chat ? { chat } : { follow: "quiet" }),
    }));
    await flush();
    const header = host.querySelector("[data-page-header]") as HTMLElement;
    const strip = header.querySelector("[data-page-drag]")!;
    expect(effective(strip)).toBe("drag");
    expect(span(strip)).toEqual(span(header));
    expect(header.className).not.toContain("pe-[140px]");
    expect(header.className).not.toContain("ps-20");
    expect(host.querySelector("button[aria-label='Close']")).toBeNull();
    expect(effective(header.parentElement)).toBe("no-drag");
    for (const selector of ["[data-page-close]", "[data-page-title]", "[data-page-more]"]) {
      expect(header.querySelector(selector), selector).not.toBeNull();
    }
    // D-20261211-020: the chat toggle lives in the menu portal.
    act(() => header.querySelector<HTMLButtonElement>("[data-page-more]")!.click());
    expect(Boolean(document.querySelector("[data-page-chat-toggle]"))).toBe(Boolean(chat));
    for (const button of header.querySelectorAll("button")) {
      expect(effective(button), button.outerHTML.slice(0, 80)).toBe("no-drag");
      expect(after(strip, button)).toBe(true);
    }
    // The body overlaps the strip but must leave it intact in DOM order.
    const body = host.querySelector("[data-page-body]")!;
    expect(effective(body)).toBe("none");
    expect(after(strip, body)).toBe(true);
    expect(overlaps(span(strip), span(body))).toBe(true);
    // The bar floats and uses the chat fade. The frame clears both the band
    // and its fade so that the first row stays readable (M-20261209-018).
    for (const name of ["absolute", "inset-x-0", "top-0"]) expect(header.classList.contains(name), name).toBe(true);
    for (const name of ["relative", "bg-app", "border-b"]) expect(header.classList.contains(name), name).toBe(false);
    expect(header.querySelector(':scope > [data-chat-edge-fade="top"]')).not.toBeNull();
    expect(span(host.querySelector("[data-page-viewer-frame]")!).top).toBe(56 + CHAT_EDGE_FADE_PX.top);
    expect(span(header)).toEqual({ top: 0, bottom: 56 });
  });
});

describe("a page's own window: the other screens keep a drag strip and a way to close, over no control (M-20261207-027)", () => {
  it("the sign-in screen: the window's strip drags, every control under it is cut out", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const { PageWindowFrame } = await load(platform);
      // PairPage's shape: a workspace switcher at the top left (top-12), the form in the middle
      draw(createElement(PageWindowFrame, null, createElement("main", { className: "flex min-h-screen items-center justify-center" },
        createElement("div", { className: "absolute left-3 top-12" }, createElement("button", { type: "button", "data-switcher": "" }, "Workspace")),
        createElement("form", null, createElement("input", { "aria-label": "Email" }), createElement("a", { href: "/pair" }, "Use a code"), createElement("button", { type: "submit" }, "Continue")))));
      const strip = host.querySelector("[data-window-drag-strip]")!;
      expect(effective(strip), platform).toBe("drag");
      const main = host.querySelector("main")!;
      for (const control of main.querySelectorAll("button, input, a")) {
        expect(effective(control), `${platform}: ${control.outerHTML.slice(0, 60)}`).toBe("no-drag");
        expect(after(strip, control)).toBe(true);
      }
      // closed by the system's buttons: drawn by macOS, by the page on Windows
      expect(host.querySelector("button[aria-label='Close']") !== null, platform).toBe(platform === "win32");
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });

  it("an error screen: the strip drags, Reload is cut out, the caption buttons close the window", async () => {
    const { PageWindowFrame, PageBoundary } = await load("win32");
    const Broken = () => { throw new Error("broken"); };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      draw(createElement(PageWindowFrame, null, createElement(PageBoundary, null, createElement(Broken))));
    } finally {
      quiet.mockRestore();
    }
    const reload = host.querySelector("[role=alert] button")!;
    expect(effective(host.querySelector("[data-window-drag-strip]"))).toBe("drag");
    expect(effective(reload)).toBe("no-drag");
    expect(effective(host.querySelector("button[aria-label='Close']"))).toBe("no-drag");
  });

  it("the app deleted: the bar stays a row above the screen, the page's Close clicks", async () => {
    deleted = true;
    for (const platform of ["darwin", "win32"] as const) {
      const header = await surface(platform);
      expect(host.querySelector("[data-page-unavailable='gone']"), platform).not.toBeNull();
      expect(span(header)).toEqual({ top: 0, bottom: 56 });
      expect(effective(header.querySelector("[data-page-drag]")), platform).toBe("drag");
      // no × in the bar here either (M-20261207-067); the screen's own Close
      // is the way back, next to the system's buttons
      expect(header.querySelector("[data-page-close]"), platform).toBeNull();
      // the screen and its Close are under the bar, in the page's no-drag column
      const close = host.querySelector("[data-page-unavailable-close]")!;
      const column = [...host.querySelector("[data-page-surface]")!.children].find((child) => child.contains(close))!;
      expect(span(column).top, platform).toBe(56);
      expect(effective(close), platform).toBe("no-drag");
      act(() => root!.unmount());
      root = createRoot(host);
    }
  });
});
