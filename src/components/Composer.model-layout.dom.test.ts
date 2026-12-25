// @vitest-environment happy-dom
// Parity (#8693, #8710): the grok layout keeps the model
// out of the message box, as their reference apps do: no chip in the bar,
// no Model row in the + menu, no picker mounted there, whatever the bar's
// own setting says. Every other layout keeps its model control: the chip in
// the bar (Sagax), under the box (Claude), the + menu's Model row (Dots,
// whose preset hides the chip from the bar, #8501).
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { ModelPicker } from "./ModelPicker";
import { setLocale } from "@/lib/i18n";
import { INTERFACE_LAYOUT_IDS, messageBar, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { applyInterfacePreset } from "@/lib/interface-presets";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";

const fixture = vi.hoisted(() => ({ toggleModel: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { queueing: true } }] },
    dispatch: vi.fn(),
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: (props: ComponentProps<typeof ModelPicker>) => {
  if (props.menuControl) props.menuControl.current = { toggle: fixture.toggleModel, close: vi.fn() };
  return createElement("span", { "data-model-picker-mock": "" });
} }));

import { Composer } from "./Composer";

const bot: Bot = {
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "",
  color: "green", notifications: false, unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" },
};

let root: Root;
let container: HTMLDivElement;
const $ = (selector: string) => container.querySelector<HTMLElement>(selector);

/** What the box offers for the model: the picker, where it sits, and the + menu's Model row. */
function modelControls() {
  flushSync(() => root.render(createElement(Composer, { bot })));
  const chip = $("[data-composer-model-chip] [data-model-picker-mock]");
  const under = $("[data-composer-under-row] [data-model-picker-mock]");
  flushSync(() => $("[data-composer-plus]")!.click());
  const menu = $("[data-composer-plus-menu]")!;
  const row = menu.querySelector<HTMLElement>('[data-composer-plus-row="model"]');
  return {
    pickers: container.querySelectorAll("[data-model-picker-mock]").length,
    chip: Boolean(chip),
    under: Boolean(under),
    row,
    rowsClass: menu.querySelector("[data-composer-plus-rows]")?.className ?? null,
    items: [...menu.querySelectorAll<HTMLElement>("[data-composer-plus-item]")].map((item) => item.dataset.composerPlusItem),
  };
}

beforeEach(() => {
  localStorage.clear();
  resetUiLayoutStoreForTests();
  setLocale("en");
  fixture.toggleModel.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

describe("the layout whose reference app has no model control in the box", () => {
  it.each<InterfaceLayoutId>(["grok"])("%s: no chip, no Model row in the + menu, no picker in the box", (id) => {
    interfaceLayoutChoice.set(id);
    const box = modelControls();
    expect(box.pickers).toBe(0);
    expect(box.chip).toBe(false);
    expect(box.under).toBe(false);
    expect(box.row).toBeNull();
    expect(box.rowsClass).toBeNull();
    // the + menu itself is still there, with its first item
    expect(box.items[0]).toBe("attach");
  });

  it.each<InterfaceLayoutId>(["grok"])("%s: still none when the bar's own setting hides the chip", (id) => {
    interfaceLayoutChoice.set(id);
    setUiLayout(hideInZone(getUiLayout(), "composerBar", "model"));
    const box = modelControls();
    expect(box.pickers).toBe(0);
    expect(box.row).toBeNull();
  });

  it.each(["grok"] as const)("%s: the same once the whole preset is applied", (id) => {
    applyInterfacePreset(id);
    const box = modelControls();
    expect(box.pickers).toBe(0);
    expect(box.row).toBeNull();
  });
});

describe("every other layout keeps its model control", () => {
  it("sagax expanded: the chip in the bar, and the Model row a narrow box folds it into", () => {
    messageBar.set("expanded");
    const box = modelControls();
    expect(box.chip).toBe(true);
    expect(box.row).not.toBeNull();
    expect(box.rowsClass).toBe("hidden @max-[35rem]/composer:contents");
  });

  // #10143: the compact bar, the default, took the chip out of the bar at
  // every width and left only the + menu's Model row.
  it.each([
    ["an installation that chose nothing", () => {}],
    ["the sagax preset", () => applyInterfacePreset("sagax")],
    ["the compact bar, chosen", () => messageBar.set("compact")],
  ])("sagax compact, %s: one chip in the bar, and the Model row a narrow box folds it into", (_, choose) => {
    choose();
    const box = modelControls();
    expect(container.querySelector("[data-composer-inline]")).not.toBeNull();
    expect(box.pickers).toBe(1);
    expect(box.chip).toBe(true);
    // the chip leaves the bar only in a narrow box, where the row takes over
    expect($("[data-composer-model-chip]")!.className).toBe("contents @max-[35rem]/composer:hidden");
    // with its wrapper, whose gap alone wraps a phone's bar onto two rows
    expect($('[data-ui-id="chat.composer.model"]')!.className).toBe("@max-[35rem]/composer:hidden");
    expect(box.rowsClass).toBe("hidden @max-[35rem]/composer:contents");
    flushSync(() => box.row!.click());
    expect(fixture.toggleModel).toHaveBeenCalled();
  });

  it("sagax compact: a chip the person hid stays out of the bar, and the + menu keeps its Model row", () => {
    setUiLayout(hideInZone(getUiLayout(), "composerBar", "model"));
    const box = modelControls();
    expect(box.chip).toBe(false);
    expect(box.rowsClass).toBe("contents");
    expect(box.row).not.toBeNull();
  });

  it("claude: the model under the box, not in the bar nor the + menu", () => {
    applyInterfacePreset("claude");
    const box = modelControls();
    expect(box.under).toBe(true);
    expect(box.chip).toBe(false);
    expect(box.row).toBeNull();
  });

  it("dots: the + menu's Model row at every width, and it opens the model menu (#8501)", () => {
    applyInterfacePreset("dots");
    const box = modelControls();
    expect(box.chip).toBe(false);
    expect(box.rowsClass).toBe("contents");
    expect(box.row).not.toBeNull();
    flushSync(() => box.row!.click());
    expect(fixture.toggleModel).toHaveBeenCalled();
  });
});

// The whole matrix, read from the drawn box: a change of any cell is a
// decision, never a side effect of another setting (#10143).
it("draws the model control where each layout says, under both message bar choices", () => {
  const where: Record<string, string> = {};
  for (const id of INTERFACE_LAYOUT_IDS) for (const bar of ["compact", "expanded"] as const) {
    applyInterfacePreset(id);
    messageBar.set(bar);
    const box = modelControls();
    where[`${id}, ${bar}`] = box.chip ? "bar" : box.under ? "under" : box.row ? "plus" : "none";
    flushSync(() => root.render(null));
  }
  expect(where).toEqual({
    "sagax, compact": "bar", "sagax, expanded": "bar",
    "claude, compact": "under", "claude, expanded": "under",
    "grok, compact": "none", "grok, expanded": "none",
    "dots, compact": "plus", "dots, expanded": "plus",
  });
});

it.each(["compact", "expanded"] as const)("keeps the composer ids on their controls when the model moves first in %s mode", (bar) => {
  messageBar.set(bar);
  flushSync(() => root.render(createElement(Composer, { bot })));
  const ids = () => [...container.querySelectorAll("[data-composer-plus], [data-composer-model-chip]")]
    .map(node => node.closest("[data-ui-id]")?.getAttribute("data-ui-id"));
  expect(ids()).toEqual(["chat.composer.plus", "chat.composer.model"]);
  flushSync(() => setUiLayout(moveInZone(getUiLayout(), "composerBar", "model", 0)));
  expect(ids()).toEqual(["chat.composer.model", "chat.composer.plus"]);
});
