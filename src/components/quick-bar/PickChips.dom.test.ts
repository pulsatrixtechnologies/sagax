// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuickBar } from "./QuickPanel";
import type { QuickView } from "./protocol";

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
    // 2026-12-17 (D-20261217-018): the chips sit inside the one compact bar, above its row, and the bar takes its
    // widest size while they are there.
    const form = host.querySelector<HTMLElement>("[data-point-bar]")!;
    expect(form.style.width).not.toBe("440px");
    expect(host.querySelector("[data-pick-chip]")).toBeNull();
    expect(host.querySelector("[data-pick-note]")).toBeNull();
    // 2026-12-16 (M-20261216-001): the entry button is gone; the opening sends the pick itself.
    expect(input).toHaveBeenLastCalledWith({ kind: "permission", action: "pick" });
    view.picks = [{ id: "p1", app: "Sheets", label: "Open tickets", quoted: false }, { id: "p2", app: "Notes", label: "first line", quoted: true }];
    view.pickNote = "unavailable";
    draw();
    const chips = [...form.querySelectorAll("[data-pick-chip]")];
    expect(chips.map(chip => chip.textContent)).toEqual(["Sheets· Open tickets", "Notes· first line"]);
    expect(chips[1]!.querySelector("q")!.textContent).toBe("first line");
    expect(chips[0]!.querySelector("q")).toBeNull();
    expect(form.style.width).toBe("440px");
    // The field keeps the keyboard and the message still sends as before.
    expect(document.activeElement).toBe(form.querySelector("input"));
    expect(host.querySelector("[data-pick-note]")!.textContent).toContain("couldn’t read this selection");
    flushSync(() => chips[1]!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!.click());
    expect(input).toHaveBeenLastCalledWith({ kind: "unpick", id: "p2" });

    view.picking = {};
    draw(PickOverlay as typeof QuickBar);
    const overlay = host.querySelector<HTMLElement>("[data-pick-overlay]")!;
    // 2026-12-16 (M-20261216-001): the layer's bar is a form itself now; the bar's own field is what leaves.
    // 2026-12-17 (D-20261217-018): it is the same compact bar; the chips are what leaves, the outlines show the picks.
    expect(host.querySelector("[data-pick-chip]")).toBeNull();
    expect(overlay.querySelector("[data-pick-outline]")).toBeNull();
    // 2026-12-16 (M-20261216-001): the corner bar is the person's field now, not a guide line.
    expect(overlay.querySelector("input")!.getAttribute("placeholder")).toContain("message to Wren");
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
