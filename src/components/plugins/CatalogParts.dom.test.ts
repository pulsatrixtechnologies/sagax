// @vitest-environment happy-dom
// [M-20261211-003] Connections' own parts after the owner's reference: the arrows across the two columns
// of rows, the group of tool permissions that folds open, "N connected ›" and the inline add-account row.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { AddAccountRow, ConnectedStack, ConnectedTag, PermissionGroup, onGridArrows } from "./CatalogParts";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** Two columns of four rows, each placed where a two-column grid puts it. */
function grid() {
  const rows = ["a", "b", "c", "d"].map((id, index) => createElement("div", { key: id, "data-plugin-row": id },
    createElement("button", { type: "button", "data-open": id }, id),
    createElement("button", { type: "button" }, "Connect")));
  act(() => root.render(createElement("div", { onKeyDown: onGridArrows, "data-list": "" }, rows)));
  const place = (id: string, left: number, top: number) => {
    const row = host.querySelector<HTMLElement>(`[data-plugin-row="${id}"]`)!;
    row.getBoundingClientRect = () => ({ left, top, right: left + 300, bottom: top + 64, width: 300, height: 64, x: left, y: top, toJSON: () => ({}) });
  };
  place("a", 0, 0); place("b", 320, 0); place("c", 0, 64); place("d", 320, 64);
  return (id: string, key: string) => {
    const button = host.querySelector<HTMLElement>(`[data-open="${id}"]`)!;
    button.focus();
    act(() => { button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    return (document.activeElement as HTMLElement | null)?.getAttribute("data-open");
  };
}

describe("the arrows across the catalog's two columns", () => {
  it("Right and Left go to the row beside, Down and Up to the row below or above in the same column, Home and End to the ends", () => {
    const press = grid();
    expect(press("a", "ArrowRight")).toBe("b");
    expect(press("b", "ArrowLeft")).toBe("a");
    expect(press("a", "ArrowDown")).toBe("c");
    expect(press("b", "ArrowDown")).toBe("d");
    expect(press("d", "ArrowUp")).toBe("b");
    expect(press("c", "Home")).toBe("a");
    expect(press("a", "End")).toBe("d");
  });
  it("leaves a key typed in a field alone", () => {
    act(() => root.render(createElement("div", { onKeyDown: onGridArrows }, createElement("div", { "data-plugin-row": "a" }, createElement("input", { "data-field": "" })), createElement("div", { "data-plugin-row": "b" }, createElement("button", { type: "button" }, "b")))));
    const field = host.querySelector<HTMLInputElement>("[data-field]")!;
    field.focus();
    const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    act(() => { field.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
  });
});

describe("a group of tool permissions", () => {
  it("is folded with its count and its own choice; open, one row per tool with its choice", () => {
    act(() => root.render(createElement(PermissionGroup, {
      groupId: "tools", label: "Tools", count: 2, control: createElement("span", { "data-group-control": "" }, "Default"),
      rows: [{ key: "search", label: "Search", control: createElement("span", null, "Always allow") }, { key: "send", label: "Send", control: createElement("span", null, "Ask first") }],
    })));
    const toggle = host.querySelector<HTMLButtonElement>("[data-permission-toggle]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toBe("Tools2");
    expect(host.querySelector("[data-group-control]")).not.toBeNull();
    expect(host.querySelector("[data-permission-tool]")).toBeNull();
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect([...host.querySelectorAll("[data-permission-tool]")].map((row) => row.textContent)).toEqual(["SearchAlways allow", "SendAsk first"]);
    expect(host.querySelector(`#${CSS.escape(toggle.getAttribute("aria-controls")!)}`)).not.toBeNull();
  });
});

describe("N connected ›, the tags and the add-account row", () => {
  it("N connected › names the count and opens the manage page", () => {
    const onOpen = vi.fn();
    act(() => root.render(createElement(ConnectedStack, { count: 3, icons: [], onOpen })));
    const button = host.querySelector<HTMLButtonElement>("[data-plugins-connected]")!;
    expect(button.textContent).toBe("3 connected");
    expect(button.querySelector("svg.lucide-chevron-right")).not.toBeNull();
    act(() => button.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
  it("the quiet tag says Connected with a check", () => {
    act(() => root.render(createElement(ConnectedTag)));
    expect(host.querySelector("[data-connected-tag='quiet']")?.textContent).toBe("Connected");
  });
  it("adds an account by its label, Cancel and Escape leave it", () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const draw = (value: string) => act(() => root.render(createElement(AddAccountRow, { value, onChange: () => {}, onSubmit, onCancel, placeholder: "Label", fieldLabel: "Label of the account", submitLabel: "Sign in" })));
    draw("");
    expect(host.querySelector<HTMLButtonElement>("[data-add-account-submit]")!.disabled).toBe(true);
    draw("Work");
    act(() => host.querySelector<HTMLButtonElement>("[data-add-account-submit]")!.click());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    act(() => { host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => host.querySelector<HTMLButtonElement>("[data-add-account-cancel]")!.click());
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});
