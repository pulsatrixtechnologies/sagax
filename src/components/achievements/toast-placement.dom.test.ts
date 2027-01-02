// @vitest-environment happy-dom
// Where the earned banner sits while a window holds the screen (#10013). The
// banner is drawn over the windows (z-index 90 over the Settings' 50), so it
// must never sit on one: three quarters down with no window, in the backdrop
// above an open one, and waiting when there is no room there.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type AppState } from "@/state/store";
import { achievementToasts, TOAST_SHOW_MS } from "@/lib/achievement-toasts";
import { setLocale } from "@/lib/i18n";

vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => null }));
const fanfare = vi.hoisted(() => vi.fn());
vi.mock("./unlock-fanfare", () => ({ playUnlockFanfare: fanfare }));

import { AchievementToaster } from "./AchievementToaster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// three lines of text, as the built app draws it
const BANNER_HEIGHT = 60.6;
const rect = (top: number, height: number, width = 900): DOMRect => ({ top, bottom: top + height, left: 0, right: width, width, height, x: 0, y: top, toJSON: () => ({}) });
const boxes = new WeakMap<Element, DOMRect>();
const measure = HTMLElement.prototype.getBoundingClientRect;

let root: Root;
let container: HTMLDivElement;

const wait = (ms = 60) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** A window on the page, its box given by hand (happy-dom measures nothing). */
async function openWindow(top: number, height: number, modal = "true"): Promise<HTMLElement> {
  const element = document.createElement("div");
  element.setAttribute("aria-modal", modal);
  boxes.set(element, rect(top, height));
  await act(async () => { document.body.prepend(element); });
  await wait();
  return element;
}

const close = async (element: HTMLElement) => {
  await act(async () => { element.remove(); });
  await wait();
};

/** Put one unlock on screen, the way the live frame does. */
async function showBanner() {
  achievementToasts.enqueue(["first-words"], Date.now() - 60_000);
  await wait();
}

const toaster = () => document.querySelector<HTMLElement>("[data-achievement-toaster]")!;
const seen = () => !!toaster() && !toaster().hasAttribute("data-waiting");

beforeEach(async () => {
  vi.useFakeTimers();
  setLocale("en");
  achievementToasts.reset();
  fanfare.mockClear();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.hasAttribute("data-achievement-toaster")) return rect(490, BANNER_HEIGHT, 300);
    return boxes.get(this) ?? rect(0, 0, 0);
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const value = { state: { ...initialState, connected: true, hydrated: true } as AppState, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement(AchievementToaster) })); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  document.body.replaceChildren();
  HTMLElement.prototype.getBoundingClientRect = measure;
  achievementToasts.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the earned banner and the windows (#10013)", () => {
  it("over a conversation keeps the stylesheet's place", async () => {
    await showBanner();
    expect(seen()).toBe(true);
    expect(toaster().style.top).toBe("");
    expect(fanfare).toHaveBeenCalledTimes(1);
  });

  it("over an open window takes the backdrop above it", async () => {
    await openWindow(100, 700);
    await showBanner();
    expect(seen()).toBe(true);
    expect(toaster().style.top).toBe("50px");
  });

  it("moves when a window opens after it, and back when that window closes", async () => {
    await showBanner();
    const settings = await openWindow(100, 700);
    expect(toaster().style.top).toBe("50px");
    await close(settings);
    expect(toaster().style.top).toBe("");
    expect(seen()).toBe(true);
    expect(fanfare).toHaveBeenCalledTimes(1);
  });

  it("takes the highest of two windows", async () => {
    await openWindow(240, 400);
    await openWindow(100, 700);
    await showBanner();
    expect(toaster().style.top).toBe("50px");
  });

  it("follows the window's height as the app is resized", async () => {
    const settings = await openWindow(100, 700);
    await showBanner();
    boxes.set(settings, rect(48, 604));
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    await wait();
    expect(seen(), "48px of backdrop cannot hold it").toBe(false);
    boxes.set(settings, rect(120, 700));
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    await wait();
    expect(seen()).toBe(true);
    expect(toaster().style.top).toBe("60px");
  });

  it("waits, silent and with its whole time, while there is no room above the window", async () => {
    const settings = await openWindow(48, 604);
    await showBanner();
    await wait(TOAST_SHOW_MS * 3);
    expect(toaster(), "still held, not spent").toBeTruthy();
    expect(seen()).toBe(false);
    expect(fanfare).not.toHaveBeenCalled();
    await close(settings);
    expect(seen()).toBe(true);
    expect(toaster().style.top).toBe("");
    expect(fanfare).toHaveBeenCalledTimes(1);
    await wait(TOAST_SHOW_MS - 500);
    expect(toaster()).toBeTruthy();
    await wait(1_000);
    expect(toaster()).toBeFalsy();
  });

  it("sits above Settings on a phone, whose backdrop is just tall enough", async () => {
    await openWindow(72, 700);
    await showBanner();
    expect(seen()).toBe(true);
    expect(toaster().style.top).toBe("36px");
  });

  // the centred column sizes each line to its words: only a cap lets a long one be cut
  it("cuts a long line inside the banner instead of running under the badge and the points", () => {
    const css = readFileSync(join(process.cwd(), "src/components/achievements/achievements.css"), "utf8");
    for (const line of [".achievement-toast-name {", ".achievement-toast-reward {"]) {
      const block = css.slice(css.indexOf(line), css.indexOf("}", css.indexOf(line)));
      expect(block, line).toContain("max-width: 100%");
      expect(block, line).toContain("text-overflow: ellipsis");
    }
  });

  it("is not moved by a docked or floating panel", async () => {
    await openWindow(10, 800, "false");
    await showBanner();
    expect(seen()).toBe(true);
    expect(toaster().style.top).toBe("");
  });
});

it("uses the space above recent pages", async () => {
  const pages = await openWindow(510, 210, "false");
  pages.setAttribute("data-home-pages", "");
  await showBanner();
  expect(toaster().style.top).toBe("255px");
});

it("keeps the greeting above recent pages readable too", async () => {
  const pages = await openWindow(476, 200, "false");
  pages.setAttribute("data-home-pages", "");
  const greeting = await openWindow(204, 32, "false");
  greeting.setAttribute("data-greeting-home", "");
  await showBanner();
  expect(toaster().style.top).toBe("102px");
});

it("centres the banner in the remaining space as the sidebar changes", async () => {
  const sidebar = await openWindow(0, 900, "false");
  sidebar.setAttribute("data-sidebar", "");
  boxes.set(sidebar, rect(0, 900, 260));
  await showBanner();
  expect(toaster().style.left).toBe(`${(window.innerWidth + 260) / 2}px`);
  boxes.set(sidebar, rect(0, 900, 60));
  await act(async () => { window.dispatchEvent(new Event("resize")); });
  expect(toaster().style.left).toBe(`${(window.innerWidth + 60) / 2}px`);
  await close(sidebar);
  expect(toaster().style.left).toBe("");
});

it("fits the banner beside a wide sidebar", async () => {
  const sidebar = await openWindow(0, 900, "false");
  sidebar.setAttribute("data-sidebar", "");
  boxes.set(sidebar, rect(0, 900, window.innerWidth - 330));
  await showBanner();
  expect(toaster().style.maxWidth).toBe("322px");
  expect(seen()).toBe(true);
});

it("keeps the pending question above recent pages clear", async () => {
  (await openWindow(540, 200, "false")).setAttribute("data-home-pages", "");
  (await openWindow(240, 280, "false")).setAttribute("data-ask-card", "pending");
  await showBanner();
  expect(toaster().style.top).toBe("120px");
});

it("holds the whole unlock until the phone drawer closes", async () => {
  const drawer = await openWindow(0, 844, "false");
  drawer.setAttribute("data-sidebar", "");
  boxes.set(drawer, rect(0, 844, window.innerWidth - 110));
  await showBanner();
  expect(seen()).toBe(false);
  await wait(TOAST_SHOW_MS * 2);
  await close(drawer);
  expect(seen()).toBe(true);
  expect(fanfare).toHaveBeenCalledTimes(1);
});

it("leaves the banner below a short first question", async () => {
  (await openWindow(120, 160, "false")).setAttribute("data-ask-card", "pending");
  await showBanner();
  expect(toaster().style.top).toBe("");
});

it("does not follow a scrolling question while it still overlaps", async () => {
  const question = await openWindow(350, 400, "false");
  question.setAttribute("data-ask-card", "pending");
  await showBanner();
  const first = toaster().style.top;
  expect(first).not.toBe("");
  boxes.set(question, rect(380, 400));
  await act(async () => { document.dispatchEvent(new Event("scroll")); });
  expect(toaster().style.top).toBe(first);
});

it("keeps clear of the question after the window is resized", async () => {
  (await openWindow(350, 400, "false")).setAttribute("data-ask-card", "pending");
  await showBanner();
  const placed = toaster().style.top;
  expect(placed).not.toBe("");
  await act(async () => { window.dispatchEvent(new Event("resize")); });
  expect(toaster().style.top).toBe(placed);
});

it("reserves 300px for a single achievement before sizing to its words", () => {
  const css = readFileSync(join(process.cwd(), "src/components/achievements/achievements.css"), "utf8");
  expect(css.match(/\.achievement-toast \{[^}]+/)?.[0]).toContain("min-width: 300px");
});

it("coalesces repeated page mutations before reading the banner box", async () => {
  await showBanner();
  const read = vi.spyOn(toaster(), "getBoundingClientRect");
  for (let i = 0; i < 3; i++) {
    container.className = "step-" + i;
    await Promise.resolve();
  }
  expect(read).not.toHaveBeenCalled();
  await wait();
  expect(read).toHaveBeenCalledTimes(1);
});
