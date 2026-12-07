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
const more = () => {
  // happy-dom does not implement the default action of clicking a summary.
  get("[data-achievements-menu]").setAttribute("open", "");
};
const fold = (id: string) => `[data-achievement-section="${id}"] [data-achievement-category-fold]`;
const row = (id: string) => `[data-achievement="${id}"] [data-card-row-open]`;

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
  it("shows the title, subtitle, level bar, remaining points, overall count, points and streak", () => {
    mount();
    expect(get("h1").textContent).toBe("Achievements");
    expect(get("[data-page-subtitle]").textContent).toMatch(/Milestones/);
    const summary = get("[data-achievement-progress]");
    expect(summary.querySelector("[role=progressbar]")).not.toBeNull();
    for (const text of ["Level", "to the next level", `2 of ${ACHIEVEMENTS.length} unlocked`, "120 points", "3-day streak"]) {
      expect(summary.textContent).toContain(text);
    }
  });

  it("combines All, Unlocked and Locked with search, counted categories and the reward filter", () => {
    mount();
    const status = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-page-toolbar] [role=group] button")].find((button) => button.textContent === label)!;
    expect(status("All").getAttribute("aria-pressed")).toBe("true");
    act(() => { status("Unlocked").click(); });
    expect(get(row("first-words"))).not.toBeNull();
    expect(get(row("hello-bot"))).toBeNull();
    act(() => { status("Locked").click(); });
    expect(get(row("hello-bot"))).not.toBeNull();
    expect(get(row("first-words"))).toBeNull();

    more();
    const categories = get<HTMLSelectElement>("[data-achievement-category-select]");
    expect([...categories.options].map((option) => option.value)).toEqual(["all", ...ACHIEVEMENT_CATEGORIES]);
    expect(categories.selectedOptions[0].textContent).toBe(`All (2/${ACHIEVEMENTS.length})`);
    expect(get("[data-achievement-reward-select]").textContent).toMatch(/All rewards.*Gives a title.*Owl/);
    choose("[data-achievement-category-select]", "productivity");
    choose("[data-achievement-reward-select]", "title");
    expect(host.querySelectorAll("[data-achievement-section]")).toHaveLength(1);
    search("no matching achievement");
    expect(get("[data-achievements-empty]").textContent).toContain("No achievement matches these filters.");
    click("[data-achievement-filter-reset]");
    expect(status("All").getAttribute("aria-pressed")).toBe("true");
    expect(categories.value).toBe("all");
    expect(get<HTMLInputElement>("[data-achievement-search]").value).toBe("");
    expect(get<HTMLSelectElement>("[data-achievement-reward-select]").value).toBe("all");
    search("no matching achievement");
    click("[data-achievements-empty] button");
    expect(get("[data-achievements-empty]")).toBeNull();
  });

  it("folds every category and opens recent unlocks and deep-linked rows in place with their details", () => {
    mount();
    expect(host.querySelectorAll("[data-achievement-category-fold]")).toHaveLength(ACHIEVEMENT_CATEGORIES.length);
    expect(get(fold("onboarding")).getAttribute("aria-expanded")).toBe("true");
    click(fold("onboarding"));
    expect(get(row("first-words"))).toBeNull();
    click("[data-recent-achievement='first-words'] button");
    const detail = get("[data-achievement-detail='first-words']");
    for (const text of ["Send your first message", "5", "Unlocked", "Rookie"]) expect(detail.textContent).toContain(text);
    expect(get("[data-achievement='first-words']").hasAttribute("data-unlocked")).toBe(true);
    expect(get("[data-achievement='first-words']").textContent).toMatch(/18% of people/i);
    expect(get("[data-achievement='first-words']").textContent).toMatch(/Common/i);
    key("Escape");
    expect(get("[data-achievement-detail]")).toBeNull();
    expect(view()).toBe("achievements");

    act(() => source.dispatch({ type: "showAchievements", category: "collaboration", achievementId: "direct-line" }));
    expect(get("[data-achievement-detail='direct-line']")).not.toBeNull();
    more();
    key("Escape");
    expect(get("[data-achievements-menu]").hasAttribute("open")).toBe(false);
    expect(get("[data-achievement-detail='direct-line']")).not.toBeNull();
    key("[", { ctrlKey: true, metaKey: true });
    expect(get("[data-achievement-detail]")).toBeNull();
    key("Escape");
    expect(view()).toBe("profile");
  });

  it("shows locked progress and Mastery looks while masking the secret rule, reward and points", () => {
    mount();
    expect(get("[data-achievement='command-collector']").textContent).toContain("3/5");
    click(row("command-collector"));
    expect(get("[data-achievement-detail='command-collector'] [role=progressbar]").getAttribute("aria-valuenow")).toBe("3");
    expect(get("[data-achievement-detail='command-collector']").textContent).toContain("Locked");
    expect(get("[data-mastery-preview]").textContent).toContain("Unlocks");
    expect(host.textContent).toMatch(/\+\d+ more/);
    click(fold("secrets"));
    const secret = get("[data-achievement-section='secrets'] [data-secret]");
    expect(secret.textContent).toContain("Secret achievement");
    expect(secret.querySelector("[data-achievement-row-points]")?.textContent).toBe("?");
    act(() => secret.querySelector("button")?.click());
    expect(secret.querySelector("[data-achievement-detail-points]")).toBeNull();
    expect(secret.querySelector("[data-achievement-detail] li")).toBeNull();
  });

  it("opens Edit profile from both entries and from the existing settings deep link target", () => {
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
    more();
    click("[data-achievements-menu-settings]");
    expect(view()).toBe("profile-edit");
    act(() => source.dispatch({ type: "showAchievements" }));
    act(() => source.dispatch({ type: "showAchievements", category: "settings" }));
    expect(view()).toBe("profile-edit");
    expect(get("[role=dialog]")).toBeNull();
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
