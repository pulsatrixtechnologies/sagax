// @vitest-environment happy-dom
// The Customize editor draws the message box where the chat draws it (#7928).
// Both views are read here through the hook the message box itself uses: the
// chat while the mode is closed, the editor once the mode is open, on the same
// saved layout. A person who saved nothing keeps the chat's default; a saved
// split of 0 (every movable control right of the text) is a real side in both.
import { press, touch } from "../ui-customize/customize-driver.fixture";
import { UiCustomizeChrome } from "../ui-customize";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { composerBarSlots } from "@/lib/composer-bar-layout";
import {
  defaultUiLayout,
  resetUiLayoutStoreForTests,
  setUiLayout,
} from "@/lib/ui-layout/preference";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import type { ZoneLayout } from "@/lib/ui-layout/types";
import { ConfirmProvider } from "../ConfirmProvider";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "../ui-customize/UiCustomizeMode";
import { ComposerMovable, ComposerPlanPlaces, useComposerCustomizeLayout } from "./ComposerCustomize";

let ui: UiCustomizeApi | null = null;
let view: ReturnType<typeof useComposerCustomizeLayout> | null = null;
function Probe() {
  ui = useUiCustomize();
  view = useComposerCustomizeLayout();
  return createElement(ComposerPlanPlaces, null, createElement("input"), createElement(ComposerMovable, { id: "usage" }, createElement("button", null, "Plan")));
}

/** The message box as one line: the controls left of the text, the text, the
 * controls right of it, then Send. */
function drawn(): string[] {
  const slots = composerBarSlots(view!.layout, view!.placement);
  return [...slots.left, "field", ...slots.right, "send"];
}

let host: HTMLDivElement;
let root: Root;

/** Save a layout as the person would, then read the chat and the editor. */
function bothViews(saved: Partial<ZoneLayout>): { chat: string[]; editor: string[] } {
  const base = defaultUiLayout();
  flushSync(() => setUiLayout({ ...base, zones: { ...base.zones, composerBar: { ...base.zones.composerBar, ...saved } } }));
  expect(view!.customizing).toBe(false);
  const chat = drawn();
  flushSync(() => ui!.begin());
  expect(view!.customizing).toBe(true);
  const editor = drawn();
  flushSync(() => ui!.cancel());
  return { chat, editor };
}

beforeEach(() => {
  resetUiLayoutStoreForTests();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(ConfirmProvider, null, createElement(UiCustomizeProvider, null, createElement(Probe), createElement(UiCustomizeChrome)))));
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  resetUiLayoutStoreForTests();
});

describe("the Customize editor shows the chat's message box (#7928)", () => {
  it("a person who saved nothing keeps the chat's default in both views", () => {
    const { chat, editor } = bothViews({});
    expect(chat).toEqual(["plus", "field", "model", "context", "usage", "voice", "send"]);
    expect(editor).toEqual(chat);
  });

  it("a saved split of 0 puts the model right of the text in the chat, as the editor draws it", () => {
    const { chat, editor } = bothViews({ order: ["model", "usage", "voice", "plus"], left: 0 });
    expect(editor).toEqual(["field", "model", "context", "usage", "voice", "plus", "send"]);
    expect(chat).toEqual(editor);
  });

  it("a model saved left of the text is left of it in both views", () => {
    const { chat, editor } = bothViews({ order: ["model", "plus", "usage", "voice"], left: 1 });
    expect(chat).toEqual(["model", "field", "plus", "context", "usage", "voice", "send"]);
    expect(editor).toEqual(chat);
  });

  it("hidden controls and a usage pill out of the bar read the same in both views", () => {
    const hidden = bothViews({ order: ["model", "voice", "plus"], hidden: ["usage"], left: 0 });
    expect(hidden.chat).toEqual(["field", "model", "voice", "plus", "send"]);
    expect(hidden.editor).toEqual(hidden.chat);
    const above = bothViews({ order: ["usage", "plus", "model", "voice"], left: 2, usagePlacement: "above" });
    // the context keeps the place it had in the pill; ComposerShell draws it with the plan, above the box
    expect(above.chat).toEqual(["context", "plus", "field", "model", "voice", "send"]);
    expect(above.editor).toEqual(above.chat);
    const none = bothViews({ order: [], hidden: ["plus", "model", "usage", "voice"], left: 0 });
    expect(none.editor).toEqual(["field", "send"]);
    expect(none.chat).toEqual(none.editor);
  });
});

const places = () => [...host.querySelectorAll("[data-composer-drop]")].map((node) => node.getAttribute("data-composer-drop"));

it("offers the plan's free places while the plan is being set, and only saves the chosen one", () => {
  flushSync(() => ui!.begin());
  // nothing to drop there yet: the box stands as in the chat
  expect(places()).toEqual([]);
  const step = (what: "up" | "down", place: string) => {
    // from the ends of the bar the plan goes on above or under the box
    for (let tries = 0; view!.placement !== place && tries < 8; tries++) press("usage", what, { within: host });
    expect(view!.placement).toBe(place);
  };
  touch("usage", { within: host });
  expect(places()).toEqual(["above", "below"]);
  step("up", "above");
  expect(places()).toEqual(["below"]);
  flushSync(() => ui!.save());
  expect(view!.placement).toBe("above");
  expect(places()).toEqual([]);
  flushSync(() => ui!.begin());
  step("down", "below");
  flushSync(() => ui!.cancel());
  expect(view!.placement).toBe("above");
});

// #10385, M-20261220-058: what is STORED, not what is drawn again from it.
describe("nothing is written about the context or the plan until one of them is moved or hidden", () => {
  const stored = () => localStorage.getItem("sagax.uiLayout.v1");
  const bar = () => (JSON.parse(stored()!) as { zones: { composerBar: ZoneLayout } }).zones.composerBar;
  const save = (saved: Partial<ZoneLayout>) => {
    const base = defaultUiLayout();
    flushSync(() => setUiLayout({ ...base, zones: { ...base.zones, composerBar: { ...base.zones.composerBar, ...saved } } }));
  };
  afterEach(() => flushSync(() => interfaceLayoutChoice.set("sagax")));

  const PLACES: Partial<ZoneLayout>[] = [
    {}, { order: ["usage", "plus", "model", "voice"], left: 2 }, { order: ["plus", "usage", "model", "voice"], left: 2 }, { order: ["plus", "usage", "model", "voice"], left: 1 },
    { order: ["plus", "model", "voice", "usage"], left: 1 }, { order: ["plus", "model", "voice"], hidden: ["usage"], left: 1 }, { usagePlacement: "above" }, { usagePlacement: "below" },
    // with a note left by another button (composer-meter-seats.ts)
    { order: ["plus", "model", "usage"], hidden: ["voice"], left: 1, ringPins: { planStart: false } },
  ];
  it.each(["sagax", "claude", "grok", "dots"] as const)("%s: Customize then Done leaves the stored layout byte for byte, wherever the pill was", (id) => {
    flushSync(() => interfaceLayoutChoice.set(id));
    for (const place of PLACES) {
      save(place);
      const before = stored();
      flushSync(() => ui!.begin());
      flushSync(() => ui!.save());
      expect(stored()).toBe(before);
    }
  });

  it("Claude: another button moved is the only thing written; the plan moved is written, then back is not", () => {
    flushSync(() => interfaceLayoutChoice.set("claude"));
    save({ order: ["plus", "usage", "model", "voice"], left: 2 });
    flushSync(() => ui!.begin());
    flushSync(() => ui!.nudge("composerBar", "voice", -1));
    flushSync(() => ui!.save());
    expect(bar()).toMatchObject({ order: ["plus", "usage", "voice", "model"], left: 2, hidden: [] });
    save({});
    const before = stored();
    flushSync(() => ui!.begin());
    flushSync(() => ui!.nudge("composerBar", "usage", -1));
    expect(ui!.draft.zones.composerBar.order).toEqual(["usage", "plus", "model", "context", "voice"]);
    flushSync(() => ui!.nudge("composerBar", "usage", 1));
    flushSync(() => ui!.save());
    expect(stored()).toBe(before);
    flushSync(() => ui!.begin());
    flushSync(() => ui!.hide("composerBar", "context"));
    flushSync(() => ui!.save());
    // the plan was not touched: it keeps its saved place, and the start of the box where it was seen
    expect(bar()).toMatchObject({ order: ["plus", "model", "usage", "voice"], left: 1, hidden: ["context"], ringPins: { planStart: true } });
  });
});

it("offers no place for the plan while it is hidden", () => {
  flushSync(() => ui!.begin());
  press("usage", "eye", { within: host });
  expect(places()).toEqual([]);
  expect(host.querySelector("input")).toBeTruthy();
});
