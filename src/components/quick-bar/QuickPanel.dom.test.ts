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

it("keeps Tab going round every bot when the pick entry is one of its stops", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }],
    selected: "b", locale: "en", app: "Sagax",
    permission: { state: "entry", canPick: true, needs: false, relaunch: false, drag: false, failed: false },
  };
  const tab = (target: Element) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  try {
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    const field = host.querySelector("input")!;
    tab(field);
    const picker = document.activeElement!;
    expect(picker.textContent).toContain("Pick from another app");
    expect(input).not.toHaveBeenCalled();
    tab(picker);
    expect(input.mock.calls).toEqual([[{ kind: "choose", botId: "a" }]]);
    expect(document.activeElement).toBe(field);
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
  // The entry now follows canPick, so the fixture names it; every earlier step of the scenario is kept.
  const base = { canPick: true, needs: true, relaunch: true, drag: true, failed: false };
  try {
    draw();
    expect(host.textContent).not.toContain("Pick from another app");
    const field = host.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Settings still opens the guide in builds that cannot pick, even after both grants.
    for (const needs of [true, false]) {
      draw({ ...base, state: "entry", canPick: false, needs });
      expect(host.textContent).not.toContain("Pick from another app");
    }
    draw({ ...base, state: "entry" });
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(document.activeElement?.textContent).toContain("Pick from another app");
    click("Pick from another app", "pick");
    draw({ ...base, state: "before" });
    // The guide now explains when a bot can control the Mac, even if picking is available.
    expect(host.textContent).toContain("see your screen and control this Mac when you ask");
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

it("shows what was picked as removable chips inside the bar, says why a pick gave nothing, and covers the screen while picking", async () => {
  const { PickOverlay } = await import("./PickOverlay");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }], selected: "a", locale: "en", app: "Sagax",
    permission: { state: "entry", canPick: true, needs: false, relaunch: false, drag: false, failed: false },
  };
  const draw = (component: typeof QuickBar = QuickBar) => flushSync(() => root.render(createElement(component, { input, view })));
  try {
    draw();
    const form = host.querySelector<HTMLElement>("[data-quick-field]")!;
    expect(form.className).toContain("rounded-full");
    expect(host.querySelector("[data-pick-chip]")).toBeNull();
    expect(host.querySelector("[data-pick-note]")).toBeNull();
    flushSync(() => [...host.querySelectorAll("button")].find(button => button.textContent === "Pick from another app")!.click());
    expect(input).toHaveBeenLastCalledWith({ kind: "permission", action: "pick" });
    view.picks = [{ id: "p1", app: "Sheets", label: "Open tickets", quoted: false }, { id: "p2", app: "Notes", label: "first line", quoted: true }];
    view.pickNote = "unavailable";
    draw();
    const chips = [...form.querySelectorAll("[data-pick-chip]")];
    expect(chips.map(chip => chip.textContent)).toEqual(["Sheets· Open tickets", "Notes· first line"]);
    expect(chips[1]!.querySelector("q")!.textContent).toBe("first line");
    expect(chips[0]!.querySelector("q")).toBeNull();
    expect(form.className).toContain("rounded-[26px]");
    // The field keeps the keyboard and the message still sends as before.
    expect(document.activeElement).toBe(form.querySelector("input"));
    expect(host.querySelector("[data-pick-note]")!.textContent).toContain("couldn’t read this selection");
    flushSync(() => chips[1]!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!.click());
    expect(input).toHaveBeenLastCalledWith({ kind: "unpick", id: "p2" });

    view.picking = {};
    draw(PickOverlay as typeof QuickBar);
    const overlay = host.querySelector<HTMLElement>("[data-pick-overlay]")!;
    expect(host.querySelector("form")).toBeNull();
    expect(overlay.querySelector("[data-pick-outline]")).toBeNull();
    expect(overlay.textContent).toContain("Hover over anything, click to pick it");
    expect(overlay.textContent).toContain("For Wren");
    expect(overlay.textContent).toContain("back to the bar");
    view.picking = { frame: { x: 40, y: 60, width: 300, height: 40 } };
    draw(PickOverlay as typeof QuickBar);
    const outline = overlay.querySelector<HTMLElement>("[data-pick-outline]")!;
    expect([outline.style.left, outline.style.top, outline.style.width, outline.style.height]).toEqual(["40px", "60px", "300px", "40px"]);
    // A press says "take it" and never where; another button does nothing; Escape goes back to the bar.
    input.mockClear();
    flushSync(() => overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2, clientX: 5, clientY: 5 })));
    expect(input).not.toHaveBeenCalled();
    flushSync(() => overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 5, clientY: 5 })));
    expect(input.mock.calls).toEqual([[{ kind: "pickAt" }]]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(input).toHaveBeenLastCalledWith({ kind: "close" });
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});
