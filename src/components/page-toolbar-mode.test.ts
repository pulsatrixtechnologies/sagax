// @vitest-environment happy-dom
// Modes of an open page (D-20261210-029): one at a time, and leaving
// returns the scroll and the selection from before the mode.
import { describe, expect, it } from "vitest";

import { PAGE_SCROLL_MESSAGE } from "../../shared/published-pages";
import {
  enterPageMode,
  isPageModeField,
  pageModeFullscreen,
  pageModePanel,
  pageScrollCommand,
  stepPageMode,
  type PageMode,
  type PageReadingPlace,
} from "./page-toolbar-mode";

const place = (y: number): PageReadingPlace => ({ y, selection: y === 0 ? null : { kind: "text", quote: `line ${y}`, prefix: "", suffix: "", path: "p", tag: "p" } });

describe("enterPageMode", () => {
  it("enters a mode from none, and asking for it again leaves it", () => {
    expect(enterPageMode(null, "comments")).toBe("comments");
    expect(enterPageMode("comments", "comments")).toBeNull();
  });

  it("replaces the mode that is on", () => {
    expect(enterPageMode("edit", "present")).toBe("present");
    expect(enterPageMode("fullscreen", "present")).toBe("present");
    expect(enterPageMode("present", "fullscreen")).toBe("fullscreen");
  });
});

describe("what a mode opens", () => {
  it("opens the side panel for comments, annotate, versions, edit and design", () => {
    for (const mode of ["comments", "annotate", "versions", "edit", "design"] as const) {
      expect(pageModePanel(mode)).toBe(mode);
      expect(pageModeFullscreen(mode)).toBe(false);
    }
  });

  it("fills the monitor for full screen and present, and names them apart", () => {
    expect(pageModePanel("fullscreen")).toBeNull();
    expect(pageModePanel("present")).toBeNull();
    expect(pageModeFullscreen("fullscreen")).toBe(true);
    expect(pageModeFullscreen("present")).toBe(true);
    expect(pageModeFullscreen(null)).toBe(false);
  });
});

describe("stepPageMode", () => {
  const live = place(480);

  it("holds the live place when a mode starts, and restores it when the mode ends", () => {
    const entered = stepPageMode(null, "annotate", null, live);
    expect(entered.restore).toBeNull();
    expect(entered.held).toEqual(live);
    expect(entered.mode).toBe("annotate");

    const during = place(900);
    const left = stepPageMode("annotate", null, entered.held, during);
    expect(left.mode).toBeNull();
    expect(left.restore).toEqual(live);
    expect(left.held).toBeNull();
  });

  it("keeps the original place when a second mode replaces the first", () => {
    const first = stepPageMode(null, "comments", null, live);
    const during = place(900);
    const second = stepPageMode("comments", "edit", first.held, during);
    expect(second.mode).toBe("edit");
    expect(second.restore).toEqual(live);
    expect(second.held).toEqual(live);

    const left = stepPageMode("edit", null, second.held, place(700));
    expect(left.restore).toEqual(live);
  });

  it("does nothing when the mode does not change", () => {
    const held = place(20);
    expect(stepPageMode("edit", "edit", held, live)).toEqual({ mode: "edit", held, restore: null });
  });

  it("covers every mode the page has", () => {
    const modes: PageMode[] = ["comments", "annotate", "versions", "edit", "design", "fullscreen", "present"];
    let current: PageMode | null = null;
    let held: PageReadingPlace | null = null;
    for (const mode of modes) {
      const step = stepPageMode(current, mode, held, live);
      expect(step.mode).toBe(mode);
      current = step.mode;
      held = step.held;
    }
    expect(stepPageMode(current, null, held, place(1)).restore).toEqual(live);
  });
});

describe("pageScrollCommand", () => {
  it("is the scroll message the frame already reports, with the saved place", () => {
    expect(pageScrollCommand(480)).toEqual({ type: PAGE_SCROLL_MESSAGE, v: 1, y: 480 });
    expect(pageScrollCommand(0)).toEqual({ type: PAGE_SCROLL_MESSAGE, v: 1, y: 0 });
  });

  it("drops a place that is not a whole number in range", () => {
    expect(pageScrollCommand(-1)).toBeNull();
    expect(pageScrollCommand(1.5)).toBeNull();
    expect(pageScrollCommand(10_000_001)).toBeNull();
  });
});

describe("isPageModeField", () => {
  it("is true only for a text field inside the mode's panel", () => {
    document.body.innerHTML = '<aside data-page-side="edit"><textarea id="editor"></textarea></aside><input id="title"><textarea id="loose"></textarea>';
    expect(isPageModeField(document.getElementById("editor"))).toBe(true);
    expect(isPageModeField(document.getElementById("title"))).toBe(false);
    expect(isPageModeField(document.getElementById("loose"))).toBe(false);
    expect(isPageModeField(null)).toBe(false);
    document.body.innerHTML = "";
  });
});
