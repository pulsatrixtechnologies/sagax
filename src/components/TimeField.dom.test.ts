// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale, setLocale } from "@/lib/i18n";
import { TimeField } from "./TimeField";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.querySelector("[role=listbox]")?.remove();
});

async function render(node: ReactNode) {
  await act(async () => { root.render(node); });
}

function field(): HTMLInputElement {
  const node = host.querySelector<HTMLInputElement>("[data-time-field] input");
  if (!node) throw new Error("time field missing");
  return node;
}

function typeInto(node: HTMLInputElement, value: string) {
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(node: HTMLInputElement, key: string) {
  act(() => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("TimeField", () => {
  it("shows the app language and keeps HH:mm on the value", async () => {
    await render(createElement(TimeField, { value: "09:30", ariaLabel: "Start", onChange: vi.fn() }));
    const input = field();
    expect(input.value).toBe("9:30 AM");
    expect(input.getAttribute("data-value")).toBe("09:30");
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("type")).toBe("text");
    expect(document.body.querySelector("[role=listbox]")).toBeNull();
    // The live region is mounted empty, so a later hint is announced. It takes no space until then.
    const hint = host.querySelector<HTMLElement>("[aria-live]");
    expect(hint?.textContent).toBe("");
    expect(hint?.className).toContain("sr-only");
  });

  it("opens a quarter-hour list and keeps a time off the quarter", async () => {
    const onChange = vi.fn();
    await render(createElement(TimeField, { value: "09:30", ariaLabel: "Start", onChange }));
    const input = field();
    act(() => { input.focus(); });
    const list = document.body.querySelector("[role=listbox]");
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll("[role=option]").length).toBe(96);
    typeInto(input, "9h37");
    expect(document.body.querySelector("[data-mark=typed]")?.getAttribute("data-minutes")).toBe(String(9 * 60 + 37));
    expect(document.body.querySelector("[data-mark=nearest]")).not.toBeNull();
    expect(host.textContent).toContain("9:37 AM");
    press(input, "Enter");
    expect(onChange).toHaveBeenCalledWith("09:37");
    expect(document.body.querySelector("[role=listbox]")).toBeNull();
  });

  it("resolves 930, reverts an unrecognized time, and commits empty", async () => {
    const onChange = vi.fn();
    await render(createElement(TimeField, { value: "21:00", ariaLabel: "Start", onChange }));
    const input = field();
    act(() => { input.focus(); });
    typeInto(input, "930");
    expect(host.textContent).toContain("9:30 AM");
    // The hint sits under the field in the flow, so it does not cover the next control.
    const hint = host.querySelector<HTMLElement>("[aria-live]");
    expect(hint?.textContent).toContain("9:30 AM");
    expect(hint?.className).not.toContain("absolute");
    expect(hint?.className).not.toContain("sr-only");
    press(input, "Enter");
    expect(onChange).toHaveBeenCalledWith("09:30");

    onChange.mockClear();
    typeInto(input, "nope");
    expect(host.textContent).toContain("Unrecognized time");
    act(() => { input.blur(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(field().value).toBe("9:00 PM");

    act(() => { field().focus(); });
    typeInto(field(), "");
    act(() => { field().blur(); });
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("keeps an untouched off-quarter time and commits an empty field on Enter", async () => {
    const onChange = vi.fn();
    await render(createElement(TimeField, { value: "09:37", ariaLabel: "Start", onChange }));
    const input = field();
    act(() => { input.focus(); });
    press(input, "Enter");
    expect(input.value).toBe("9:37 AM");
    expect(onChange).not.toHaveBeenCalled();

    typeInto(input, "");
    press(input, "Enter");
    expect(input.value).toBe("");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  });

  it("uses Enter to accept an explicitly navigated suggestion", async () => {
    const onChange = vi.fn();
    await render(createElement(TimeField, { value: "09:37", ariaLabel: "Start", onChange }));
    const input = field();
    act(() => { input.focus(); });
    press(input, "ArrowDown");
    press(input, "Enter");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("09:45");
  });

  it("commits a minute edited in the Traditional Chinese display", async () => {
    await loadLocale("zh-tw");
    const onChange = vi.fn();
    await render(createElement(TimeField, { value: "21:37", ariaLabel: "Start", onChange }));
    const input = field();
    expect(input.value).toContain("下午");
    act(() => { input.focus(); });
    typeInto(input, input.value.replace("37", "38"));
    act(() => { input.blur(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("21:38");
  });

  it("moves with the arrows and Escape closes only the list", async () => {
    const onChange = vi.fn();
    await render(createElement(TimeField, { value: "09:30", ariaLabel: "Start", onChange }));
    const input = field();
    act(() => { input.focus(); });
    const before = input.getAttribute("aria-activedescendant");
    press(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).not.toBe(before);
    const escaped = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { input.dispatchEvent(escaped); });
    expect(escaped.defaultPrevented).toBe(true);
    expect(document.body.querySelector("[role=listbox]")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("9:30 AM");
  });

  it("formats in French when that is the app language", async () => {
    await loadLocale("fr");
    await render(createElement(TimeField, { value: "09:30", ariaLabel: "Début", onChange: vi.fn() }));
    expect(field().value).toBe("9\u00a0h\u00a030");
    act(() => { field().focus(); });
    typeInto(field(), "midi");
    expect(host.textContent).toContain("12\u00a0h");
    expect(host.textContent).not.toContain("Heure non reconnue");
    typeInto(field(), "bientot");
    expect(host.textContent).toContain("Heure non reconnue");
  });
});
