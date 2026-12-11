// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toneForSurface } from "@/lib/color-contrast";
import { loadLocale } from "@/lib/i18n";
import { ColourPicker } from "./ColourPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

function mount(value: string, extra: { surface?: string; fieldKey?: string } = {}) {
  function Harness() {
    const [hex, setHex] = useState(value);
    return createElement(ColourPicker, {
      value: hex,
      onChange: setHex,
      label: "Colour",
      previewName: "Ada",
      surface: extra.surface,
      fieldKey: extra.fieldKey,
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
});
