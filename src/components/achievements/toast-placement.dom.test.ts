// @vitest-environment happy-dom
// Where the earned banner sits over an open Settings window (#10013). The
// banner is drawn over the modal windows (z-index 90 over the Settings' 50),
// so wherever it sits it covers the page's controls. Over a conversation it
// keeps its three-quarters place; over an open Settings window the component
// lifts it into the backdrop above that window, clear of every row and button.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type AppState } from "@/state/store";
import { achievementToasts } from "@/lib/achievement-toasts";
import { setLocale } from "@/lib/i18n";

vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => null }));

import { AchievementToaster } from "./AchievementToaster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VIEWPORT = 900;
const BANNER_HEIGHT = 60;
const box = (top: number, height: number): DOMRect => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) });

let root: Root;
let container: HTMLDivElement;
let modal: HTMLElement | null = null;
let modalBox: { top: number; height: number } | null = null;

/** Draw the toaster with an optional Settings window in the page (the shell's
 * order: the window is there before the toaster mounts). happy-dom measures
 * nothing, so both boxes are given by hand. */
async function draw(windowBox: { top: number; height: number } | null) {
  const value = { state: { ...initialState, connected: true, hydrated: true } as AppState, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  modalBox = windowBox;
  modal = windowBox ? document.createElement("div") : null;
  if (modal) {
    modal.setAttribute("data-settings-window", "");
    document.body.prepend(modal);
  }
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this === modal) return box(modalBox?.top ?? 0, modalBox?.height ?? 0);
    if (this.hasAttribute("data-achievement-toaster")) return box(0, BANNER_HEIGHT);
    return box(0, 0);
  };
  await act(async () => {
    root.render(createElement(BotEditorStore, { value: value as never, children: createElement(AchievementToaster) }));
  });
}

/** Put one unlock on screen, the way the live frame does: the queue's burst
 * has settled, so the unlock is given an old enough time. */
async function showBanner() {
  await act(async () => { achievementToasts.enqueue(["first-words"], Date.now() - 60_000); await new Promise((resolve) => setTimeout(resolve, 60)); });
}

/** The banner's centre once on screen: the place the component asked for, or
 * the CSS default (three quarters of the window) when it asked for nothing. */
async function placedCentre(): Promise<number> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(document.querySelector("[data-achievement-toast]"), "the banner is on screen").toBeTruthy();
  const asked = parseFloat(document.documentElement.style.getPropertyValue("--achievement-toast-top"));
  return Number.isFinite(asked) ? asked : VIEWPORT * 0.75;
}

beforeEach(() => {
  setLocale("en");
  achievementToasts.reset();
  document.documentElement.style.removeProperty("--achievement-toast-top");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  modal?.remove();
  modal = null;
  modalBox = null;
  achievementToasts.reset();
  vi.unstubAllGlobals();
});

describe("the earned banner's place over Settings (#10013)", () => {
  it("over a conversation: three quarters down, where it has always been", async () => {
    await draw(null);
    await showBanner();
    expect(await placedCentre()).toBe(VIEWPORT * 0.75);
    expect(document.documentElement.style.getPropertyValue("--achievement-toast-top")).toBe("");
  });

  it("over Settings: lifted into the backdrop above the window, not on its rows", async () => {
    await draw({ top: 100, height: 700 });
    await showBanner();
    const centre = await placedCentre();
    expect(centre).toBe(50); // the middle of the backdrop strip above the window
    expect(centre + BANNER_HEIGHT / 2).toBeLessThan(100); // clear of the window's top edge
  });

  it("over a window that starts low: the banner takes the backdrop above it", async () => {
    await draw({ top: 240, height: 600 });
    await showBanner();
    expect(await placedCentre()).toBe(120);
  });

  it("over a window at the very top: the banner stays on screen", async () => {
    await draw({ top: 24, height: 852 });
    await showBanner();
    expect(await placedCentre()).toBe(BANNER_HEIGHT / 2 + 6); // clamped, never off the top edge
  });
});