// @vitest-environment happy-dom
// #8718: while the Dots theme is worn, Settings > Appearance > Accessibility
// shows that app's contrast menu (System, Medium, Increased) and its text size
// control (minus, plus, Reset) on the person's own two keys. Every other
// theme keeps the two rows it had.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

import { contrastChoice, textSizeChoice } from "@/lib/accessibility-preferences";
import { AccessibilityGroup } from "./AppearanceSettings";

let root: Root;
let container: HTMLDivElement;

const wear = (skin: string) => act(() => { document.documentElement.dataset.skin = skin; });
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const row = (id: string) => container.querySelector<HTMLElement>(`[data-settings-row="${id}"]`)!;
const step = (name: string) => container.querySelector<HTMLButtonElement>(`[data-text-size-step="${name}"]`)!;

beforeEach(() => {
  try { localStorage.clear(); } catch { /* no storage */ }
  contrastChoice.set("system");
  textSizeChoice.set("default");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete document.documentElement.dataset.skin;
});

describe("Accessibility rows under the Dots theme", () => {
  it("shows minus, plus and Reset for the text size, and they move the person's choice", async () => {
    wear("dots-light");
    act(() => root.render(createElement(AccessibilityGroup)));
    await flush();
    expect(row("textSize").querySelectorAll("[data-text-size-step]").length).toBe(3);
    expect(step("reset").disabled, "nothing to reset at the default").toBe(true);
    act(() => step("smaller").click());
    expect(textSizeChoice.get()).toBe("small");
    expect([step("smaller").disabled, step("reset").disabled], "the smallest step: minus rests, Reset wakes").toEqual([true, false]);
    act(() => step("larger").click());
    act(() => step("larger").click());
    act(() => step("larger").click());
    expect(textSizeChoice.get()).toBe("xlarge");
    expect(step("larger").disabled).toBe(true);
    act(() => step("reset").click());
    expect(textSizeChoice.get()).toBe("default");
    expect(row("textSize").querySelector("[data-text-size-value]")?.getAttribute("data-text-size-value")).toBe("default");
  });

  it("keeps the minus and plus glyphs full size under the settings pill padding", async () => {
    const style = document.createElement("style");
    style.textContent = "[data-settings-window] [data-settings-surface] .ui-button { height: 32px; padding-inline: 14px; }";
    document.head.append(style);
    const frame = document.createElement("div");
    frame.setAttribute("data-settings-window", "");
    const surface = document.createElement("div");
    surface.setAttribute("data-settings-surface", "");
    frame.append(surface);
    surface.append(container);
    document.body.append(frame);
    wear("dots-dark");
    act(() => root.render(createElement(AccessibilityGroup)));
    await flush();
    for (const name of ["smaller", "larger"]) {
      const button = step(name);
      const glyph = button.querySelector("svg");
      expect(Number.parseFloat(getComputedStyle(button).paddingInline), name).toBe(0);
      expect(Number.parseFloat(getComputedStyle(glyph!).width), name).toBe(14);
      expect(Number.parseFloat(getComputedStyle(glyph!).height), name).toBe(14);
    }
    expect(Number.parseFloat(getComputedStyle(step("reset")).paddingInline)).toBe(14);
    style.remove();
  });

  it("names the contrast System, Medium or Increased", async () => {
    wear("dots-dark");
    act(() => root.render(createElement(AccessibilityGroup)));
    await flush();
    expect(row("highContrast").textContent).toContain("System");
    act(() => contrastChoice.set("medium"));
    expect(row("highContrast").textContent).toContain("Medium");
    act(() => contrastChoice.set("high"));
    expect(row("highContrast").textContent).toContain("Increased");
  });

  it("follows the theme live: the rows change when Dots is put on or taken off", async () => {
    wear("pulsatrix");
    act(() => root.render(createElement(AccessibilityGroup)));
    await flush();
    expect(container.querySelector("[data-text-size-step]"), "the default theme has no stepper").toBeNull();
    wear("dots-light");
    await flush();
    expect(container.querySelectorAll("[data-text-size-step]").length).toBe(3);
    wear("pulsatrix");
    await flush();
    expect(container.querySelector("[data-text-size-step]")).toBeNull();
  });
});

describe("Accessibility rows under every other theme", () => {
  it("keeps Standard or High and the three sizes, reading a Dots-only value as the default", async () => {
    for (const skin of ["pulsatrix", "claude-light", "reference-dark"]) {
      wear(skin);
      contrastChoice.set("medium");
      textSizeChoice.set("small");
      act(() => root.render(createElement(AccessibilityGroup)));
      await flush();
      expect(container.querySelector("[data-text-size-step]"), skin).toBeNull();
      expect(row("highContrast").textContent, skin).toContain("Standard");
      expect(row("highContrast").textContent, skin).not.toContain("Medium");
      expect(row("textSize").textContent, skin).toContain("Default");
      expect([...container.querySelectorAll("[data-settings-row]")].map((el) => el.getAttribute("data-settings-row")), skin).toEqual(["textSize", "highContrast", "reduceMotion", "arrowPointer"]);
    }
  });
});
