// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuickBar } from "./QuickPanel";
import { holdPicks, pickChips } from "./picks";
import type { Session } from "./session-state";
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
    const target = { viewer: "viewer", botId: "a", threadId: "topic" };
    let session: Session = { ...target };
    const targets = [
      { app: "Sheets", title: "Open tickets", text: "", icon: "YQ==" },
      { app: "Notes", title: "Draft", text: "first line", icon: "Yg==" },
      { app: "Mail", title: "Inbox", text: "", icon: "Yw==" },
    ];
    for (const item of targets) {
      session = holdPicks(session, { kind: "picked", target, pass: 1, pick: { kind: "element", ...item } }, target.viewer);
    }
    view.picks = pickChips(session.picks);
    view.pickNote = "unavailable";
    draw();
    const chips = [...form.querySelectorAll("[data-pick-chip]")];
    expect(chips.map(chip => chip.textContent)).toEqual(["Sheets· Open tickets", "Notes· first line", "Mail· Inbox"]);
    expect(chips.map(chip => chip.querySelector("img")?.getAttribute("src")))
      .toEqual(targets.map(item => `data:image/png;base64,${item.icon}`));
    expect(chips[1]!.querySelector("q")!.textContent).toBe("first line");
    expect(chips[0]!.querySelector("q")).toBeNull();
    expect(form.style.width).toBe("440px");
    // The field keeps the keyboard and the message still sends as before.
    expect(document.activeElement).toBe(form.querySelector("input"));
    expect(host.querySelector("[data-pick-note]")!.textContent).toContain("couldn’t read this selection");
    flushSync(() => chips[1]!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!.click());
    expect(input).toHaveBeenLastCalledWith({ kind: "unpick", id: session.picks![1]!.id });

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

it("a chip names the window its message names, once, and not when the person hid it (#11705)", async () => {
  const { withPicks } = await import("./picks");
  const host = document.createElement("div");
  const root = createRoot(host);
  const target = { viewer: "viewer", botId: "a", threadId: "topic" };
  const view: QuickView = { bots: [{ id: "a", name: "Wren", title: "", color: "green" }], selected: "a", locale: "en", app: "Sagax" };
  let session: Session = { ...target };
  for (const [title, window] of [["Total", "Q4 budget\n review"], ["Inbox", "Inbox"], ["Draft", undefined]] as const) {
    session = holdPicks(session, { kind: "picked", target, pass: 1, pick: { kind: "element", app: "Sheets", title, text: "", ...(window ? { window } : {}) } }, target.viewer);
  }
  view.picks = pickChips(session.picks);
  const draw = () => flushSync(() => root.render(createElement(QuickBar, { input: vi.fn(), view: { ...view } })));
  const chips = () => [...host.querySelectorAll("[data-pick-chip]")].map(chip => chip.textContent);
  try {
    draw();
    expect(chips()).toEqual(["SSheets· Q4 budget review· Total", "SSheets· Inbox", "SSheets· Draft"]);
    expect(withPicks("hi", session.picks)).toContain("**Sheets** · Q4 budget review · Total");
    view.pointParts = ["menu", "mascot", "label"];
    draw();
    expect(chips()[0]).toBe("SSheets· Total");
    view.pointParts = ["window"];
    view.pickNote = "layer";
    draw();
    expect(chips()[0]).toBe("SSheets· Q4 budget review· Total");
    expect(host.querySelector("[data-pick-note]")!.textContent).toBe("Pointing at the screen couldn’t start. Try again.");
  } finally {
    flushSync(() => root.unmount());
  }
});

it("keeps the app icon beside highlighted text and reserves space for the target and remove button", async () => {
  const { PickChips } = await import("./PickChips");
  const host = document.createElement("div");
  const root = createRoot(host);
  const target = { viewer: "viewer", botId: "a", threadId: "topic" };
  const app = "Remote Desktop Connection Manager for Enterprise";
  const pick = { kind: "selection" as const, app, text: "Budget", icon: "YQ==" };
  const session = holdPicks(target, { kind: "picked", target, pass: 1, pick }, target.viewer);
  const picks = pickChips(session.picks)!;
  picks.push({ id: "other", app: "terminal", label: "Logs", quoted: false });
  try {
    flushSync(() => root.render(createElement(PickChips, { picks, color: "green", remove: vi.fn() })));
    const [selected, other] = host.querySelectorAll("[data-pick-chip]");
    expect.soft(selected!.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,YQ==");
    expect.soft(other!.querySelector('[aria-hidden="true"]')?.textContent).toBe("T");
    const name = selected!.querySelector("span[title]");
    expect.soft(name?.getAttribute("title")).toBe(app);
    expect.soft(name?.classList.contains("min-w-0")).toBe(true);
    expect.soft(name?.classList.contains("truncate")).toBe(true);
    expect(selected!.querySelector("q")?.textContent).toBe("Budget");
  } finally {
    flushSync(() => root.unmount());
  }
});
