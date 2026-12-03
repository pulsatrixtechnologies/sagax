// @vitest-environment happy-dom
// My profile's frame (#6131): back, the pill and close each do their one thing; Escape and Cmd+[ follow the pages'
// rule (the view's own back step, then back one view, Escape on the profile itself closes), an open "⋯" closes
// first; a row's "⋯" opens over the page (AnchoredMenu) and its items close it.
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CalendarClock } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type AppState } from "@/state/store";
import { PageHeader, PageMenu, PageMenuItem, RowMenu } from "../content-page";
import { ProfileFrame } from "./ProfileFrame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = { ...initialState, config: { ...initialState.config, profile: { name: "Sam Rivera" } } } as unknown as AppState;
const value = { state, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { setLocale("en"); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function Toolbar({ onItem }: { onItem: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  return createElement(PageMenu, { name: "demo", menuRef: menu, label: "More", children: createElement(PageMenuItem, { icon: CalendarClock, onClick: onItem, children: "Webhooks" }) });
}

const mount = async ({ banner = false, innerBack }: { banner?: boolean; innerBack?: () => boolean } = {}) => {
  const calls = { back: vi.fn(), profile: vi.fn(), close: vi.fn(), item: vi.fn() };
  await act(async () => {
    const page = [
      createElement(PageHeader, { key: "header", name: "demo", icon: CalendarClock, title: "Routines", primary: createElement(Toolbar, { onItem: calls.item }) }),
      createElement(RowMenu, { key: "row", kind: "demo-row", menu: { name: "Morning brief", items: (close) => createElement(PageMenuItem, { icon: CalendarClock, onClick: () => { calls.item(); close(); }, children: "Run now" }) } }),
    ];
    const frame = createElement(ProfileFrame, {
      view: "routines", label: "Routines", backToProfile: true, onBack: calls.back, onProfile: calls.profile, onClose: calls.close, innerBack,
      banner: banner ? createElement("div", { "data-demo-banner": "" }) : undefined, children: page,
    });
    root.render(createElement(BotEditorStore, { value, children: frame }));
  });
  return calls;
};
const press = async (init: KeyboardEventInit) => {
  await act(async () => { host.querySelector<HTMLElement>("[data-profile-frame]")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
};

describe("ProfileFrame", () => {
  it("back goes up one view, the pill opens the profile, the round close goes back to the chat", async () => {
    const calls = await mount();
    await act(async () => { host.querySelector<HTMLElement>("[data-profile-frame-back]")!.click(); });
    await act(async () => { host.querySelector<HTMLElement>("[data-profile-frame-pill]")!.click(); });
    await act(async () => { host.querySelector<HTMLElement>("[data-profile-frame-close]")!.click(); });
    expect([calls.back.mock.calls.length, calls.profile.mock.calls.length, calls.close.mock.calls.length]).toEqual([1, 1, 1]);
    expect(host.querySelector("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("routines");
    // the blocks inside wear the profile's look
    expect(host.querySelector("[data-page-header]")?.getAttribute("data-page-look")).toBe("profile");
  });

  it("Escape and Cmd+[ go back one view; on the profile itself Escape closes and Cmd+[ does nothing", async () => {
    let calls = await mount();
    await press({ key: "Escape" });
    await press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(calls.back).toHaveBeenCalledTimes(2);
    expect(calls.close).not.toHaveBeenCalled();
    calls = await mount({ banner: true });
    await press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(calls.close).not.toHaveBeenCalled();
    await press({ key: "Escape" });
    expect(calls.close).toHaveBeenCalledTimes(1);
    expect(calls.back).not.toHaveBeenCalled();
  });

  it("an open \"⋯\" takes the first Escape: it closes, the view stays", async () => {
    const calls = await mount();
    const menu = host.querySelector<HTMLDetailsElement>("[data-demo-menu]")!;
    menu.setAttribute("open", "");
    await press({ key: "Escape" });
    expect(menu.hasAttribute("open")).toBe(false);
    expect(calls.back).not.toHaveBeenCalled();
    await press({ key: "Escape" });
    expect(calls.back).toHaveBeenCalledTimes(1);
  });

  it("the view's own back step takes Escape and Cmd+[ first; the view is left only when nothing was open", async () => {
    let open = 2;
    const step = vi.fn(() => { if (open === 0) return false; open -= 1; return true; });
    let calls = await mount({ innerBack: step });
    await press({ key: "Escape" });
    await press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(step).toHaveBeenCalledTimes(2);
    expect(calls.back).not.toHaveBeenCalled();
    await press({ key: "Escape" });
    expect(calls.back).toHaveBeenCalledTimes(1);
    // any other key never asks it
    await press({ key: "a" });
    expect(step).toHaveBeenCalledTimes(3);
    // on the profile itself: the step first, then Escape closes
    open = 1;
    calls = await mount({ banner: true, innerBack: step });
    await press({ key: "Escape" });
    expect(calls.close).not.toHaveBeenCalled();
    await press({ key: "Escape" });
    expect(calls.close).toHaveBeenCalledTimes(1);
  });

  it("an open \"⋯\" comes before the view's own back step: one Escape closes one thing", async () => {
    const step = vi.fn(() => true);
    const calls = await mount({ innerBack: step });
    const menu = host.querySelector<HTMLDetailsElement>("[data-demo-menu]")!;
    menu.setAttribute("open", "");
    await press({ key: "Escape" });
    expect(menu.hasAttribute("open")).toBe(false);
    expect(step).not.toHaveBeenCalled();
    await press({ key: "Escape" });
    expect(step).toHaveBeenCalledTimes(1);
    expect(calls.back).not.toHaveBeenCalled();
  });

  it("a row's \"⋯\" opens its menu over the page, outside the row, and an item closes it", async () => {
    const calls = await mount();
    const more = host.querySelector<HTMLElement>("[data-demo-row-more]")!;
    await act(async () => { more.click(); });
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const menu = document.querySelector<HTMLElement>("[data-anchored-menu]");
    expect(menu).not.toBeNull();
    expect(host.contains(menu)).toBe(false);
    // the frame leaves Escape to the open menu's own dismiss: the menu closes, the view stays
    await press({ key: "Escape" });
    expect(calls.back).not.toHaveBeenCalled();
    expect(document.querySelector("[data-anchored-menu]")).toBeNull();
    await act(async () => { more.click(); });
    await act(async () => { document.querySelector<HTMLElement>('[data-anchored-menu] [role="menuitem"]')!.click(); });
    expect(calls.item).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-anchored-menu]")).toBeNull();
  });
});
