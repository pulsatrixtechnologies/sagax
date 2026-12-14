// @vitest-environment happy-dom
// An open page: one Options menu, and every mode shows how to
// leave it (D-20261210-029). The mode's side panel has no close of its own
// (M-20261212-007): Done in the bar and Escape end the mode.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ path: string; init?: RequestInit }> = [];
let summary: Record<string, unknown>;

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (path.endsWith("/source")) return { version: { kind: "html" }, content: "<p>Harbor notes</p>" };
    if (path.endsWith("/comments")) return { comments: [] };
    if (path.endsWith("/reader-comments")) return { comments: [], enabled: false, allowed: true };
    if (path === "/api/pages/design-systems") return { systems: [] };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) {
      const n = Number(version[1]);
      const entry = (summary.versions as { n: number; kind?: string }[]).find((item) => item.n === n);
      return { version: { n, kind: entry?.kind ?? "html", title: "Harbor notes", state: "proposed", previewPath: `/pages/preview/abcdefgh12345678/${n}` } };
    }
    return { page: summary };
  }),
  useStore: () => ({ state: { bots: [] }, dispatch: vi.fn() }),
  ApiError: class ApiError extends Error {},
}));

vi.mock("./WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "dark", css: "" }) }));

import { pagePlace, rememberPagePlace, resetOpenPage } from "@/lib/open-page";
import { t } from "@/lib/i18n";
import { PAGE_MODE_EXIT_MESSAGE, PAGE_SELECTION_MESSAGE, pageSelectionRequest } from "../../shared/page-selection";
import { PageSurface } from "./PageViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const version = (n: number, kind = "design") => ({ n, kind, title: "Harbor notes", createdAt: n, state: "proposed", bytes: 12, botId: "b1" });
let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  calls.length = 0;
  resetOpenPage();
  summary = {
    id: "abcdefgh12345678", title: "Harbor notes", status: "draft", access: "private", expiresAt: null,
    currentVersion: null, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false,
    versions: [version(1), version(2)],
  };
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

function render(props: Record<string, unknown> = {}) {
  act(() => root!.render(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, ...props } as never)));
}

const frameSrc = () => host.querySelector("iframe[data-page-viewer-frame]")?.getAttribute("src") ?? "";
const shownFrame = () => host.querySelector<HTMLIFrameElement>("iframe[data-page-viewer-frame]")!;

/** The page's own frame inside the preview wrapper, as the viewer finds it. */
function installInner(frame: HTMLIFrameElement) {
  const posted: unknown[] = [];
  const inner = { postMessage: (data: unknown) => { posted.push(data); } };
  const wrapper = { frames: [inner], postMessage: () => {} };
  Object.defineProperty(frame, "contentWindow", { configurable: true, get: () => wrapper });
  return { inner, wrapper, posted };
}

const anchor = { kind: "text" as const, quote: "Harbor", prefix: "", suffix: "", path: "p", tag: "p" };
const selectionPosts = (posted: unknown[]) => posted.filter((message) => (message as { type?: string }).type === PAGE_SELECTION_MESSAGE);
const options = () => host.querySelector<HTMLButtonElement>("[data-page-more]")!;
function openMenu() {
  act(() => options().click());
  return document.querySelector<HTMLElement>('[role="menu"]')!;
}

async function choose(selector: string) {
  openMenu();
  await flush();
  const item = document.querySelector<HTMLButtonElement>(selector);
  expect(item).not.toBeNull();
  act(() => item!.click());
  await flush();
}

function expectMode(mode: string, label: string) {
  const status = host.querySelector("[data-page-mode]");
  expect(status?.getAttribute("data-page-mode")).toBe(mode);
  expect(host.querySelectorAll("[data-page-mode]")).toHaveLength(1);
  // M-20261212-003 replaces both text pills with named icon buttons.
  const active = host.querySelector("button[data-page-mode-name]");
  expect(active?.getAttribute("aria-label")).toBe(label);
  expect(active?.getAttribute("title")).toBe(label);
  expect(active?.getAttribute("aria-pressed")).toBe("true");
  expect(active?.querySelector("svg")).toBeTruthy();
  // Announce the change outside the buttons so the bar stays icon-only.
  expect(host.querySelector('[data-page-surface] > [role="status"]')?.textContent).toBe(label);
  expect(status?.textContent).toBe("");
  const done = host.querySelector("[data-page-mode-done]");
  expect(done?.querySelector("svg")).toBeTruthy();
  expect(done?.getAttribute("title")).toBe(t("pages.mode.done"));
  expect(done?.getAttribute("aria-label")).toBe(t("pages.mode.leave", { name: label }));
}

// D-20261211-020 replaces the expanding row of #7332. Share now belongs to the same menu as the other actions.
describe("one Options menu and Close", () => {
  it("offers every design page action once with an icon and a name", async () => {
    render({ chat: { open: false, onToggle: vi.fn() } });
    await flush();
    expect([...host.querySelectorAll("[data-page-header] button")]).toEqual([host.querySelector("button[data-page-title]"), options(), host.querySelector("[data-page-close]")]);
    expect(options().getAttribute("aria-label")).toBe(t("pages.actions"));
    const menu = openMenu();
    const actions = ["chat-toggle", "comments", "pin-bar", "fullscreen", "versions", "annotate", "present", "edit", "design-system", "share", "download-item", "decline", "customize"];
    expect(menu.querySelectorAll("button")).toHaveLength(actions.length);
    for (const action of actions) {
      const row = menu.querySelector<HTMLButtonElement>(`[data-page-${action}]`)!;
      expect(row.querySelector("svg"), action).not.toBeNull();
      expect(row.textContent?.trim(), action).toBeTruthy();
      expect(row.disabled).toBe(false);
    }
  });

  it("hides unavailable actions for a conversation-only page with a single HTML version", async () => {
    summary = { ...summary, conversationOnly: true, currentVersion: 1, versions: [version(1, "html")] };
    render({ chat: { open: false, disabled: true, onToggle: vi.fn() } });
    await flush();
    const menu = openMenu();
    expect(menu.querySelector("[data-page-chat-toggle], [data-page-versions], [data-page-design-system], [data-page-share], [data-page-decline], [data-page-source-refresh], [data-page-always-on-top], :disabled")).toBeNull();
    expect(menu.querySelector("[data-page-download-item]")).not.toBeNull();
  });

  it("opens the existing Share dialog and closes the menu", async () => {
    render();
    await flush();
    await choose("[data-page-share]");
    expect(document.querySelector("[role=menu]")).toBeNull();
    expect(host.querySelector("[data-page-share-popover]")).not.toBeNull();
  });

  it("remeasures Options on an ancestor scroll but keeps the menu height capped during its own scroll", async () => {
    render();
    await flush();
    const menu = openMenu();
    const measure = vi.spyOn(options(), "getBoundingClientRect");
    menu.dispatchEvent(new Event("scroll"));
    expect(measure).not.toHaveBeenCalled();
    host.dispatchEvent(new Event("scroll"));
    expect(measure).toHaveBeenCalled();
    measure.mockRestore();
  });

  it("navigates the menu and returns focus without leaving Comments", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    await choose("[data-page-comments]");
    expectMode("comments", t("pages.comments.title"));
    const menu = openMenu();
    const rows = menu.querySelectorAll("button");
    expect(rows[0].getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(rows[0]);
    const key = (key: string) => act(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    key("ArrowDown");
    expect(document.activeElement).toBe(rows[1]);
    key("ArrowUp");
    expect(document.activeElement).toBe(rows[0]);
    key("Escape");
    expect(document.activeElement).toBe(options());
    expect(options().getAttribute("aria-expanded")).toBe("false");
    expectMode("comments", t("pages.comments.title"));
    act(() => host.querySelector<HTMLButtonElement>("[data-page-mode-done]")!.click());
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("every mode shows its name and how to leave", () => {
  it("shows a mode icon and Done for each mode, and only one mode at a time", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();

    await choose("[data-page-comments]");
    expectMode("comments", t("pages.comments.title"));
    expect(host.querySelector("[data-page-side]")?.getAttribute("data-page-side")).toBe("comments");

    await choose("[data-page-edit]");
    expectMode("edit", t("pages.edit"));
    expect(host.querySelector("[data-page-side]")?.getAttribute("data-page-side")).toBe("edit");
    expect(host.querySelector("[data-page-editor]")).not.toBeNull();

    await choose("[data-page-annotate]");
    expectMode("annotate", t("pages.mode.annotate"));
    expect(frameSrc()).toContain("annotate=1");
    expect(host.querySelector("[data-page-editor]")).toBeNull();

    await choose("[data-page-versions]");
    expectMode("versions", t("pages.mode.versions"));
    expect(host.querySelector("[data-page-side]")?.getAttribute("data-page-side")).toBe("versions");

    await choose("[data-page-design-system]");
    expectMode("design", t("pages.designSystem"));

    await choose("[data-page-present]");
    expectMode("present", t("pages.present"));
    expect(host.querySelector("[data-page-side]")).toBeNull();
    expect(t("pages.present")).not.toBe(t("pages.fullscreen"));

    await choose("[data-page-fullscreen]");
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await choose("[data-page-fullscreen]");
    expectMode("fullscreen", t("pages.fullscreen"));
    expect(host.querySelector("[data-page-side]")).toBeNull();
  });

  // M-20261212-007: two X one under the other read as two ways to close. The
  // page's bar ends the mode (Done, Escape); the panel's header keeps only
  // the mode's icon, its name and its count.
  it("holds no close of its own where the bar has Done; Escape still leaves the mode and the focus goes back to Options", async () => {
    render();
    await flush();
    await choose("[data-page-comments]");
    expectMode("comments", t("pages.comments.title"));
    expect(host.querySelector("[data-page-mode-done]")).not.toBeNull();
    const panel = host.querySelector<HTMLElement>("[data-page-side]")!;
    expect(panel.querySelector("[data-page-side-close]")).toBeNull();
    expect(panel.querySelector("[data-page-side-header] button")).toBeNull();
    expect(document.activeElement).toBe(panel);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector("[data-page-side]")).toBeNull();
    expect(host.querySelector("[data-page-mode-done]")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("[data-page-more]"));
  });

  it("Escape leaves a mode field first, then Done and Escape leave the mode", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    await choose("[data-page-comments]");
    const field = host.querySelector<HTMLTextAreaElement>("[data-page-side] textarea")!;
    expect(field).not.toBeNull();
    field.focus();
    act(() => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.activeElement).not.toBe(field);
    expectMode("comments", t("pages.comments.title"));
    expect(onClose).not.toHaveBeenCalled();

    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(host.querySelector("[data-page-side]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await choose("[data-page-comments]");
    act(() => host.querySelector<HTMLButtonElement>("[data-page-mode-done]")!.click());
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape leaves full screen and present without closing the page", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    await choose("[data-page-present]");
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await choose("[data-page-fullscreen]");
    expectMode("fullscreen", t("pages.fullscreen"));
    act(() => host.querySelector<HTMLButtonElement>("[data-page-mode-done]")!.click());
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("returns the page to the place it had before the mode", async () => {
    rememberPagePlace("abcdefgh12345678", 480);
    render();
    await flush();
    expect(frameSrc()).toContain("y=480");
    await choose("[data-page-annotate]");
    expect(frameSrc()).toContain("annotate=1");
    expect(frameSrc()).toContain("y=480");
    rememberPagePlace("abcdefgh12345678", 900);
    act(() => host.querySelector<HTMLButtonElement>("[data-page-mode-done]")!.click());
    await flush();
    expect(pagePlace("abcdefgh12345678")).toBe(480);
    expect(frameSrc()).not.toContain("annotate=1");
    expect(frameSrc()).toContain("y=480");
  });

  it("Escape from the focused page frame leaves the mode, and only that frame is heard", async () => {
    // D-20261206-088: a keydown inside the frame never reaches this window.
    // The frame relays mode exit. A message from anywhere else leaves the mode open.
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    await choose("[data-page-comments]");
    const frame = shownFrame();
    const { inner, wrapper } = installInner(frame);
    frame.focus();
    expect(document.activeElement).toBe(frame);
    expectMode("comments", t("pages.comments.title"));

    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: PAGE_MODE_EXIT_MESSAGE, v: 1 }, source: wrapper as never })); });
    expectMode("comments", t("pages.comments.title"));
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: PAGE_MODE_EXIT_MESSAGE, v: 2 }, source: inner as never })); });
    expectMode("comments", t("pages.comments.title"));

    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: PAGE_MODE_EXIT_MESSAGE, v: 1 }, source: inner as never })); });
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends the selection to the frame that stays when the mode does not reload it", async () => {
    // D-20261206-088: comments leave the preview address alone, so the anchor
    // goes to the frame that is already on screen.
    render();
    await flush();
    const frame = shownFrame();
    const { inner, posted } = installInner(frame);
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: PAGE_SELECTION_MESSAGE, v: 1, anchor, rect: { x: 4, y: 8, w: 20, h: 12 } },
        source: inner as never,
      }));
    });
    await choose("[data-page-comments]");
    act(() => host.querySelector<HTMLButtonElement>("[data-page-mode-done]")!.click());
    await flush();
    expect(shownFrame()).toBe(frame);
    expect(selectionPosts(posted)).toEqual([pageSelectionRequest(anchor)]);
  });

  it("restores the selection when the frame after annotate loads, not on the one that is leaving", async () => {
    // D-20261206-088: leaving annotate changes the preview address. The
    // selection used to be posted to the outgoing frame and never arrived.
    render();
    await flush();
    const first = shownFrame();
    const before = installInner(first);
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: PAGE_SELECTION_MESSAGE, v: 1, anchor, rect: { x: 4, y: 8, w: 20, h: 12 } },
        source: before.inner as never,
      }));
    });
    await choose("[data-page-annotate]");
    const outgoing = shownFrame();
    expect(outgoing).not.toBe(first);
    expect(outgoing.getAttribute("src")).toContain("annotate=1");
    const leaving = installInner(outgoing);
    act(() => host.querySelector<HTMLButtonElement>("[data-page-mode-done]")!.click());
    await flush();
    expect(selectionPosts(leaving.posted)).toEqual([]);
    const arrived = shownFrame();
    expect(arrived).not.toBe(outgoing);
    expect(arrived.getAttribute("src")).not.toContain("annotate=1");
    const next = installInner(arrived);
    act(() => { arrived.dispatchEvent(new Event("load")); });
    expect(selectionPosts(next.posted)).toEqual([pageSelectionRequest(anchor)]);
  });
});
