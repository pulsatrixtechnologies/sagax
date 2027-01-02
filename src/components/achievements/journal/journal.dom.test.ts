// @vitest-environment happy-dom
// The journal's own rules (M-20261207-039, M-20261207-044, M-20261207-045):
// the column moves only when its button is pressed, Escape closes the window
// before it leaves the tab, and a locked secret stays masked.
import { drag, press } from "../../ui-customize/customize-driver.fixture";
import { UiCustomizeChrome, UiCustomizeContextMenu } from "../../ui-customize";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import { ACHIEVEMENT_CATEGORIES, levelFor, type AchievementSnapshot } from "../../../../shared/achievements";
import { resetAchievementsForTests } from "@/lib/achievements";
import { UiCustomizeProvider, useUiCustomize } from "../../ui-customize/UiCustomizeMode";
import { resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import { setLocale } from "@/lib/i18n";
import { initialState, reducer, type Action, type AppState } from "@/state/store";
import { createStoreSource, StoreSourceContext, type StoreSource } from "@/state/store-selector";
import { currentProfileView } from "@/state/store/reduce-profile";
import { useStoreSelector } from "@/state/store-selector";
import { ProfileHostContext, ProfileViewFrame } from "../../my-profile/ProfileViewFrame";
import { AchievementsScreen } from "../AchievementsScreen";

const snapshot: AchievementSnapshot = {
  points: 120, maxPoints: 1500, level: levelFor(120), unlockedCount: 2, count: ACHIEVEMENTS.length,
  streak: 3, rewards: [], recent: ["first-words"],
  items: ACHIEVEMENTS.map((item) => {
    if (item.id === "first-words" || item.id === "direct-line") return { id: item.id, current: 1, target: 1, unlockedAt: Date.UTC(2026, 9, 20), percent: 18 };
    if (item.id === "great-power") return { id: item.id, current: 1, target: 2, steps: [{ id: "fullaccess.granted", done: true }, { id: "fullaccess.revoked", done: false }] };
    return { id: item.id, current: 0, target: 1 };
  }),
  settings: { showPoints: true, showTitle: true, title: "rookie", toasts: true, native: false, public: true },
};

let host: HTMLDivElement;
let root: Root;
let source: ReturnType<typeof createStoreSource<AppState, Action>>;
const get = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const click = (selector: string) => act(() => { get(selector).click(); });
const key = (name: string) => act(() => {
  get("[data-profile-frame]").dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
});

let customize: ReturnType<typeof useUiCustomize>;

function ProfileFixture() {
  customize = useUiCustomize();
  const current = useStoreSelector(currentProfileView);
  if (current !== "achievements" && current !== "profile-edit") return null;
  return createElement(ProfileViewFrame, {
    view: current,
    label: current,
    children: createElement(AchievementsScreen, { profileView: current }),
  });
}

function mount() {
  let state = reducer({ ...initialState, connected: true, hydrated: true, config: { profile: { name: "Sam Rivera" } } as AppState["config"] }, { type: "showAchievements" });
  source = createStoreSource<AppState, Action>(state, (next) => {
    state = reducer(state, next);
    source.publish(state);
    source.notify();
  });
  const context = { organization: false, innerBack: { current: null }, close: () => {}, onRoutinesBack: () => {}, onOpenRoom: () => {} };
  act(() => root.render(createElement(StoreSourceContext.Provider, { value: source as unknown as StoreSource<unknown, never> },
    createElement(ProfileHostContext.Provider, { value: context }, createElement(UiCustomizeProvider, null, createElement(ProfileFixture), createElement(UiCustomizeChrome), createElement(UiCustomizeContextMenu))))));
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
  document.querySelectorAll("[data-dialog-layer]").forEach((node) => node.remove());
  resetAchievementsForTests();
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

describe("achievements journal", () => {
  it("puts results ahead of category navigation when filtering", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    click("[data-page-segment] button:nth-child(2)");
    const list = get("[data-achievement-journal-list]");
    expect(list).toBeTruthy();
    const row = get("[data-achievement-category]");
    expect(!row || !!(list.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it("keeps the picked category row, its focus and its sub-categories beside the results", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    const pick = (id: string) => {
      const row = get(`[data-achievement-category='${id}']`);
      act(() => { row.focus(); row.click(); });
      expect(get(`[data-achievement-category='${id}']`)).toBe(row);
      expect(document.activeElement).toBe(row);
      return row;
    };
    pick("voice");
    const row = pick("productivity");
    const list = () => get("[data-achievement-journal-list]");
    const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(row.parentElement!.querySelector("[data-achievement-group]")).not.toBeNull();
    expect(before(get("[data-achievement-group='productivity.routines']"), list())).toBe(true);
    const group = get("[data-achievement-group='productivity.routines']");
    act(() => { group.focus(); group.click(); });
    expect(document.activeElement).toBe(group);
    expect(host.querySelectorAll("[data-achievement-category]")).toHaveLength(ACHIEVEMENT_CATEGORIES.length);
    // a filter brings the results back under the controls, the group kept
    const status = get("[data-achievement-rail] [data-page-segment] button:nth-child(2)");
    act(() => { status.focus(); status.click(); });
    expect(document.activeElement).toBe(status);
    expect(get("[data-achievement-group='productivity.routines']")).toBe(group);
    expect(before(host.querySelector("[data-achievement-results]")!, row)).toBe(true);
    const summary = get("[data-achievement-summary-pick]");
    act(() => { summary.focus(); summary.click(); });
    // still narrowed by the status: a pick like any other
    expect(document.activeElement).toBe(summary);
  });

  it("returns to the start of the recent unlocks when Summary is picked, even when it already is", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    const scroller = get("[data-profile-frame-scroll]");
    const pickSummary = () => {
      scroller.scrollTop = 900;
      const summary = get("[data-achievement-summary-pick]");
      const reveal = vi.spyOn(summary, "scrollIntoView");
      act(() => { summary.focus(); summary.click(); });
      expect(scroller.scrollTop).toBe(0);
      expect(reveal).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(get("[data-achievement-recent-title]"));
    };
    pickSummary();
    click("[data-achievement-category='voice']");
    pickSummary();
  });

  it("never scrolls later for a row that was already picked (#11425)", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    const scroller = get("[data-profile-frame-scroll]");
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const type = (value: string) => act(() => {
      const input = get<HTMLInputElement>("[data-achievement-search]");
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click("[data-achievement-category='productivity']");
    for (const row of ["[data-achievement-group='productivity.routines']", "[data-achievement-summary-pick]"]) {
      click(row);
      click(row);
      scroller.scrollTop = 40;
      scrolled.mockClear();
      type("b");
      expect(scrolled).not.toHaveBeenCalled();
      expect(scroller.scrollTop).toBe(40);
      type("");
    }
    scrolled.mockRestore();
  });

  it("keeps the categories ahead of the results in the tab order when they stand side by side", () => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = ".achievement-browse[data-split] { display: grid; }";
    mount();
    click("[data-achievement-rail-toggle]");
    const row = get("[data-achievement-category='voice']");
    click("[data-achievement-rail] [data-page-segment] button:nth-child(2)");
    expect(row.compareDocumentPosition(get("[data-achievement-results]")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(get("[data-achievement-category='voice']")).toBe(row);
    style.remove();
  });

  it("keeps the categories ahead of the results after a round trip through Customize, and still measures (#11429)", () => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = ".achievement-browse[data-split] { display: grid; }";
    const measured: { run: () => void; nodes: Element[] }[] = [];
    vi.stubGlobal("ResizeObserver", class {
      nodes: Element[] = [];
      constructor(run: () => void) { measured.push({ run, nodes: this.nodes }); }
      observe(node: Element) { this.nodes.push(node); }
      unobserve() {}
      disconnect() { this.nodes.length = 0; }
    });
    mount();
    click("[data-achievement-rail-toggle]");
    click("[data-achievement-rail] [data-page-segment] button:nth-child(2)");
    const first = () => get("[data-achievement-category='voice']").compareDocumentPosition(get("[data-achievement-results]")) & Node.DOCUMENT_POSITION_FOLLOWING ? "categories" : "results";
    expect(first()).toBe("categories");
    act(() => customize.begin());
    expect(first()).toBe("categories");
    act(() => customize.cancel());
    expect(first()).toBe("categories");
    // One column again: the element on screen is still the one measured.
    style.remove();
    const browse = get("[data-achievement-browse]");
    act(() => measured.filter(({ nodes }) => nodes.includes(browse)).forEach(({ run }) => run()));
    expect(first()).toBe("results");
  });

  it("offers a way back in the area itself once every block is hidden (#11438)", async () => {
    mount();
    const back = () => host.querySelector<HTMLElement>("[data-ui-all-hidden=achievementJournal]");
    act(() => customize.begin());
    press("recent", "eye");
    press("categories", "eye");
    expect(back()).toBeNull();
    press("filters", "eye");
    act(() => customize.save());
    expect(back()!.closest("[data-ui-customize-zone]")?.getAttribute("data-ui-customize-zone")).toBe("achievementJournal");
    act(() => back()!.querySelector("button")!.click());
    expect(customize.active).toBe(true);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("data-ui-customize-restore-zone")).toBe("achievementJournal"));
    act(() => (document.activeElement as HTMLElement).click());
    act(() => customize.save());
    expect(back()).toBeNull();
  });

  it("keeps the categories and Summary beside the results when Customize hides Filters", () => {
    mount();
    act(() => customize.begin());
    press("filters", "eye");
    act(() => customize.save());
    expect(host.querySelector("[data-achievement-rail-toggle]")).toBeNull();
    const row = get("[data-achievement-category='productivity']");
    act(() => { row.focus(); row.click(); });
    expect(get("[data-achievement-journal-list]")).toBeTruthy();
    expect(document.activeElement).toBe(row);
    expect(get("[data-achievement-group='productivity.routines']")).toBeTruthy();
    click("[data-achievement-summary-pick]");
    expect(get("[data-recent-achievement]")).toBeTruthy();
    expect(host.querySelector("[data-achievement-results]")).toBeNull();
  });

  it("offers a way back beside the results when Customize hides every other one", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    click("[data-achievement-category='voice']");
    expect(host.querySelector("[data-achievement-way-back]")).toBeNull();
    act(() => customize.begin());
    press("filters", "eye");
    press("categories", "eye");
    act(() => customize.save());
    click("[data-achievement-way-back]");
    expect(document.activeElement).toBe(get("[data-achievement-recent-title]"));
    expect(host.querySelector("[data-achievement-results]")).toBeNull();
  });

  it("keeps the results under the controls when Customize puts the categories first", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    act(() => customize.begin());
    press("categories", "up");
    press("categories", "up");
    act(() => customize.save());
    const row = get("[data-achievement-category='productivity']");
    act(() => { row.focus(); row.click(); });
    expect(document.activeElement).toBe(row);
    expect(row.compareDocumentPosition(get("[data-achievement-search]")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(get("[data-achievement-search]").compareDocumentPosition(get("[data-achievement-journal-list]")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelectorAll("[data-achievement-journal-list]")).toHaveLength(1);
  });

  it("keeps search ahead of recent unlocks and retains the input while typing", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    const input = get<HTMLInputElement>("[data-achievement-search]");
    expect(input.compareDocumentPosition(get("[data-recent-achievement]")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "zzz");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(get("[data-achievement-search]")).toBe(input);
    expect(get("[data-achievements-empty]")).toBeTruthy();
  });

  it("drags nested categories and controls independently of their containers", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    act(() => customize.begin());
    drag("voice", "onboarding");
    drag("reward", "search");
    drag("recent", "voice");
    act(() => customize.save());
    expect(get("[data-achievement-category]").dataset.achievementCategory).toBe("voice");
    expect([...host.querySelectorAll("[data-ui-zone='achievementJournal']")].map(node => node.getAttribute("data-ui-movable")))
      .toEqual(["filters", "categories", "recent"]);
    expect(get("[data-ui-zone='achievementFilters']").dataset.uiMovable).toBe("reward");
  });

  it("keeps Filters labelled and removes an empty heading after an overview pick", () => {
    mount();
    click("[data-achievement-overview-category='voice']");
    expect(get("[data-achievement-rail-toggle]").textContent).toBe("Filters");
    expect(get("[data-achievement-rail-toggle]").hasAttribute("aria-label")).toBe(false);
    expect([...host.querySelectorAll("[data-achievement-journal] h2")].map(h => h.textContent)).not.toContain("Categories");
  });

  it("keeps a single set of counts and recent unlocks when opening filters", () => {
    mount();
    const categories = () => [...host.querySelectorAll("[data-achievement-category]")].map(row => row.textContent);
    const before = categories();
    expect(before).toHaveLength(ACHIEVEMENT_CATEGORIES.length);
    expect(before.every(text => /\d+\/\d+$/.test(text ?? ""))).toBe(true);
    const recent = get("[data-recent-achievement]");
    click("[data-achievement-rail-toggle]");
    expect(get("[data-recent-achievement]")).toBe(recent);
    expect(categories()).toEqual(before);
    expect(get("[data-achievement-journal]").textContent?.match(/Summary/g)).toHaveLength(1);
    click("[data-achievement-rail-toggle]");
    expect(get("[data-achievement-rail]").hidden).toBe(true);
    expect(categories()).toEqual(before);
  });

  it("applies Customize order and visibility to sections and individual categories", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    act(() => customize.begin());
    press("recent", "down");
    press("productivity", "up");
    press("voice", "eye");
    press("reward", "eye");
    act(() => customize.save());
    expect(get("[data-achievement-category]").dataset.achievementCategory).toBe("productivity");
    expect(host.querySelector("[data-achievement-category='voice']")).toBeNull();
    expect(host.querySelector("[data-achievement-reward-select]")).toBeNull();
    expect(get("[data-ui-zone='achievementJournal']:not([data-ui-movable='filters'])").dataset.uiMovable).toBe("categories");
    act(() => customize.begin());
    press("recent", "eye");
    act(() => customize.save());
    expect(host.querySelector("[data-recent-achievement]")).toBeNull();
    expect(get("[data-achievement-category='productivity']")).not.toBeNull();
  });

  it("never closes the filters on its own", () => {
    mount();
    const toggle = () => get("[data-achievement-rail-toggle]");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    click("[data-achievement-rail-toggle]");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(get("[data-achievement-rail]").hasAttribute("hidden")).toBe(false);
    click("[data-achievement-overview-category='voice']");
    click("[data-achievement-category='productivity']");
    click("[data-achievement-group='productivity.routines']");
    act(() => { get("[data-achievement-rail] [data-page-segment] button")?.click(); });
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(get("[data-achievement-rail]").hasAttribute("hidden")).toBe(false);
    expect(get("[data-achievement-category='productivity']").getAttribute("aria-expanded")).toBe("true");
    click("[data-achievement-summary-pick]");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(get("[data-achievement-category='productivity']").getAttribute("aria-expanded")).toBe("true");
  });

  it("closes the window on Escape before leaving the tab", () => {
    mount();
    click("[data-recent-achievement='first-words'] button");
    expect(document.querySelector("[data-achievement-detail='first-words']")).not.toBeNull();
    click("[data-achievement-rail-toggle]");
    key("Escape");
    expect(document.querySelector("[data-achievement-window]")).toBeNull();
    expect(get("[data-achievement-rail-toggle]").getAttribute("aria-expanded")).toBe("true");
    expect(currentProfileView(source.getState())).toBe("achievements");
    key("Escape");
    expect(currentProfileView(source.getState())).toBe("profile");
  });

  it("keeps a locked secret masked in the category, in a sub-category and in the window", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    click("[data-achievement-category='mastery']");
    expect(get("[data-achievement-journal-list]").textContent).not.toContain("Not So Fast");
    expect(get("[data-secret]").textContent).toContain("Secret achievement");
    click("[data-achievement-group='mastery.review']");
    expect(host.textContent).not.toContain("Not So Fast");
    expect(host.querySelector("[data-secret]")).toBeNull();
    click("[data-achievement-category='secrets']");
    expect(host.textContent).not.toContain("Up Up Down Down");
    act(() => { get("[data-secret] button").click(); });
    const window = document.querySelector("[data-achievement-detail='secret-achievement']");
    expect(window).not.toBeNull();
    expect(window?.querySelector("[data-achievement-detail-points]")).toBeNull();
    expect(document.body.textContent).not.toContain("Up Up Down Down");
    expect(document.body.textContent).not.toContain("Not So Fast");
  });

  it("shows a checklist for an achievement whose steps the server sent", () => {
    mount();
    click("[data-achievement-rail-toggle]");
    click("[data-achievement-category='power']");
    click("[data-achievement-group='power.computer']");
    const row = get("[data-achievement='great-power']");
    expect(row.querySelector("[role=progressbar]")).toBeNull();
    expect(row.textContent).toContain("Full access granted");
    expect(row.textContent).toContain("Full access brought back to Ask for approval");
  });
});
