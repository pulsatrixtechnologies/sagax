// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contrastRatio, toneForSurface } from "@/lib/color-contrast";
import { HEX_APPLY_PAUSE_MS } from "@/lib/colour-parse";
import { loadLocale } from "@/lib/i18n";
import { ColourPicker } from "./ColourPicker";
import { loadBakedStill } from "./shape-stills";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

function mount(value: string, extra: { surface?: string; fieldKey?: string; appearance?: { color: "green"; mascotLook: { character: "shape"; shape: "cup" } } } = {}) {
  function Harness() {
    const [hex, setHex] = useState(value);
    return createElement(ColourPicker, {
      value: hex,
      onChange: setHex,
      label: "Colour",
      previewName: "Ada",
      surface: extra.surface,
      fieldKey: extra.fieldKey,
      appearance: extra.appearance,
    });
  }
  act(() => { root.render(createElement(Harness)); });
}

function picker(): HTMLElement {
  const node = host.querySelector<HTMLElement>("[data-colour-picker]");
  if (!node) throw new Error("colour picker missing");
  return node;
}

function press(target: Element, key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, shiftKey });
  act(() => { target.dispatchEvent(event); });
  return event;
}

beforeEach(async () => {
  await loadLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("ColourPicker", () => {
  it("has no system colour dialog, and the hex field accepts rgb()", () => {
    mount("#ff0000", { fieldKey: "from" });
    expect(host.querySelector('input[type="color"]')).toBeNull();
    const input = host.querySelector<HTMLInputElement>('[data-custom-hex="from"]')!;
    expect(input.getAttribute("data-custom-colour")).toBe("from");
    expect(input.maxLength).toBe(-1);
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "rgb(1, 164, 146)");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("rgb(1, 164, 146)");
    expect(picker().getAttribute("data-colour-value")).toBe("#01a492");
    expect(host.querySelector("[data-colour-name]")!.textContent).toBe("Ada");
  });

  it("moves in the saturation area and on the hue with the arrow keys", () => {
    mount("#ff0000");
    const sv = host.querySelector<HTMLElement>("[data-colour-sv]")!;
    const left = press(sv, "ArrowLeft");
    expect(left.defaultPrevented).toBe(true);
    expect(picker().getAttribute("data-colour-value")).not.toBe("#ff0000");
    mount("#ff0000");
    const hue = host.querySelector<HTMLElement>("[data-colour-hue]")!;
    press(hue, "ArrowRight");
    const next = picker().getAttribute("data-colour-value");
    expect(next).not.toBe("#ff0000");
    expect(next!.slice(3, 5) > "00").toBe(true);
    press(hue, "ArrowLeft");
    expect(picker().getAttribute("data-colour-value")).toBe("#ff0000");
  });

  it("applies a skin swatch", () => {
    mount("#000000");
    const red = host.querySelector<HTMLButtonElement>('[data-colour-preset="red"]')!;
    act(() => { red.click(); });
    expect(picker().getAttribute("data-colour-value")).toBe("#ef4444");
    expect(red.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the name in the readable tone and warns under 4.5:1", () => {
    mount("#eab308", { surface: "#ffffff" });
    const tone = toneForSurface("#eab308", "#ffffff");
    const name = host.querySelector<HTMLElement>("[data-colour-name]")!;
    expect(name.textContent).toBe("Ada");
    expect(name.getAttribute("data-colour-tone")).toBe(tone);
    expect(host.querySelector("[data-colour-warn]")).not.toBeNull();
    expect(host.querySelector("[data-colour-white-warn]")).not.toBeNull();
    mount("#000000", { surface: "#121212" });
    expect(host.querySelector("[data-colour-name]")!.getAttribute("data-colour-tone")).toBe(toneForSurface("#000000", "#121212"));
    expect(host.querySelector("[data-colour-warn]")).not.toBeNull();
    expect(host.querySelector("[data-colour-white-warn]")).toBeNull();
    expect(host.querySelector("[data-colour-white]")).not.toBeNull();
  });

  it("draws the mascot, the name over a bubble, and a chip darkened to 4.5:1", () => {
    mount("#eab308", { surface: "#ffffff" });
    expect(host.querySelector("[data-colour-heading]")!.textContent).toBe("Ada's color");
    expect(host.querySelector("[data-colour-current]")).not.toBeNull();
    expect(host.querySelector("[data-colour-mascot]")).not.toBeNull();
    expect(host.querySelector("[data-colour-bubble]")).not.toBeNull();
    const name = host.querySelector<HTMLElement>("[data-colour-name]")!;
    expect(name.style.color.toLowerCase()).toBe(toneForSurface("#eab308", "#ffffff"));
    const chip = host.querySelector<HTMLElement>("[data-colour-chip]")!;
    const chipHex = chip.getAttribute("data-colour-chip-value")!;
    expect(chipHex).not.toBe("#eab308");
    expect(contrastRatio("#ffffff", chipHex)).toBeGreaterThanOrEqual(4.5);
    expect(chip.textContent).toBe("Ada");
    expect(host.querySelector("[data-colour-white-warn]")!.textContent).toContain(chipHex);
  });

  it("draws the bot's own character in the chosen colour, not a fixed owl", async () => {
    // A colourable character other than the owl was previewed as an owl, so the swatch showed the wrong mascot.
    // The shape's still is loaded first: until then the body is an empty box and the colour is not in the markup.
    await loadBakedStill("cup");
    mount("#eab308", { appearance: { color: "green", mascotLook: { character: "shape", shape: "cup" } } });
    const mascot = host.querySelector("[data-colour-mascot]")!;
    expect(mascot.querySelector('[data-shape="cup"]')).not.toBeNull();
    expect(mascot.querySelector("[data-owl]")).toBeNull();
    expect(mascot.innerHTML.toLowerCase()).toMatch(/#eab308|%23eab308/);
  });

  it("applies a typed hex only when 3 or 6 digits are complete", () => {
    vi.useFakeTimers();
    try {
      mount("#000000");
      const input = host.querySelector<HTMLInputElement>('[data-custom-hex="from"]') ?? host.querySelector("input")!;
      const type = (text: string) => {
        act(() => {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
          set.call(input, text);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      type("#e7");
      act(() => { vi.advanceTimersByTime(HEX_APPLY_PAUSE_MS); });
      expect(picker().getAttribute("data-colour-value")).toBe("#000000");
      type("#e78");
      expect(picker().getAttribute("data-colour-value")).toBe("#000000");
      act(() => { vi.advanceTimersByTime(HEX_APPLY_PAUSE_MS); });
      expect(picker().getAttribute("data-colour-value")).toBe("#ee7788");
      type("#e78531");
      expect(picker().getAttribute("data-colour-value")).toBe("#ee7788");
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(picker().getAttribute("data-colour-value")).toBe("#e78531");
    } finally {
      vi.useRealTimers();
    }
  });

  it("names a mascot swatch in the catalog, in English and in French", async () => {
    mount("#000000");
    const coral = host.querySelector<HTMLButtonElement>('[data-colour-preset="vivid-coral"]')!;
    expect(coral.getAttribute("aria-label")).toBe("Coral");
    expect(coral.getAttribute("title")).toBe("Coral");
    await loadLocale("fr");
    mount("#000000");
    const french = host.querySelector<HTMLButtonElement>('[data-colour-preset="vivid-coral"]')!;
    expect(french.getAttribute("aria-label")).toBe("Corail");
    expect(french.getAttribute("title")).toBe("Corail");
    expect(host.querySelector("[data-colour-heading]")!.textContent).toBe("Couleur d'Ada");
  });
});
