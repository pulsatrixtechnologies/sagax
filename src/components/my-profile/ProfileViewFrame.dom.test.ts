// @vitest-environment happy-dom
// The one wrapper a view of My profile draws its frame with (#6181): back follows the view table (and names the
// profile only when the profile is the parent), the pill opens the profile, the round close is the host's unless
// the view passes its own, and the view's own back step is the one the host holds.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { ProfileViewName } from "@/lib/profile-views";
import { initialState, reducer, type Action, type AppState } from "@/state/store";
import { createStoreSource, StoreSourceContext, type StoreSource } from "@/state/store-selector";
import type { ProfileViewContext } from "./profile-view-slots";
import { ProfileHostContext, ProfileViewFrame, useProfileInnerBack } from "./ProfileViewFrame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const config = { features: { skillAuthoring: true, profilePage: true }, profile: { name: "Sam Rivera" } } as unknown as AppState["config"];
let state: AppState;
let root: Root;
let container: HTMLDivElement;

function mount(view: ProfileViewName, { host, onClose, children }: { host?: ProfileViewContext; onClose?: () => void; children?: ReactNode } = {}) {
  state = reducer({ ...initialState, connected: true, hydrated: true, config }, { type: "showProfile", view });
  const source = createStoreSource<AppState, Action>(state, (action) => {
    state = reducer(state, action);
    source.publish(state);
    source.notify();
  });
  const frame = createElement(ProfileViewFrame, { view, label: "A view", onClose, children: children ?? createElement("p", null, "page") });
  act(() => {
    root.render(createElement(StoreSourceContext.Provider, { value: source as unknown as StoreSource<unknown, never> },
      host ? createElement(ProfileHostContext, { value: host }, frame) : frame));
  });
}
const hostContext = (): ProfileViewContext => ({ organization: true, close: vi.fn(), onRoutinesBack: vi.fn(), onOpenRoom: vi.fn(), innerBack: { current: null } });
const click = (selector: string) => act(() => { container.querySelector<HTMLElement>(selector)!.click(); });
const press = (init: KeyboardEventInit) => act(() => { container.querySelector("[data-profile-frame]")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });

beforeEach(() => { setLocale("en"); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe("ProfileViewFrame", () => {
  it("back goes to the view's parent, and names the profile only when that parent is the profile", () => {
    mount("routines");
    expect(container.querySelector("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("routines");
    expect(container.querySelector("[data-profile-frame-back]")?.getAttribute("aria-label")).toBe("My profile");
    click("[data-profile-frame-back]");
    expect(state.profileView.view).toBe("profile");
    mount("routines-webhooks");
    expect(container.querySelector("[data-profile-frame-back]")?.getAttribute("aria-label")).toBe("Back");
    click("[data-profile-frame-back]");
    expect(state.profileView.view).toBe("routines");
  });

  it("the pill opens the profile", () => {
    mount("memory-note");
    click("[data-profile-frame-pill]");
    expect(state.profileView.view).toBe("profile");
    expect(state.activeView).toBe("profile");
  });

  it("the round close is the host's close, the chat without a host, and the view's own when it passes one", () => {
    const host = hostContext();
    mount("achievements", { host });
    click("[data-profile-frame-close]");
    expect(host.close).toHaveBeenCalledTimes(1);
    mount("achievements");
    click("[data-profile-frame-close]");
    expect(state.activeView).toBe("chat");
    const own = vi.fn();
    mount("routines", { host, onClose: own });
    click("[data-profile-frame-close]");
    expect(own).toHaveBeenCalledTimes(1);
    expect(host.close).toHaveBeenCalledTimes(1);
  });

  it("Escape and Cmd+[ try the view's own back step, the one the host holds, before they go back one view", () => {
    const host = hostContext();
    let open = true;
    host.innerBack.current = () => { if (!open) return false; open = false; return true; };
    mount("routines-logs", { host });
    press({ key: "Escape" });
    expect(open).toBe(false);
    expect(state.profileView.view).toBe("routines-logs");
    press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(state.profileView.view).toBe("profile");
  });

  it("useProfileInnerBack names the page's step while it is mounted, with the page's latest state, and takes it back", () => {
    const host = hostContext();
    const closed: string[] = [];
    function Page({ detail }: { detail: string | null }) {
      useProfileInnerBack(() => { if (!detail) return false; closed.push(detail); return true; });
      return createElement("p", null, "page");
    }
    mount("routines-logs", { host, children: createElement(Page, { detail: "first" }) });
    press({ key: "Escape" });
    expect(closed).toEqual(["first"]);
    mount("routines-logs", { host, children: createElement(Page, { detail: null }) });
    press({ key: "Escape" });
    expect(closed).toEqual(["first"]);
    expect(state.profileView.view).toBe("profile");
    act(() => root.render(null));
    expect(host.innerBack.current).toBeNull();
    // outside My profile's host the hook does nothing
    mount("routines", { children: createElement(Page, { detail: "none" }) });
    press({ key: "Escape" });
    expect(closed).toEqual(["first"]);
  });
});
