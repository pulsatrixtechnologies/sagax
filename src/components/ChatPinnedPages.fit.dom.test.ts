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

import { ChatHeaderBar } from "./ChatHeaderBar";
import { ChatPinnedPages, PINNED_BAR_GAP_PX, PINNED_CHIP_GAP_PX, fitPinnedChips } from "./ChatPinnedPages";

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

const scene = { width: 1180 };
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
  const pillLeft = (width - PILL) / 2;
  const controlsLeft = width - PAD - CONTROLS;
  const right = Math.min(width, pillLeft, controlsLeft);
  return Math.max(0, right - START - PINNED_BAR_GAP_PX);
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
  openPage.mockReset();
  vi.stubGlobal("ResizeObserver", StandInResizeObserver);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute("data-chat-header-bar")) return box(0, 0, scene.width, 52);
    if (this.hasAttribute("data-chat-header-center")) return box((scene.width - PILL) / 2, 8, PILL, 36);
    if (this.hasAttribute("data-chathead-controls")) return box(scene.width - PAD - CONTROLS, 8, CONTROLS, 36);
    if (this.hasAttribute("data-chat-header-start") || this.hasAttribute("data-chat-pinned-pages")) return box(START, 8, 120, 36);
    if (this.hasAttribute("data-pinned-measure")) return box(0, 0, NATURAL, 36);
    if (this.hasAttribute("data-pinned-overflow-measure")) return box(0, 0, OVERFLOW_W, 36);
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
  let x = START;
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
      const items = [...host.querySelectorAll<HTMLElement>("[role='menuitem']")];
      expect(items.map((item) => item.textContent?.trim())).toEqual(hidden.map((panel) => panel.name));
      for (const item of items) {
        expect(item.tagName).toBe("BUTTON");
        expect(item.tabIndex).not.toBe(-1);
      }
      act(() => { items[0]!.click(); });
      expect(openPage).toHaveBeenCalledWith({
        pageId: hidden[0]!.page.pageId,
        botId: hidden[0]!.page.botId,
        threadId: hidden[0]!.page.threadId,
        title: hidden[0]!.name,
      });
    });
  });
});

describe("a visible chip", () => {
  it("opens its page the same way the overflow row does", () => {
    panels.list = makePanels(1);
    scene.width = 1180;
    render();
    const chip = host.querySelector<HTMLElement>("[data-chat-pinned-page]")!;
    act(() => { chip.click(); });
    expect(openPage).toHaveBeenCalledWith({
      pageId: "galleryPin01Page",
      botId: "bot-gallery",
      threadId: "thread-gallery",
      title: "Harbor report",
    });
  });
});
