// @vitest-environment happy-dom
// An open page: one expanding action button, and every mode shows how to
// leave it (D-20261210-029).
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
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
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
  act(() => root!.render(createElement(PageSurface, { pageId: "abcdefgh12345678", onClose: () => {}, commentButton: true, ...props } as never)));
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
const cluster = () => host.querySelector<HTMLElement>("[data-page-action-cluster]")!;
const trayButtons = () => [...cluster().querySelector("[data-page-actions-tray]")!.querySelectorAll<HTMLButtonElement>("button")];

function actionName(node: HTMLElement): string | null {
  if (node.hasAttribute("data-page-chat-toggle")) return "chat";
  if (node.hasAttribute("data-page-comments")) return "comments";
  if (node.hasAttribute("data-page-pin-bar")) return "pin";
  if (node.hasAttribute("data-page-more")) return "more";
  if (node.hasAttribute("data-page-fullscreen")) return "fullscreen";
  return null;
}

async function choose(selector: string) {
  act(() => host.querySelector<HTMLButtonElement>("[data-page-more]")!.click());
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
  expect(host.querySelector("[data-page-mode-name]")?.textContent).toBe(label);
  const done = host.querySelector("[data-page-mode-done]");
  expect(done?.textContent).toBe(t("pages.mode.done"));
  expect(done?.getAttribute("aria-label")).toBe(t("pages.mode.leave", { name: label }));
}

describe("the open page's actions fold into one button", () => {
  it("reveals every action in order, from a click or the keyboard, then folds after one", async () => {
    render();
    await flush();
    expect(cluster().getAttribute("data-open")).toBe("false");
    expect(trayButtons().map(actionName)).toEqual(["comments", "pin", "more", "fullscreen"]);
    const share = host.querySelector("[data-page-share]");
    expect(cluster().contains(share)).toBe(false);
    expect(cluster().nextElementSibling).toBe(share);

    const toggle = host.querySelector<HTMLButtonElement>("[data-page-actions]")!;
    toggle.focus();
    act(() => toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(cluster().getAttribute("data-open")).toBe("true");
    expect(trayButtons().map(actionName)).toEqual(["comments", "pin", "more", "fullscreen"]);

    const pin = host.querySelector<HTMLButtonElement>("[data-page-pin-bar]")!;
    act(() => pin.click());
    expect(cluster().getAttribute("data-open")).toBe("false");
    expect(pin.getAttribute("aria-pressed")).toBe("true");
  });

  it("puts the chat toggle first when the conversation can sit beside the page", async () => {
    render({ chat: { open: false, onToggle: vi.fn() } });
    await flush();
    expect(trayButtons().map(actionName)).toEqual(["chat", "comments", "pin", "more", "fullscreen"]);
  });
});

describe("every mode shows its name and how to leave", () => {
  it("shows a pill and Done for each mode, and only one mode at a time", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();

    act(() => host.querySelector<HTMLButtonElement>("[data-page-comments]")!.click());
    await flush();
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

    act(() => host.querySelector<HTMLButtonElement>("[data-page-fullscreen]")!.click());
    await flush();
    expect(host.querySelector("[data-page-mode]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    act(() => host.querySelector<HTMLButtonElement>("[data-page-fullscreen]")!.click());
    await flush();
    expectMode("fullscreen", t("pages.fullscreen"));
    expect(host.querySelector("[data-page-side]")).toBeNull();
  });

  it("Escape leaves a mode field first, then Done and Escape leave the mode", async () => {
    const onClose = vi.fn();
    render({ onClose });
    await flush();
    act(() => host.querySelector<HTMLButtonElement>("[data-page-comments]")!.click());
    await flush();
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

    act(() => host.querySelector<HTMLButtonElement>("[data-page-comments]")!.click());
    await flush();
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

    act(() => host.querySelector<HTMLButtonElement>("[data-page-fullscreen]")!.click());
    await flush();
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
    act(() => host.querySelector<HTMLButtonElement>("[data-page-comments]")!.click());
    await flush();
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
    act(() => host.querySelector<HTMLButtonElement>("[data-page-comments]")!.click());
    await flush();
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
