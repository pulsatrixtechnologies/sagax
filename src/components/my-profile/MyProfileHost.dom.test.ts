// @vitest-environment happy-dom
// My profile's frame (#6129, lot L1; #6476: for everyone, no switch): every
// view and every Tools page action lands in the frame; its round back follows
// the view's parent, the pill opens the profile, the round close goes back to
// the chat, and Escape and Cmd+[ follow pageKeyAction. The views' own pages
// come with their lots, so each slot is a stand-in here.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PROFILE_VIEWS, profileViewParent, type ProfileViewName } from "@/lib/profile-views";
import { initialState, reducer, type Action, type AppState } from "@/state/store";
import { createStoreSource, StoreSourceContext, type StoreSource } from "@/state/store-selector";

vi.mock("@/lib/routines-calendar-availability", () => ({ ROUTINES_CALENDAR_ENABLED: true }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./profile-view-slots", async () => {
  const { createElement: element } = await import("react");
  return { PROFILE_VIEW_SLOTS: new Proxy({}, { get: (_target, view) => () => element("div", { "data-slot": String(view) }) }) };
});

const { MyProfileHost } = await import("./MyProfileHost");

const config = { profile: { name: "Ada Lovelace", email: "ada@example.test" } } as unknown as AppState["config"];
let state: AppState;
let source: ReturnType<typeof createStoreSource<AppState, Action>>;
let root: Root | null = null;
let container: HTMLDivElement;

function mount(start: AppState) {
  state = start;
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
      createElement(MyProfileHost, { organization: true, onRoutinesBack: () => {}, onOpenRoom: () => {} })));
  });
}

const send = (action: Action) => act(() => { source.dispatch(action); });
const shown = () => container.querySelector("[data-my-profile]")?.getAttribute("data-my-profile-view");
const slot = () => container.querySelector("[data-slot]")?.getAttribute("data-slot");
const click = (selector: string) => act(() => { container.querySelector<HTMLElement>(selector)!.click(); });
const press = (init: KeyboardEventInit) => act(() => {
  container.querySelector("[data-my-profile]")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
});

describe("My profile's frame", () => {
  const start = (): AppState => ({ ...initialState, connected: true, hydrated: true, config });

  it("draws every view in its slot, with back only where the view has a parent and the pill off the profile itself", () => {
    mount(start());
    for (const view of PROFILE_VIEWS) {
      send({ type: "showProfile", view });
      // routine-detail is an address, not a page (D-20261207-078): the list draws.
      const landed = view === "routine-detail" ? "routines" : view;
      expect(shown(), view).toBe(landed);
      expect(slot(), view).toBe(landed);
      expect(Boolean(container.querySelector("[data-my-profile-back]")), view).toBe(profileViewParent(view) !== null);
      expect(Boolean(container.querySelector("[data-my-profile-pill]")), view).toBe(view !== "profile");
      expect(container.querySelector("[data-my-profile-close]"), view).not.toBeNull();
    }
  });

  it("goes back by the parent table, the pill opens the profile and close goes back to the chat", () => {
    mount(start());
    send({ type: "showProfile", view: "routine-detail", routineId: "r1" });
    expect(shown()).toBe("routines");
    click("[data-my-profile-back]");
    expect(shown()).toBe("profile");

    send({ type: "showProfile", view: "memory-note", noteId: "n1" });
    click("[data-my-profile-pill]");
    expect(shown()).toBe("profile");
    expect(container.querySelector("[data-my-profile-pill]")).toBeNull();

    send({ type: "showProfile", view: "team-map" });
    click("[data-my-profile-close]");
    expect(state.activeView).toBe("chat");
  });

  it("shows the person on the pill: photo or initials, and the name only", () => {
    mount(start());
    send({ type: "showProfile", view: "achievements" });
    const pill = container.querySelector("[data-my-profile-pill]")!;
    expect(pill.textContent).toBe("ALAda Lovelace");
    expect(pill.getAttribute("aria-label")).toBe("Open My profile");
  });

  it("Escape and Cmd+[ go back one view; on the profile Escape closes and Cmd+[ does nothing", () => {
    mount(start());
    send({ type: "showProfile", view: "profile-edit" });
    press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(shown()).toBe("profile");
    press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(state.activeView).toBe("profile");
    send({ type: "showProfile", view: "routines-webhooks" });
    press({ key: "Escape" });
    expect(shown()).toBe("routines");
    press({ key: "Escape" });
    expect(shown()).toBe("profile");
    press({ key: "Escape" });
    expect(state.activeView).toBe("chat");
  });

  it("leaves a key a page already answered alone", () => {
    mount(start());
    send({ type: "showProfile", view: "achievements" });
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    event.preventDefault();
    act(() => { container.querySelector("[data-my-profile]")!.dispatchEvent(event); });
    expect(shown()).toBe("achievements");
  });

  it("every Tools page action, from any caller, lands on its view in the frame", () => {
    const cases: Array<[Action, ProfileViewName]> = [
      [{ type: "showRoutines" }, "routines"],
      [{ type: "showRoutines", view: "calendar" }, "routines-calendar"],
      [{ type: "showRoutines", section: "logs", runStatus: "problems" }, "routines-logs"],
      [{ type: "showRoutines", section: "webhooks" }, "routines-webhooks"],
      [{ type: "toggleTriggers" }, "routines-webhooks"],
      [{ type: "showRoutines", routineId: "r1" }, "routines"],
      [{ type: "showTeamMap" }, "team-map"],
      [{ type: "toggleMemoryManager", open: true }, "memory"],
      [{ type: "showRemoteSessions" }, "remote"],
      [{ type: "showAchievements", category: "mastery" }, "achievements"],
      [{ type: "showAchievements", category: "settings" }, "profile-edit"],
    ];
    mount(start());
    for (const [action, view] of cases) {
      send({ type: "showChat" });
      send(action);
      expect(shown(), JSON.stringify(action)).toBe(view);
      expect(slot(), JSON.stringify(action)).toBe(view);
    }
    // and back from a page opened by its own action follows the same table
    send({ type: "showAchievements", category: "settings" });
    click("[data-my-profile-back]");
    expect(shown()).toBe("profile");
  });
});
