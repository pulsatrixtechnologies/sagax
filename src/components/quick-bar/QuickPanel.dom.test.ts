// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuickBar } from "./QuickPanel";
import type { QuickView } from "./protocol";

it("is the compact bar the point layer draws, its avatar choosing the bot and the answer under it", () => {
  // D-20261217-018: one Quick bar everywhere. The shortcut's window draws the compact bar (the point layer's
  // pill, in the same frame), and what the large bar carried hangs under it.
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "Research", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }],
    selected: "a", locale: "en", app: "Sagax",
  };
  const draw = () => flushSync(() => root.render(createElement(QuickBar, { input, view })));
  try {
    draw();
    const place = host.querySelector<HTMLElement>("[data-quick-place]")!;
    const bar = place.querySelector<HTMLElement>("[data-point-bar]")!;
    expect(bar.className).toContain("point-bar");
    expect(host.querySelector("[data-quick-field]")).toBeNull();
    const field = bar.querySelector<HTMLInputElement>("input.point-field")!;
    expect(document.activeElement).toBe(field);
    expect(field.placeholder).toBe("Write a message to Wren · Research");
    // The avatar is the bot switch: it lists the bots under the bar.
    flushSync(() => bar.querySelector<HTMLButtonElement>('button[aria-label="Switch bot"]')!.click());
    const choices = [...host.querySelectorAll<HTMLButtonElement>("[aria-pressed]")];
    expect(choices.map(choice => choice.textContent)).toEqual(["WrenResearch", "Finch"]);
    expect(choices[0]!.closest("[data-point-bar]")).toBeNull();
    // what hangs under the bar grows from it, as the bar itself does
    expect(choices[0]!.parentElement!.classList).toContain("animate-pop-in");
    flushSync(() => choices[1]!.click());
    expect(input).toHaveBeenLastCalledWith({ kind: "choose", botId: "b" });
    view.answer = { busy: false, error: false, waiting: false, lines: [{ id: "1", text: "Welcome", user: false }] };
    draw();
    const log = host.querySelector('[role="log"]')!;
    expect(log.textContent).toContain("Welcome");
    expect(log.closest("[data-point-bar]")).toBeNull();
    const card = log.closest("section")!;
    expect(card.classList).toContain("animate-pop-in");
    // a longer answer keeps the card: it does not arrive again
    view.answer = { ...view.answer, lines: [{ id: "1", text: "Welcome back", user: false }] };
    draw();
    expect(host.querySelector('[role="log"]')!.closest("section")).toBe(card);
  } finally {
    root.unmount();
    host.remove();
  }
});

it("a click in the field closes the bot list, as the large bar's field did", () => {
  // D-20261217-018: nothing the large bar did is lost. A click in its field closed the avatar's list; the compact
  // bar's field does the same.
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }],
    selected: "a", locale: "en", app: "Sagax",
  };
  try {
    flushSync(() => root.render(createElement(QuickBar, { input: vi.fn(), view })));
    const finch = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Finch");
    flushSync(() => host.querySelector<HTMLButtonElement>('button[aria-label="Switch bot"]')!.click());
    expect(finch()).toBeTruthy();
    flushSync(() => host.querySelector<HTMLInputElement>("input.point-field")!.click());
    expect(finch()).toBeUndefined();
  } finally {
    root.unmount();
    host.remove();
  }
});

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
  // 2026-12-16 (M-20261216-001): the key hints are gone with the pill under the bar, so the check turns
  // into the one that matters: no key hint is drawn anywhere in the bar.
  const hints = () => expect(host.querySelector("kbd")).toBeNull();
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
      { id: "1", text: "[Hello](https://example.com/guide)", user: true }, { id: "2", text: "Welcome", user: false },
    ] };
    draw();
    hints();
    expect(host.querySelector('[role="log"]')?.textContent).toContain("Welcome");
    // the person's own line reads a web link as its words (#11262)
    expect(host.querySelector('[role="log"] > div')?.textContent).toBe("Hello");
    host.querySelector<HTMLButtonElement>("header button")!.click();
    expect(input).toHaveBeenCalledWith({ kind: "open", botId: "b" });
    key("Escape");
    expect(input).toHaveBeenCalledWith({ kind: "close" });
  } finally {
    root.unmount();
    host.remove();
  }
});

it("opens picking at once when the permission allows it, once per opening, and never without it", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }],
    selected: "b", locale: "en", app: "Sagax",
    permission: { state: "entry", canPick: true, needs: false, relaunch: false, drag: false, failed: false },
  };
  try {
    // The bar is a new page at every opening, so the first draw of an opening sends the pick once.
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    expect(input.mock.calls).toEqual([[{ kind: "permission", action: "pick" }]]);
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    expect(input.mock.calls).toHaveLength(1);
    expect(host.querySelector("kbd")).toBeNull();
    expect(host.textContent).not.toContain("Pick from another app");
    // Without the permission nothing is sent: the permission card is the only path.
    input.mockClear();
    view.permission = { ...view.permission!, canPick: false };
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    expect(input).not.toHaveBeenCalled();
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
    // 2026-12-16 (M-20261216-001): the entry button is gone; the first draw that allows picking sends
    // the pick itself, so the scenario's press is the opening.
    draw({ ...base, state: "entry" });
    expect(input).toHaveBeenLastCalledWith({ kind: "permission", action: "pick" });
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

it("grabs the bar by its body only, keeps the keyboard in the field and reports the pointer until release", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }], selected: "a", locale: "en", app: "Sagax",
    answer: { busy: false, error: false, waiting: false, lines: [{ id: "1", text: "Welcome", user: false }] },
  };
  const pointer = (target: Element, type: string, x: number, y: number, held = true, button = 0) => flushSync(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button, buttons: held ? 1 << (button && 1) : 0, pointerId: 1, screenX: x, screenY: y }));
  });
  const press = (target: Element) => {
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const moves = () => input.mock.calls.map(([action]) => action).filter(action => action.kind === "grab" || action.kind === "move");
  try {
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    const bar = host.firstElementChild as HTMLElement;
    const form = host.querySelector("form")!;
    const field = host.querySelector("input")!;
    expect(bar.style.cursor).toBe("grab");
    expect(host.querySelector('[role="log"]')!.className).toContain("cursor-auto");
    // The field, the mascot's button and the answer's text take the press for themselves.
    for (const own of [field, form.querySelector("button")!, host.querySelector('[role="log"]')!.firstElementChild!]) {
      expect(press(own)).toBe(false);
      pointer(own, "pointerdown", 10, 10);
      pointer(own, "pointermove", 50, 50);
      pointer(own, "pointerup", 50, 50, false);
    }
    pointer(form, "pointerdown", 10, 10, true, 2);
    pointer(form, "pointermove", 50, 50, true, 2);
    pointer(form, "pointerup", 50, 50, false, 2);
    expect(moves()).toEqual([]);
    // On the body the press moves no focus, and the shell hears that the pointer took the bar and moves.
    expect(document.activeElement).toBe(field);
    expect(press(form)).toBe(true);
    expect(press(host.querySelector("header strong")!)).toBe(true);
    // The bar keeps the pointer for itself, so it still hears it when the pointer runs ahead of the window.
    const capture = bar.setPointerCapture = vi.fn();
    pointer(form, "pointerdown", 400, 300);
    expect(capture).toHaveBeenCalledWith(1);
    expect(bar.style.cursor).toBe("grabbing");
    pointer(form, "pointermove", 460, 280);
    pointer(form, "pointerup", 460, 280, false);
    expect(bar.style.cursor).toBe("grab");
    pointer(form, "pointermove", 500, 500, false);
    // The page names no place: the shell reads the pointer itself.
    expect(moves()).toEqual([{ kind: "grab" }, { kind: "move" }]);
    expect(document.activeElement).toBe(field);
    pointer(form, "pointerdown", 30, 30);
    pointer(form, "pointercancel", 30, 30, false);
    expect(bar.style.cursor).toBe("grab");
    // A release the page never saw ends the hold at the next move, so the bar never follows a free pointer.
    pointer(form, "pointerdown", 20, 20);
    pointer(form, "pointermove", 90, 90, false);
    await vi.waitFor(() => expect(bar.style.cursor).toBe("grab"));
    expect(moves().map(action => action.kind)).toEqual(["grab", "move", "grab", "grab"]);
    // A list that scrolls keeps the press, which may be on its scrollbar.
    flushSync(() => form.querySelector("button")!.click());
    const list = host.querySelector<HTMLElement>("[aria-pressed]")!.parentElement!;
    expect(list.className).toContain("cursor-auto");
    expect(press(list)).toBe(true);
    list.style.overflowY = "auto";
    expect(press(list)).toBe(false);
    pointer(list, "pointerdown", 30, 30);
    expect(moves()).toHaveLength(4);
  } finally {
    root.unmount();
    host.remove();
  }
});

it("opens the conversation field without capturing and submits by Return or arrow", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }],
    selected: "a", locale: "en", app: "Sagax",
    target: { kind: "privateBot", account: "demo", viewer: "demo", botId: "a", threadId: "thread", revision: 1 },
    entry: { recent: [{ botId: "a", threadId: "thread", title: "Notes" }] },
    permission: { state: "entry", canPick: true, failed: false, needs: false, drag: false, relaunch: false },
  };
  try {
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    expect(input).not.toHaveBeenCalledWith({ kind: "permission", action: "pick" });
    flushSync(() => host.querySelector<HTMLButtonElement>("[aria-expanded]")!.click());
    flushSync(() => [...host.querySelectorAll("button")].find(b => b.textContent === "Notes")!.click());
    expect(input).toHaveBeenCalledWith({ kind: "choose", botId: "a", threadId: "thread" });
    const field = host.querySelector("input")!;
    expect(document.activeElement).toBe(field);
    flushSync(() => [...host.querySelectorAll("button")].find(b => b.textContent?.startsWith("Select text"))!.click());
    expect(input).toHaveBeenLastCalledWith({ kind: "permission", action: "pick" });
    for (const text of ["Return", "Arrow"]) {
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      flushSync(() => {
        if (text === "Return") field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        else host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();
      });
      expect(input).toHaveBeenLastCalledWith({ kind: "send", botId: "a", text });
      expect(field.value).toBe("");
    }
  } finally {
    root.unmount();
    host.remove();
  }
});

it("navigates recent conversations without losing the bot, draft or Escape target", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }, { id: "b", name: "Finch", title: "", color: "blue" }],
    selected: "a", locale: "en", app: "Sagax",
    entry: { recent: [
      { botId: "b", threadId: "old", title: "  " },
      { botId: "a", threadId: "long", title: "**Report** " + "notes ".repeat(100) },
    ] },
  };
  const key = (key: string) => flushSync(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  try {
    flushSync(() => root.render(createElement(QuickBar, { input, view })));
    const field = host.querySelector("input")!;
    expect(document.activeElement).toBe(field);
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const trigger = host.querySelector<HTMLButtonElement>("[aria-expanded]")!;
    flushSync(() => trigger.click());
    expect(trigger.getAttribute("aria-controls")).toBe(host.querySelector('[role="menu"]')!.id);
    key("ArrowUp");
    expect(document.activeElement!.textContent).toMatch(/^Report notes .* · Wren$/);
    expect(document.activeElement!.lastElementChild!.className).toContain("shrink-0");
    key("Escape");
    expect(document.activeElement).toBe(trigger);
    expect(input).not.toHaveBeenCalledWith({ kind: "close" });
    flushSync(() => trigger.click());
    key("ArrowDown");
    key("ArrowDown");
    expect(document.activeElement!.textContent).toBe("Conversation (Untitled) · Finch");
    key("Enter");
    expect(input).toHaveBeenLastCalledWith({ kind: "choose", botId: "b", threadId: "old" });
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("draft");
    key("Escape");
    expect(input).toHaveBeenLastCalledWith({ kind: "close" });
  } finally {
    root.unmount();
    host.remove();
  }
});

it("keeps Dot actions ordered, sends typed words through a live call and never offers dictation on it", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const input = vi.fn();
  const view: QuickView = {
    dot: ["dotsDictate", "dotsRead", "dotsCall", "dotsWrite"],
    bots: [{ id: "a", name: "Wren", title: "", color: "green" }],
    selected: "a", locale: "en", app: "Sagax",
    voice: { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } },
  };
  const draw = () => flushSync(() => root.render(createElement(QuickBar, { input, view })));
  try {
    draw();
    const buttons = () => Array.from(host.querySelectorAll("button"), node => node.textContent);
    expect(buttons().slice(-2)).toEqual(["Dictate", "Read thread"]);
    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("button")!.style.backgroundColor).not.toBe("");
    host.querySelectorAll("button")[2]!.click();
    expect(input).toHaveBeenCalledWith({ kind: "read", botId: "a" });
    view.answer = { busy: false, error: false, waiting: false, lines: [
      { id: "1", text: "Read [this](https://example.com/guide)", user: true },
    ] };
    draw();
    expect(host.querySelector('[role="log"]')?.textContent).toBe("Read this");
    delete view.answer;
    view.voice = { ...view.voice!, call: { startedAt: Date.now() } as NonNullable<QuickView["voice"]>["call"] };
    draw();
    expect(buttons()).not.toContain("Dictate");
    const field = host.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Hello");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    flushSync(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(input).toHaveBeenCalledWith({ kind: "callText", botId: "a", text: "Hello" });
  } finally {
    root.unmount();
    host.remove();
  }
});
