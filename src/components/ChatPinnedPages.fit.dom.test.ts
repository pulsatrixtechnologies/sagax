// @vitest-environment happy-dom
// Pinned pages in the chat header: 1, 3 and 8 pages at a narrow, normal and
// wide bar. Chips stay off the name pill and the controls. The ones that do
// not fit are listed, in pin order, by one "+N" chip, and that row opens them.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openPage = vi.hoisted(() => vi.fn());
const panels = vi.hoisted(() => ({ list: [] as Panel[] }));

vi.mock("@/lib/open-page", () => ({
  openPage: (...args: unknown[]) => openPage(...args),
  useOpenPage: () => null,
}));
vi.mock("@/lib/web-panel-preferences", () => ({
  useWebPanels: () => panels.list,
}));

import { morphSession, pageMorphId, resetMorph } from "@/lib/morph-transition";
import { ChatHeaderBar } from "./ChatHeaderBar";
import { ChatPinnedPages, PINNED_BAR_GAP_PX, PINNED_CHIP_GAP_PX, PINNED_TRIGGER_RESERVE_VAR, fitPinnedChips } from "./ChatPinnedPages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Panel = {
  id: string;
  name: string;
  page: { pageId: string; botId: string; threadId: string };
};

const NAMES = ["Harbor report", "Wharf map", "Deck log", "Watch list", "Hold notes", "Route plan", "Pier summary", "Tide grid"];
const NATURAL = 160;
const OVERFLOW_W = 48;
const PILL = 200;
const CONTROLS = 72;
const START = 44;
const PAD = 20;

const scene = { width: 1180, pill: 0, startLeft: START, overflow: OVERFLOW_W, honorReserve: false };
const observers: Array<{ fire: () => void }> = [];

class StandInResizeObserver {
  constructor(private readonly changed: () => void) {
    observers.push(this);
  }
  observe() {}
  disconnect() {}
  fire() { this.changed(); }
}

function makePanels(count: number): Panel[] {
  return NAMES.slice(0, count).map((name, index) => ({
    id: `panel-${index + 1}`,
    name,
    page: {
      pageId: `galleryPin${String(index + 1).padStart(2, "0")}Page`,
      botId: "bot-gallery",
      threadId: "thread-gallery",
    },
  }));
}

function box(left: number, top: number, width: number, height: number): DOMRect {
  const rect = { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON() { return rect; } };
  return rect as DOMRect;
}

function budgetFor(width: number): number {
  const pill = scene.pill > 0 ? scene.pill : PILL;
  const pillLeft = (width - pill) / 2;
  const controlsLeft = width - PAD - CONTROLS;
  const right = Math.min(width, pillLeft, controlsLeft);
  return Math.max(0, right - scene.startLeft - PINNED_BAR_GAP_PX);
}

let host: HTMLDivElement;
let root: Root;

function render() {
  act(() => {
    root.render(createElement(ChatHeaderBar, {
      align: "center",
      startClassName: "max-w-none overflow-hidden",
      start: createElement(ChatPinnedPages) as ReactNode,
      center: createElement("span", null, "Scout"),
    }, createElement("div", { "data-chathead-controls": "" }, "Tools")));
  });
}

beforeEach(() => {
  observers.length = 0;
  scene.width = 1180;
  scene.pill = 0;
  scene.startLeft = START;
  scene.overflow = OVERFLOW_W;
  scene.honorReserve = false;
  openPage.mockReset();
  resetMorph();
  vi.stubGlobal("ResizeObserver", StandInResizeObserver);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute("data-chat-header-bar")) return box(0, 0, scene.width, 52);
    if (this.hasAttribute("data-chat-header-center")) {
      // happy-dom does not apply the bar's max-width. When honorReserve is
      // set, this stands in for that rule: min(60%, 100% - 2 * reserve).
      let pill = scene.pill > 0 ? scene.pill : PILL;
      if (scene.honorReserve) {
        const bar = this.closest<HTMLElement>("[data-chat-header-bar]");
        const reserve = Number.parseFloat(bar?.style.getPropertyValue(PINNED_TRIGGER_RESERVE_VAR) ?? "");
        if (reserve > 0) pill = Math.max(0, Math.min(pill, scene.width * 0.6, scene.width - 2 * reserve));
      }
      return box((scene.width - pill) / 2, 8, pill, 36);
    }
    if (this.hasAttribute("data-chathead-controls")) return box(scene.width - PAD - CONTROLS, 8, CONTROLS, 36);
    if (this.hasAttribute("data-chat-header-start") || this.hasAttribute("data-chat-pinned-pages")) return box(scene.startLeft, 8, 120, 36);
    if (this.hasAttribute("data-pinned-measure")) return box(0, 0, NATURAL, 36);
    if (this.hasAttribute("data-pinned-overflow-measure")) return box(0, 0, scene.overflow, 36);
    const width = Number.parseFloat(this.style.width) || 0;
    return box(0, 0, width, 36);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function placed(): { id: string; right: number }[] {
  let x = scene.startLeft;
  const rows: { id: string; right: number }[] = [];
  for (const chip of host.querySelectorAll<HTMLElement>("[data-chat-pinned-page]")) {
    const width = Number.parseFloat(chip.style.width);
    rows.push({ id: chip.getAttribute("data-chat-pinned-page") ?? "", right: x + width });
    x += width + PINNED_CHIP_GAP_PX;
  }
  const slot = host.querySelector<HTMLElement>("[data-pinned-overflow-slot]");
  if (slot) {
    const width = Number.parseFloat(slot.style.width);
    rows.push({ id: "overflow", right: x + width });
  }
  return rows;
}

const widths = [
  ["narrow", 480],
  ["normal", 760],
  ["wide", 1180],
] as const;

describe.each([1, 3, 8])("%i pinned pages", (count) => {
  describe.each(widths)("at a %s bar", (_label, width) => {
    it("keeps chips off the name pill and opens hidden pages from +N, in pin order", () => {
      panels.list = makePanels(count);
      scene.width = width;
      render();
      const row = host.querySelector<HTMLElement>("[data-chat-pinned-pages]")!;
      expect(row.getAttribute("data-chat-pinned-layout")).toBe("fit");
      const limit = Math.min((width - PILL) / 2, width - PAD - CONTROLS);
      for (const item of placed()) expect(item.right).toBeLessThanOrEqual(limit);
      const list = panels.list;
      const visible = [...host.querySelectorAll<HTMLElement>("[data-chat-pinned-page]")];
      const expected = fitPinnedChips(budgetFor(width), Array.from({ length: count }, () => NATURAL), OVERFLOW_W);
      expect(visible.map((chip) => chip.getAttribute("data-chat-pinned-page"))).toEqual(list.slice(0, expected.visible).map((panel) => panel.id));
      for (const chip of visible) {
        expect(chip.tagName).toBe("BUTTON");
        expect(chip.getAttribute("aria-label")).toBe(list.find((panel) => panel.id === chip.getAttribute("data-chat-pinned-page"))?.name);
        expect(chip.tabIndex).not.toBe(-1);
      }
      const hidden = list.slice(expected.visible);
      const overflow = host.querySelector<HTMLElement>("[data-chat-pinned-overflow]");
      if (hidden.length === 0) {
        expect(overflow).toBeNull();
        return;
      }
      expect(overflow).not.toBeNull();
      expect(overflow!.textContent).toBe(`+${hidden.length}`);
      const trigger = overflow!.closest("button");
      expect(trigger?.tagName).toBe("BUTTON");
      expect(trigger?.getAttribute("aria-haspopup")).toBe("menu");
      act(() => { trigger!.click(); });
      // The header clips inline menus. Follow the trigger to its portal so
      // these checks still cover exactly the rows belonging to this +N.
      const overflowMenu = document.getElementById(trigger!.getAttribute("aria-controls")!);
      expect(overflowMenu?.getAttribute("role")).toBe("menu");
      const items = [...overflowMenu!.querySelectorAll<HTMLElement>("[role='menuitem']")];
      expect(items.map((item) => item.textContent?.trim())).toEqual(hidden.map((panel) => panel.name));
      for (const item of items) {
        expect(item.tagName).toBe("BUTTON");
        expect(item.tabIndex).not.toBe(-1);
      }
      act(() => { items[0]!.click(); });
      // The menu disappears on selection and cannot be a return target.
      expect(morphSession(pageMorphId(hidden[0]!.page.pageId))).toBeNull();
      expect(openPage).toHaveBeenCalledWith({
        pageId: hidden[0]!.page.pageId,
        botId: hidden[0]!.page.botId,
        threadId: hidden[0]!.page.threadId,
        title: hidden[0]!.name,
      });
    });
  });
});

describe("a long centered title", () => {
  it("keeps the overflow trigger usable when the free slot starts under the trigger", () => {
    // 360px, title at the 60% cap (216px, left 72), drawer inset 44. The free
    // slot was 20px (72 - 44 - 8) and the trigger measured 32.84px, so the
    // row clipped it. The header yields and the slot stays at least that wide.
    panels.list = makePanels(8);
    scene.width = 360;
    scene.pill = 216;
    scene.startLeft = 44;
    scene.overflow = 32.84;
    scene.honorReserve = true;
    render();
    const bar = host.querySelector<HTMLElement>("[data-chat-header-bar]")!;
    const reserve = Number.parseFloat(bar.style.getPropertyValue(PINNED_TRIGGER_RESERVE_VAR));
    expect(reserve).toBe(Math.ceil(44 + 32.84 + PINNED_BAR_GAP_PX));
    const slot = host.querySelector<HTMLElement>("[data-pinned-overflow-slot]")!;
    const slotWidth = Number.parseFloat(slot.style.width);
    expect(slotWidth).toBeGreaterThanOrEqual(32.84);
    const row = host.querySelector<HTMLElement>("[data-chat-pinned-pages]")!;
    const rowWidth = Number.parseFloat(row.style.width);
    expect(rowWidth).toBeGreaterThanOrEqual(slotWidth);
    expect(host.querySelectorAll("[data-chat-pinned-page]")).toHaveLength(0);
    const titleWidth = Math.max(0, Math.min(scene.pill, scene.width * 0.6, scene.width - 2 * reserve));
    const titleLeft = (scene.width - titleWidth) / 2;
    expect(scene.startLeft + slotWidth + PINNED_BAR_GAP_PX).toBeLessThanOrEqual(titleLeft + 0.01);
    const trigger = host.querySelector<HTMLElement>("[data-chat-pinned-overflow]")!.closest("button");
    expect(trigger?.tagName).toBe("BUTTON");
  });
});

describe("a visible chip", () => {
  it("opens its page the same way the overflow row does", () => {
    panels.list = makePanels(1);
    scene.width = 1180;
    render();
    const chip = host.querySelector<HTMLElement>("[data-chat-pinned-page]")!;
    act(() => { chip.click(); });
    // Only a visible chip owns the in-app zoom and the return focus.
    expect(morphSession(pageMorphId("galleryPin01Page"))?.opener).toBe(chip);
    expect(openPage).toHaveBeenCalledWith({
      pageId: "galleryPin01Page",
      botId: "bot-gallery",
      threadId: "thread-gallery",
      title: "Harbor report",
    });
  });
});
