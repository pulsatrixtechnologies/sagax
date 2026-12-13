// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuickBar } from "./QuickPanel";
import type { QuickView } from "./protocol";

it("takes focus, cycles bots, sends once, shows the answer and returns to the bot", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }],
    selected: "a", locale: "en", app: "Sagax",
  };
  const draw = () => flushSync(() => root.render(createElement(QuickBar, { input, view })));
  const hints = () => {
    expect([...host.querySelectorAll("kbd")].map(key => key.textContent)).toEqual(["Tab", "Esc"]);
    expect(host.textContent).toContain("Switch bot");
    expect(host.textContent).toContain("Close");
  };
  try {
    draw();
    hints();
    const field = host.querySelector("input")!;
    expect(document.activeElement).toBe(field);
    const key = (key: string) => field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    key("Tab");
    expect(input).toHaveBeenCalledWith({ kind: "choose", botId: "b" });
    view.selected = "b";
    draw();
    expect(field.placeholder).toContain("Finch");
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Hello");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    hints();
    flushSync(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(input.mock.calls.filter(([a]) => a.kind === "send")).toEqual([[{ kind: "send", botId: "b", text: "Hello" }]]);
    view.answer = { busy: false, error: false, waiting: false, lines: [
      { id: "1", text: "Hello", user: true }, { id: "2", text: "Welcome", user: false },
    ] };
    draw();
    hints();
    expect(host.querySelector('[role="log"]')?.textContent).toContain("Welcome");
    host.querySelector<HTMLButtonElement>("header button")!.click();
    expect(input).toHaveBeenCalledWith({ kind: "open", botId: "b" });
    key("Escape");
    expect(input).toHaveBeenCalledWith({ kind: "close" });
  } finally {
    root.unmount();
    host.remove();
  }
});

it("keeps the draft through permission pages, refusal and retry, with no entry without a bridge capability", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }],
    selected: "a", locale: "en", app: "Sagax",
  };
  const draw = (permission?: QuickView["permission"]) => {
    view.permission = permission;
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
  };
  const click = (label: string, action: string) => {
    const button = [...host.querySelectorAll("button")].find(b => b.textContent?.includes(label));
    button!.click();
    expect(input).toHaveBeenLastCalledWith({ kind: "permission", action });
  };
  const base = { needs: true, relaunch: true, drag: true, failed: false };
  try {
    draw();
    expect(host.textContent).not.toContain("Pick from another app");
    const field = host.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    draw({ ...base, state: "entry" });
    click("Pick from another app", "pick");
    draw({ ...base, state: "before" });
    expect(host.textContent).toContain("reads nothing");
    click("Later", "dismiss");
    click("Allow", "allow");
    draw({ ...base, state: "accessibility", list: "deviceControl" });
    expect(field.closest("[hidden]")).toBeTruthy();
    expect(host.textContent).toContain("Device Control and Data Access");
    host.querySelector("[draggable=true]")!.dispatchEvent(new Event("dragstart", { bubbles: true }));
    expect(input).toHaveBeenLastCalledWith({ kind: "permission", action: "drag" });
    draw({ ...base, state: "screen", list: "screen", failed: true, drag: false });
    expect(host.querySelector("[draggable=true]")).toBeNull();
    expect(host.textContent).toContain("use +");
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    click("Open System Settings", "retry");
    click("Relaunch Sagax", "relaunch");
    draw({ ...base, state: "closed" });
    expect(field.closest("[hidden]")).toBeNull();
    expect(field.value).toBe("Draft");
    click("Resume", "allow");
    draw({ ...base, state: "granted", needs: false });
    expect(host.textContent).not.toContain("needs permission");
    click("Relaunch Sagax", "relaunch");
  } finally {
    root.unmount();
    host.remove();
  }
});
