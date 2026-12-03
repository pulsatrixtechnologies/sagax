// @vitest-environment happy-dom
// My profile's host and a view whose lot has landed (#6181, lot L7): such a
// view draws itself inside the shared frame (ProfileFrame), so the host draws
// no bar of its own and leaves Escape and Cmd+[ to the frame, which answers
// them once. Routines' frame closes the way the page's own close did.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initialState, reducer, type Action, type AppState } from "@/state/store";
import { createStoreSource, StoreSourceContext, type StoreSource } from "@/state/store-selector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the Routines page itself is tested where it lives (routines.inventory.dom.test.ts)
vi.mock("../lazy-screens", async () => {
  const { createElement: element } = await import("react");
  const page = (name: string) => (props: { onBack?: () => void }) => element("button", { "data-page": name, onClick: props.onBack });
  return { AchievementsScreen: page("achievements"), MemoryManagerPanel: page("memory"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../lazy-bot-catalog", async () => {
  const { createElement: element } = await import("react");
  return { BotCatalogPane: () => element("div", { "data-page": "browse-bots" }) };
});

const { MyProfileHost } = await import("./MyProfileHost");
const { PROFILE_VIEW_SLOTS } = await import("./profile-view-slots");

const config = { features: { skillAuthoring: true, profilePage: true }, profile: { name: "Ada Lovelace", email: "ada@example.test" } } as unknown as AppState["config"];
let state: AppState;
let source: ReturnType<typeof createStoreSource<AppState, Action>>;
let root: Root | null = null;
let container: HTMLDivElement;
const routinesBack = vi.fn();

function mount(view: "routines" | "routines-logs" | "routines-calendar") {
  state = reducer({ ...initialState, connected: true, hydrated: true, config }, { type: "showProfile", view });
  source = createStoreSource<AppState, Action>(state, (action) => {
    state = reducer(state, action);
    source.publish(state);
    source.notify();
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(createElement(StoreSourceContext.Provider, { value: source as unknown as StoreSource<unknown, never> },
      createElement(MyProfileHost, { organization: true, onRoutinesBack: routinesBack, onOpenRoom: () => {} })));
  });
}
const shown = () => container.querySelector("[data-my-profile]")?.getAttribute("data-my-profile-view");
const press = (target: Element, init: KeyboardEventInit) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  routinesBack.mockReset();
});

describe("My profile's host and a framed view", () => {
  it("Routines' List and Run logs are framed; the Calendar, Webhooks and a routine's page wait for their lots", () => {
    expect(Object.entries(PROFILE_VIEW_SLOTS).filter(([, slot]) => slot.framed).map(([view]) => view)).toEqual(["routines", "routines-logs"]);
  });

  it("a framed view is drawn in the shared frame, with no bar of the host", () => {
    mount("routines");
    expect(container.querySelector("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("routines");
    expect(container.querySelector("[data-profile-frame-bar]")).not.toBeNull();
    expect(container.querySelector("[data-my-profile-bar]")).toBeNull();
    expect(container.querySelector('[data-page="routines"]')).not.toBeNull();
    // the frame holds the keys from the start
    expect(document.activeElement).toBe(container.querySelector("[data-profile-frame]"));
  });

  it("a view that waits for its lot keeps the host's bar and today's page", () => {
    mount("routines-calendar");
    expect(container.querySelector("[data-profile-frame]")).toBeNull();
    expect(container.querySelector("[data-my-profile-bar]")).not.toBeNull();
    expect(container.querySelector('[data-page="routines"]')).not.toBeNull();
  });

  it("the frame's back goes to the profile, its pill opens it, and the List and the Run logs keep one page", () => {
    mount("routines-logs");
    const page = container.querySelector('[data-page="routines"]');
    act(() => { source.dispatch({ type: "showProfile", view: "routines" }); });
    expect(container.querySelector('[data-page="routines"]')).toBe(page);
    act(() => { container.querySelector<HTMLElement>("[data-profile-frame-back]")!.click(); });
    expect(shown()).toBe("profile");
    mount("routines");
    act(() => { container.querySelector<HTMLElement>("[data-profile-frame-pill]")!.click(); });
    expect(shown()).toBe("profile");
  });

  it("Escape and Cmd+[ are answered once, by the frame: one view back, never two", () => {
    mount("routines");
    press(container.querySelector("[data-profile-frame]")!, { key: "Escape" });
    // twice would have closed the profile itself (Escape on the profile goes back to the chat)
    expect(shown()).toBe("profile");
    expect(state.activeView).toBe("profile");
    mount("routines-logs");
    press(container.querySelector("[data-profile-frame]")!, { key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(shown()).toBe("profile");
  });

  it("the frame's close is Routines' own way out (the Team map it opened from, else the chat), and the page's close is the same one", () => {
    mount("routines");
    act(() => { container.querySelector<HTMLElement>("[data-profile-frame-close]")!.click(); });
    expect(routinesBack).toHaveBeenCalledTimes(1);
    act(() => { container.querySelector<HTMLElement>('[data-page="routines"]')!.click(); });
    expect(routinesBack).toHaveBeenCalledTimes(2);
  });
});
