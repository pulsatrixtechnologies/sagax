// @vitest-environment happy-dom
// #6379: the top strip that moves a page window was very hard to grab. The
// page header hides with the page until the pointer is over the window
// (#2336), and its drag region was drawn inside the header: while the header
// is hidden (the state a page window sits in while reading) nothing moved the
// window, and while it shows, the only drag pixels were the slivers between
// ×, the title pill and the buttons. The fix: a drag strip across the whole
// top of the page window's header, always present, under the header's
// controls, so the header is grabbable anywhere on the first try.
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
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
vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "dark", css: "" }) }));

import { resetOpenPage } from "@/lib/open-page";
import { PageSurface } from "../PageViewer";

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
  summary = { id: "abcdefgh12345678", title: "Bilan", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, versions: [{ n: 1, kind: "html", title: "Bilan", createdAt: 1, state: "published", bytes: 10, botId: "b1" }] };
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
const surface = () => host.querySelector("[data-page-surface]") as HTMLElement;
const header = () => host.querySelector("[data-page-header]") as HTMLElement;
const render = () => act(() => root!.render(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, follow: true } as never)));

// The selectors of the styles.css rule that opts controls inside a drag
// region (and portalled menus) back out. happy-dom gives import.meta.url an
// http:// URL; the file is read from disk.
// happy-dom's matches() drops a comma list after its first :has(), so the
// rule's selector list is split on the commas that sit at depth 0.
const styles = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
const noDragRule = /\/\* Window drag regions\.[\s\S]*?\*\/\s*([^{]+)\{\s*-webkit-app-region: no-drag;/.exec(styles)![1];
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

describe("a page window's drag strip (#6379)", () => {
  it("gives the header a full-width drag strip while the header is hidden", async () => {
    render();
    await flush();
    // idle: the header is hidden (#2336), the window still has to move
    expect(surface().dataset.pageChrome).toBe("hidden");
    const strip = surface().querySelector("[data-page-drag]");
    expect(strip, "no drag strip while the header is hidden").not.toBeNull();
    expect(strip!.getAttribute("aria-hidden")).toBe("true");
    expect(strip!.className).toContain("window-drag");
    // across the whole top edge, the height of the header (h-14), behind the
    // controls (a negative z so the controls above it stay clickable)
    expect(strip!.className).toContain("absolute");
    expect(strip!.className).toContain("inset-x-0");
    expect(strip!.className).toContain("top-0");
    expect(strip!.className).toContain("h-14");
  });

  it("keeps the same strip once the pointer shows the header", async () => {
    render();
    await flush();
    act(() => pointer!(true));
    expect(surface().dataset.pageChrome).toBe("shown");
    const strip = surface().querySelector("[data-page-drag]");
    expect(strip).not.toBeNull();
    expect(strip!.className).toContain("window-drag");
    // one strip, in a stable place: inside the header, behind its controls
    expect(header().contains(strip!)).toBe(true);
    expect(surface().querySelectorAll("[data-page-drag]").length).toBe(1);
    expect(strip!.className).toContain("-z-10");
  });

  it("leaves every control of the header clickable: the no-drag rule cuts them out", () => {
    document.body.innerHTML = '<div class="window-drag" data-window-drag><button data-page-close></button><input><a href="#"></a><span role="button"></span><button data-page-share><span>Share</span></button><div role="menuitem">x</div></div>';
    const strip = document.querySelector(".window-drag")!;
    const controls = [...strip.querySelectorAll("button, input, a, [role]")]
      .filter((element) => element.getAttribute("role") !== "menuitem");
    const matches = controls.map((element) => noDragSelectors.some((selector) => element.matches(selector)));
    // buttons (and the one wrapped in a no-drag wrapper), link, role=button:
    // a menu item is a portal's child, cut out by its own [role="menu"] rule
    expect(matches).toEqual([true, true, true, true, true]);
  });
});
