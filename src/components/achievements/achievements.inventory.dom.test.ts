// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { ACHIEVEMENT_CATEGORIES, levelFor, type AchievementSnapshot } from "../../../shared/achievements";
import { resetAchievementsForTests } from "@/lib/achievements";
import { setLocale } from "@/lib/i18n";
import { initialState, reducer, type Action, type AppState } from "@/state/store";
import { createStoreSource, StoreSourceContext, type StoreSource } from "@/state/store-selector";
import { currentProfileView } from "@/state/store/reduce-profile";
import { useStoreSelector } from "@/state/store-selector";
import { ProfileHostContext, ProfileViewFrame } from "../my-profile/ProfileViewFrame";
import { AchievementsScreen } from "./AchievementsScreen";

const snapshot: AchievementSnapshot = {
  points: 120, maxPoints: 1500, level: levelFor(120), unlockedCount: 2, count: ACHIEVEMENTS.length,
  streak: 3, rewards: [], recent: ["first-words"],
  items: ACHIEVEMENTS.map((item) => {
    if (item.id === "first-words" || item.id === "direct-line") {
      return { id: item.id, current: 1, target: 1, unlockedAt: Date.UTC(2026, 9, 20), percent: 18 };
    }
    if (!item.hidden && (item.category === "mastery" || item.id === "command-collector")) {
      return { id: item.id, current: 3, target: 5 };
    }
    return { id: item.id, current: 0, target: 1 };
  }),
  settings: { showPoints: true, showTitle: true, title: "rookie", toasts: true, native: false, public: true },
};

let host: HTMLDivElement;
let root: Root;
let source: ReturnType<typeof createStoreSource<AppState, Action>>;
const get = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const click = (selector: string) => act(() => { get(selector).click(); });
const key = (name: string, modifiers?: KeyboardEventInit) => act(() => {
  get("[data-profile-frame]").dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...modifiers }));
});
const choose = (selector: string, value: string) => act(() => {
  const field = get<HTMLSelectElement>(selector);
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
});
const search = (value: string) => act(() => {
  const input = get<HTMLInputElement>("[data-achievement-search]");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const view = () => currentProfileView(source.getState());
const openRail = () => click("[data-achievement-rail-toggle]");
const statusButton = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-achievement-rail] [data-page-segment] button")].find((button) => button.textContent === label)!;
const detail = (id: string) => document.querySelector<HTMLElement>(`[data-achievement-detail="${id}"]`)!;
const closeWindow = () => act(() => { document.querySelector<HTMLButtonElement>("[data-dialog-close]")?.click(); });

function ProfileFixture() {
  const current = useStoreSelector(currentProfileView);
  if (current !== "achievements" && current !== "profile-edit") return null;
  return createElement(ProfileViewFrame, {
    view: current,
    label: current,
    children: createElement(AchievementsScreen, { profileView: current }),
  });
}

function mount(action: Action = { type: "showAchievements" }) {
  const config = { features: { skillAuthoring: true }, profile: { name: "Sam Rivera" } } as AppState["config"];
  let state = reducer({ ...initialState, connected: true, hydrated: true, config }, action);
  source = createStoreSource<AppState, Action>(state, (next) => {
    state = reducer(state, next);
    source.publish(state);
    source.notify();
  });
  const context = { organization: false, innerBack: { current: null }, close: () => {}, onRoutinesBack: () => {}, onOpenRoom: () => {} };
  act(() => root.render(createElement(StoreSourceContext.Provider, { value: source as unknown as StoreSource<unknown, never> },
    createElement(ProfileHostContext.Provider, { value: context }, createElement(ProfileFixture)))));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  resetAchievementsForTests({ status: "ready", snapshot });
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetAchievementsForTests();
  vi.unstubAllGlobals();
});

describe("My profile Achievements inventory", () => {
  it("shows the title, the subtitle and the summary, without repeating the head", () => {
    mount();
    expect(get("h1").textContent).toBe("Achievements");
    expect(get("[data-page-subtitle]").textContent).toMatch(/Milestones/);
    const summary = get("[data-achievement-summary]");
    expect(summary.querySelector("[data-recent-achievement='first-words']")?.textContent).toMatch(/Send your first message/);
    expect(summary.querySelectorAll("[data-achievement-overview-category]")).toHaveLength(ACHIEVEMENT_CATEGORIES.length);
    expect(summary.textContent).not.toMatch(/2 of \d+ unlocked/);
    expect(summary.textContent).not.toContain("120 points");
    expect(summary.textContent).not.toContain("3-day streak");
    expect(summary.textContent).not.toContain("Level");
    expect(host.querySelector("[data-achievement-journal] [data-page-toolbar]")).toBeNull();
  });

  it("keeps status, search, categories and the reward filter inside the column", () => {
    mount();
    openRail();
    expect(statusButton("All").getAttribute("aria-pressed")).toBe("true");
    act(() => { statusButton("Unlocked").click(); });
    expect(get("[data-achievement='first-words']")).not.toBeNull();
    expect(host.querySelector("[data-achievement='hello-bot']")).toBeNull();
    act(() => { statusButton("Locked").click(); });
    expect(get("[data-achievement='hello-bot']")).not.toBeNull();
    expect(host.querySelector("[data-achievement='first-words']")).toBeNull();

    expect([...host.querySelectorAll("[data-achievement-category]")].map((button) => button.getAttribute("data-achievement-category"))).toEqual([...ACHIEVEMENT_CATEGORIES]);
    expect(get("[data-achievement-reward-select]").textContent).toMatch(/All rewards.*Gives a title.*Owl/);
    click("[data-achievement-category='productivity']");
    choose("[data-achievement-reward-select]", "title");
    expect(host.querySelector("[data-achievement='hello-bot']")).toBeNull();
    search("no matching achievement");
    expect(get("[data-achievements-empty]").textContent).toContain("No achievement matches these filters.");
    click("[data-achievement-filter-reset]");
    expect(statusButton("All").getAttribute("aria-pressed")).toBe("true");
    expect(get("[data-achievement-summary-pick]").getAttribute("aria-pressed")).toBe("true");
    expect(get<HTMLInputElement>("[data-achievement-search]").value).toBe("");
    expect(get<HTMLSelectElement>("[data-achievement-reward-select]").value).toBe("all");
    search("no matching achievement");
    click("[data-achievements-empty] button");
    expect(host.querySelector("[data-achievements-empty]")).toBeNull();
    expect(get("[data-achievement-summary]")).not.toBeNull();
  });

  it("opens a recent unlock and a deep link in the window, and leaves the column alone", () => {
    mount();
    click("[data-recent-achievement='first-words'] button");
    const opened = detail("first-words");
    for (const text of ["Send your first message", "5", "Unlocked", "Rookie", "Common"]) expect(opened.textContent).toContain(text);
    expect(opened.textContent).toMatch(/18% of people/i);
    expect(get("[data-achievement='first-words']").hasAttribute("data-unlocked")).toBe(true);
    key("Escape");
    expect(document.querySelector("[data-achievement-detail]")).toBeNull();
    expect(view()).toBe("achievements");

    act(() => source.dispatch({ type: "showAchievements", category: "collaboration", achievementId: "direct-line" }));
    expect(detail("direct-line")).not.toBeNull();
    expect(get("[data-achievement-rail-toggle]").getAttribute("aria-expanded")).toBe("false");
    openRail();
    key("Escape");
    expect(document.querySelector("[data-achievement-detail]")).toBeNull();
    expect(get("[data-achievement-rail-toggle]").getAttribute("aria-expanded")).toBe("true");
    expect(view()).toBe("achievements");
    key("[", { ctrlKey: true, metaKey: true });
    expect(view()).toBe("profile");
  });

  it("shows locked progress and Mastery looks in the window, and masks a secret", () => {
    mount();
    openRail();
    click("[data-achievement-category='productivity']");
    click("[data-achievement-group='productivity.messages']");
    expect(get("[data-achievement='command-collector']").textContent).toContain("3/5");
    click("[data-achievement='command-collector'] button");
    expect(detail("command-collector").querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("3");
    expect(detail("command-collector").textContent).toContain("In progress");
    closeWindow();
    click("[data-achievement-category='mastery']");
    click("[data-achievement-group='mastery.summit']");
    click("[data-achievement='sagax-master'] button");
    expect(detail("sagax-master").querySelector("[data-mastery-preview]")?.textContent).toContain("Unlocks");
    expect(detail("sagax-master").textContent).toMatch(/\+\d+ more/);
    expect(detail("sagax-master").querySelector("[data-achievement-criteria]")).not.toBeNull();
    closeWindow();
    click("[data-achievement-category='secrets']");
    const secret = get("[data-achievement-journal-list] [data-secret]");
    expect(secret.textContent).toContain("Secret achievement");
    expect(secret.querySelector("[data-achievement-row-points]")?.textContent).toBe("?");
    act(() => { secret.querySelector("button")?.click(); });
    const masked = detail("secret-achievement");
    expect(masked.querySelector("[data-achievement-detail-points]")).toBeNull();
    expect(masked.querySelector("li")).toBeNull();
    expect(document.body.textContent).not.toContain("Up Up Down Down");
    expect(document.body.textContent).not.toContain("Not So Fast");
  });

  it("opens Edit profile from the header, from the column and from the settings deep link", () => {
    mount();
    expect(host.querySelectorAll("[data-achievements-actions] button")).toHaveLength(1);
    click("[data-achievements-settings-open]");
    expect(view()).toBe("profile-edit");
    expect(get("h1").textContent).toBe("Edit profile");
    expect(get("[data-member-card]").textContent).toContain("Sam Rivera");
    const settings = get("[data-achievements-settings-page]");
    expect(settings.querySelector("[data-settings-row='achievements.title']")).not.toBeNull();
    click("[data-settings-row='achievements.title'] button");
    expect(document.body.querySelector("[role=listbox]")?.textContent).toContain("No title");
    for (const label of ["Show my points", "Show my title", "Show my points to colleagues", "Unlock banners", "Sound when you earn an achievement", "System notification in the background"]) {
      expect(settings.querySelector(`[aria-label="${label}"]`), label).not.toBeNull();
    }
    act(() => source.dispatch({ type: "showAchievements" }));
    openRail();
    click("[data-achievements-menu-settings]");
    expect(view()).toBe("profile-edit");
    act(() => source.dispatch({ type: "showAchievements" }));
    act(() => source.dispatch({ type: "showAchievements", category: "settings" }));
    expect(view()).toBe("profile-edit");
    expect(host.querySelector("[role=dialog]")).toBeNull();
  });

  it("shows loading and the unsupported server state", async () => {
    resetAchievementsForTests({ status: "loading", snapshot: null });
    let finish: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
    mount();
    expect(get("[role=status]").textContent).toBe("Loading achievements");
    await act(async () => finish(new Response(null, { status: 404 })));
    expect(get("[data-achievements-unavailable]").textContent).toBe("This server does not keep achievements yet.");
    expect(get("[data-achievements-settings-open]")).toBeNull();
  });
});
