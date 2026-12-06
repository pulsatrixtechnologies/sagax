// @vitest-environment happy-dom
// My profile's host and the shared way a view draws its frame (#6181): a view whose lot has landed draws itself
// inside ProfileViewFrame and marks its slot `framedSlot`, so the host draws no bar of its own and leaves Escape and
// Cmd+[ to the frame, which answers them once, the view's own back step first. The contract holds for every slot,
// whichever lot filled it: a framed slot draws exactly one frame and no host bar; any other the host's bar and no
// frame. Routines' frame closes the way the page's own close did.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PROFILE_VIEWS, type ProfileViewName } from "@/lib/profile-views";
import { initialState, reducer, type Action, type AppState } from "@/state/store";
import { createStoreSource, StoreSourceContext, type StoreSource } from "@/state/store-selector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The Routines stand-in's own back step: what it has open in place. */
const routinesStep = vi.hoisted(() => ({ open: 0 }));

// the pages themselves are tested where they live (routines.inventory.dom.test.ts for Routines); the Routines
// stand-in names a back step of its own, as a page with a detail opened in place does
vi.mock("../lazy-profile-screens", async () => {
  const { createElement: element } = await import("react");
  const { useProfileInnerBack } = await import("./ProfileViewFrame");
  const page = (name: string) => (props: { onBack?: () => void }) => element("button", { "data-page": name, onClick: props.onBack });
  const RoutinesPage = (props: { onBack?: () => void }) => {
    useProfileInnerBack(() => { if (routinesStep.open === 0) return false; routinesStep.open -= 1; return true; });
    return element("button", { "data-page": "routines", onClick: props.onBack });
  };
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage, TeamMapPage: page("team-map") };
});
vi.mock("../lazy-bot-catalog", async () => {
  const { createElement: element } = await import("react");
  return { BotCatalogPane: () => element("div", { "data-page": "browse-bots" }) };
});

// The profile pages have their own DOM tests. Here the real slots own their frames.
vi.mock("./MyProfilePage", () => ({ MyProfileBanner: () => null, MyProfilePage: () => null }));
vi.mock("./EditProfilePage", () => ({ EditProfilePage: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");
const { PROFILE_VIEW_SLOTS } = await import("./profile-view-slots");

const config = { features: { skillAuthoring: true, profilePage: true }, profile: { name: "Ada Lovelace", email: "ada@example.test" } } as unknown as AppState["config"];
let state: AppState;
let source: ReturnType<typeof createStoreSource<AppState, Action>>;
let root: Root | null = null;
let container: HTMLDivElement;
const routinesBack = vi.fn();

function mount(view: ProfileViewName, organization = true) {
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
      createElement(MyProfileHost, { organization, onRoutinesBack: routinesBack, onOpenRoom: () => {} })));
  });
}
const shown = () => container.querySelector("[data-my-profile]")?.getAttribute("data-my-profile-view");
const press = (target: Element, init: KeyboardEventInit) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  routinesBack.mockReset();
  routinesStep.open = 0;
});

describe("the contract of every slot of My profile", () => {
  it.each(PROFILE_VIEWS.map((view) => [view, PROFILE_VIEW_SLOTS[view].framed === true] as const))("%s (framed: %s) draws one bar and one key handler", (view, framed) => {
    mount(view);
    expect(shown()).toBe(view);
    const frames = container.querySelectorAll("[data-profile-frame]");
    const hostBars = container.querySelectorAll("[data-my-profile-bar]");
    if (framed) {
      // its own frame, named after the view, and nothing of the host's: a slot marked framed that drew no frame
      // would have no bar, no keys and no way out
      expect([...frames].map((frame) => frame.getAttribute("data-profile-view"))).toEqual([view]);
      expect(hostBars).toHaveLength(0);
    } else {
      // the host's bar and keys: a frame drawn without the mark would give two bars and two key handlers
      expect(frames).toHaveLength(0);
      expect(hostBars).toHaveLength(1);
    }
  });
});

describe("My profile's host and a framed view", () => {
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
    // remote has no page of its own without an organization: it is the slot that still waits
    mount("remote");
    expect(container.querySelector("[data-profile-frame]")).toBeNull();
    expect(container.querySelector("[data-my-profile-bar]")).not.toBeNull();
    expect(container.querySelector('[data-page="remote"]')).not.toBeNull();
  });

  it("moves focus from the host to the profile frame so Escape works immediately", () => {
    // every view is framed by its lot now, so a view that still waits owns the host bar
    mount("remote");
    expect(document.activeElement).toBe(container.querySelector("[data-my-profile]"));
    act(() => { source.dispatch({ type: "showProfile" }); });
    expect(document.activeElement).toBe(container.querySelector("[data-profile-frame]"));
    press(document.activeElement!, { key: "Escape" });
    expect(state.activeView).toBe("chat");
  });

  it("the frame's back goes to the profile and names it, its pill opens it, and the Routines family keeps one page", () => {
    mount("routines-logs");
    const page = container.querySelector('[data-page="routines"]');
    const frame = container.querySelector("[data-profile-frame]");
    act(() => { source.dispatch({ type: "showProfile", view: "routines" }); });
    expect(container.querySelector('[data-page="routines"]')).toBe(page);
    expect(container.querySelector("[data-profile-frame]")).toBe(frame);
    expect(frame?.getAttribute("data-profile-view")).toBe("routines");
    act(() => { source.dispatch({ type: "showProfile", view: "routines-calendar" }); });
    expect(container.querySelector('[data-page="routines"]')).toBe(page);
    expect(container.querySelector("[data-profile-frame]")).toBe(frame);
    expect(frame?.getAttribute("data-profile-view")).toBe("routines-calendar");
    const back = container.querySelector<HTMLElement>("[data-profile-frame-back]")!;
    expect(back.getAttribute("aria-label")).toBe("My profile");
    act(() => { back.click(); });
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

  it("the view's own back step comes first: Escape closes what the page has open in place, then leaves the view", () => {
    mount("routines-logs");
    routinesStep.open = 1;
    press(container.querySelector("[data-profile-frame]")!, { key: "Escape" });
    expect(routinesStep.open).toBe(0);
    expect(shown()).toBe("routines-logs");
    press(container.querySelector("[data-profile-frame]")!, { key: "Escape" });
    expect(shown()).toBe("profile");
  });

  it("a page that stays mounted from one view of its family to the next keeps its back step; leaving the family drops it", () => {
    mount("routines");
    act(() => { source.dispatch({ type: "showProfile", view: "routines-logs" }); });
    routinesStep.open = 1;
    press(container.querySelector("[data-profile-frame]")!, { key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(routinesStep.open).toBe(0);
    expect(shown()).toBe("routines-logs");
    // on the profile, the step of the page that left answers nothing: Escape closes
    act(() => { source.dispatch({ type: "showProfile" }); });
    routinesStep.open = 1;
    press(container.querySelector("[data-profile-frame]")!, { key: "Escape" });
    expect(routinesStep.open).toBe(1);
    expect(state.activeView).toBe("chat");
  });

  it("the frame's close is Routines' own way out (the Team map it opened from, else the chat), and the page's close is the same one", () => {
    mount("routines");
    act(() => { container.querySelector<HTMLElement>("[data-profile-frame-close]")!.click(); });
    expect(routinesBack).toHaveBeenCalledTimes(1);
    act(() => { container.querySelector<HTMLElement>('[data-page="routines"]')!.click(); });
    expect(routinesBack).toHaveBeenCalledTimes(2);
  });
});
