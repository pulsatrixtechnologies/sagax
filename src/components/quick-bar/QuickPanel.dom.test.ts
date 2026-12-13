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
