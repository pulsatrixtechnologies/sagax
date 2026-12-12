// @vitest-environment happy-dom
// M-20261207-049: an app opened as a page (from My apps or from its
// conversation) had no fade between its floating bar and its content, so the
// bar's title pill sat on the app's tabs and neither could be read. It now has
// a bot chat's own fades (ChatEdgeFade, the one implementation): the bar's
// band is the page's ground. The frame keeps clearance for the shared fades
// above the first row and below the last row, including with a docked
// composer. No fade ever takes a click from the app. A page in a window of its own keeps its
// row with a hairline (M-20261207-027), as a chat's own window does: no fade.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let summary: Record<string, unknown>;

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string) => {
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (path.endsWith("/comments") || path.endsWith("/reader-comments")) return { enabled: false, allowed: false, comments: [] };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: Number(version[1]), kind: "html", title: "T", state: "proposed", previewPath: `/pages/preview/abcdefgh12345678/${version[1]}` } };
    return { page: summary };
  }),
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));

vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "dark", css: "" }) }));

import { CHAT_EDGE_FADE_PX } from "./ChatEdgeFade";
import { PageSurface } from "./PageViewer";
import { resetOpenPage } from "@/lib/open-page";
import { t } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  resetOpenPage();
  summary = {
    id: "abcdefgh12345678", title: "Nimbus board", status: "draft", access: "private", expiresAt: null, currentVersion: null,
    botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, comments: 0,
    versions: [{ n: 1, kind: "html", title: "Nimbus board", createdAt: 1, state: "proposed", bytes: 10, botId: "b1" }],
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  delete window.artifactWindowSelf;
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };

async function render(props: Record<string, unknown> = {}) {
  act(() => root!.render(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, ...props } as never)));
  await flush();
}

const header = () => host.querySelector<HTMLElement>("[data-page-header]")!;
const body = () => host.querySelector<HTMLElement>("[data-page-body]")!;
const frame = () => host.querySelector<HTMLIFrameElement>("iframe[data-page-viewer-frame]")!;
const column = () => frame().parentElement!;
const bottomEdge = () => column().querySelector<HTMLElement>(":scope > [data-chat-bottom-edge]");
const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("an app opened as a page has a bot chat's fades (M-20261207-049)", () => {
  for (const [where, props] of [
    ["over its conversation", {}],
    ["from My apps", { follow: "quiet" }],
  ] as const) {
    it(`${where}: the bar's band and fade, the app's column under the bar, the fade at its foot`, async () => {
      await render(props);
      // the top: the chat's own fade, a child of the floating bar
      const top = header().querySelector(':scope > [data-chat-edge-fade="top"]');
      expect(top).not.toBeNull();
      expect(top!.getAttribute("style")).toContain(`var(--color-app) calc(100% - ${CHAT_EDGE_FADE_PX.top}px), transparent`);
      expect(header().classList.contains("absolute")).toBe(true);
      // the app starts under the bar's band (h-14), so the band never hides it
      expect(header().classList.contains("h-14")).toBe(true);
      expect(column().classList.contains("pt-14")).toBe(true);
      expect(body().getAttribute("style")).toContain(`var(--chat-top-fade-clearance, ${CHAT_EDGE_FADE_PX.top}px)`);
      expect(body().style.getPropertyValue("--page-bottom-fade")).toBe(`${CHAT_EDGE_FADE_PX.bottom}px`);
      expect(frame().classList.contains("mb-[var(--page-bottom-fade)]")).toBe(true);
      // the bottom: the chat's bottom fade, after the app in its column, in
      // the column's flow and empty: no room taken, no click taken
      const edge = bottomEdge();
      expect(edge).not.toBeNull();
      expect(follows(frame(), edge!)).toBe(true);
      expect(edge!.classList.contains("absolute")).toBe(false);
      expect(edge!.classList.contains("h-0")).toBe(true);
      expect(edge!.classList.contains("pointer-events-none")).toBe(true);
      expect(edge!.querySelector('[data-chat-edge-fade="bottom"]')).not.toBeNull();
      // one fade per edge, never a second implementation
      expect(host.querySelectorAll("[data-chat-edge-fade]")).toHaveLength(2);
    });
  }

  it("no fade takes a click from the app: only the bar's controls catch the pointer", async () => {
    await render();
    const bar = header();
    expect(bar.classList.contains("pointer-events-none")).toBe(true);
    // the bar's controls catch the pointer, its fade never does (a bare
    // [&>*] would have handed the fade pointer-events: auto)
    expect(bar.className).toContain("[&>:not([data-chat-edge-fade])]:pointer-events-auto");
    expect(bar.className).not.toContain("[&>*]:pointer-events-auto");
    for (const fade of host.querySelectorAll("[data-chat-edge-fade]")) expect(fade.classList.contains("pointer-events-none")).toBe(true);
    expect(host.querySelector("[data-page-close]")).not.toBeNull();
  });

  it("the docked composer sits at the page's foot, on the ground under the app, with the last row clear of the bottom fade", async () => {
    await render({ footer: createElement("div", { "data-composer-dock": "", "data-page-stage-chat": "docked", className: "pointer-events-none" }, "composer") });
    const edge = bottomEdge()!;
    const dock = host.querySelector("[data-composer-dock]")!;
    expect(edge.contains(dock)).toBe(true);
    expect(follows(frame(), edge)).toBe(true);
    // The gap before the dock reserves the fade's full reach.
    expect(edge.classList.contains("absolute")).toBe(false);
    expect(edge.classList.contains("shrink-0")).toBe(true);
    expect(frame().classList.contains("mb-[var(--page-bottom-fade)]")).toBe(true);
    expect(edge.classList.contains("z-[3]")).toBe(true);
    expect(edge.querySelector('[data-chat-edge-fade="bottom"]')).not.toBeNull();
  });

  it("a side panel's first line starts past the bar's fade", async () => {
    await render();
    act(() => host.querySelector<HTMLButtonElement>("[data-page-more]")!.click());
    const comments = [...document.querySelectorAll<HTMLElement>("[data-page-comments]")].find((item) => item.textContent?.startsWith(t("pages.comments.title")));
    act(() => comments!.click());
    await flush();
    const side = host.querySelector<HTMLElement>("[data-page-side]")!;
    expect(side.classList.contains("pt-14")).toBe(true);
    expect(side.parentElement).toBe(body());
    expect(body().getAttribute("style")).toContain(`var(--chat-top-fade-clearance, ${CHAT_EDGE_FADE_PX.top}px)`);
  });

  it("in a window of its own the bar stays a row above the app, with its hairline and no fade (M-20261207-027)", async () => {
    window.artifactWindowSelf = {
      fitContent: async () => null,
      onPointer: () => () => {},
      isAlwaysOnTop: async () => false,
      setAlwaysOnTop: async () => true,
    } as unknown as NonNullable<typeof window.artifactWindowSelf>;
    await render({ follow: true });
    expect(host.querySelector("[data-chat-edge-fade]")).toBeNull();
    expect(bottomEdge()).toBeNull();
    expect(header().classList.contains("border-b")).toBe(true);
    expect(column().classList.contains("pt-14")).toBe(false);
    expect(body().hasAttribute("style")).toBe(false);
    expect(frame().classList.contains("mb-[var(--page-bottom-fade)]")).toBe(false);
  });
});
