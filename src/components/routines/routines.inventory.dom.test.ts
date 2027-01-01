// @vitest-environment happy-dom
// Routines inside My profile (#6181, lot L7 of #6129): no action lost. Every
// row of the inventory's table for Routines (what today's page offers) is
// found where the approved mock-up (version 12) puts it: the title row's
// "+ New routine", the toolbar (List, Calendar, Run logs with its badge; the
// search; the "⋯"), the List (away notice, figures, groups, rows and their
// "⋯", scheduled calls) and the Run logs (a run opens in place with its views
// and actions), and Calendar. Webhooks and a routine's own page use their existing entry points. The page is the real one,
// in the real frame, on the real reducer.
import { act, createElement, useMemo, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRoutineScopePrefsForTests } from "@/lib/routine-scope-prefs";
import { setLocale } from "@/lib/i18n";
import { profileHashTarget } from "@/lib/profile-views";
import { dayLabel } from "@/lib/transcript-derivations";
import type { Routine, RoutineRun } from "@/lib/routines";
import type { Action, AppState, Bot } from "@/state/store";

const calendarAvailability = vi.hoisted(() => ({ enabled: undefined as boolean | undefined }));
vi.mock("@/lib/routines-calendar-availability", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/routines-calendar-availability")>();
  return { get ROUTINES_CALENDAR_ENABLED() { return calendarAvailability.enabled ?? original.ROUTINES_CALENDAR_ENABLED; } };
});

vi.mock("@/state/older-routine-runs", () => ({
  useRoutineRunsFrom: () => {},
  useRoutineTrendRuns: () => "ready",
  useRoutineRunsCover: () => true,
}));
vi.mock("@/lib/limit-resets", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/limit-resets")>();
  return {
    ...original,
    useEngineLimits: () => [{ engine: "engine-one", name: "Engine One", usedPercent: 94, resetsAt: Date.now() + 3 * 3_600_000, blocked: false }],
    nearLimitEngines: (engines: unknown[]) => engines,
    dueBeforeReset: (routines: unknown[]) => routines.slice(0, 1),
    limitLine: () => "Engine One: 94% used",
  };
});

const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { ConfirmProvider } = await import("../ConfirmProvider");
const { RoutinesPage } = await import("../lazy-screens");
const { MyProfileHost } = await import("../my-profile/MyProfileHost");
await RoutinesPage.preload();

const NOW = new Date(2026, 10, 17, 12).getTime();
const H = 3_600_000;
const bots = [{ id: "ada", name: "Ada" }, { id: "nimbus", name: "Nimbus" }].map((bot) => ({
  ...bot, threadId: `${bot.id}-thread`, title: "", description: "", color: "blue", notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "engine-one", model: "m" },
})) as unknown as Bot[];
const routine = (id: string, name: string, extra: Partial<Routine> = {}) => ({
  id, name, prompt: "Summarize.", target: "bot", botId: "ada", runOn: "maus", enabled: true, canEdit: true, canRun: true, durationMinutes: 30, createdAt: 1, updatedAt: 1,
  schedule: { type: "daily", time: "08:00", weekdays: [1, 2, 3, 4, 5] }, nextRunAt: NOW + 26 * H, ...extra,
}) as Routine;
const routines = [
  routine("r1", "Morning brief", { folder: "Reports", nextRunAt: NOW + H }),
  routine("r2", "Midday check"),
  routine("r3", "[Dev] Backup report", { botId: "nimbus", nextRunAt: NOW + 90 * H }),
  routine("r4", "Research digest", { enabled: false, nextRunAt: null, awaySkips: { count: 2, firstAt: NOW - 30 * H, lastAt: NOW - 6 * H, reportedAt: NOW - H } }),
  routine("r5", "Team goal", { target: "room-goal", groupId: "room1" }),
];
const run = (id: string, routineId: string, status: RoutineRun["status"], hoursAgo: number, extra: Partial<RoutineRun> = {}) => {
  const of = routines.find((candidate) => candidate.id === routineId)!;
  return { id, routineId, routineName: of.name, botId: of.botId, target: of.target, runOn: "maus", manual: false, scheduledFor: NOW - hoursAgo * H, createdAt: NOW - hoursAgo * H, startedAt: NOW - hoursAgo * H,
    ...(["queued", "running", "waiting"].includes(status) ? {} : { finishedAt: NOW - hoursAgo * H + 120_000 }), status, ...(status === "failed" ? { error: "The share refused the read." } : { output: "Done." }), ...extra } as RoutineRun;
};
const runs = [
  run("x1", "r1", "completed", 0.5, { cost: 0.02 }),
  run("x2", "r2", "running", 0.05),
  run("x3", "r3", "failed", 2, { autoPaused: { failures: 3 } }),
  run("x4", "r5", "completed", 3, { groupId: "room1" }),
  run("x5", "r1", "completed", 50),
];
const calls = [{ id: "c1", name: "Team stand-up", description: "", botIds: ["ada", "nimbus"], schedule: { type: "daily", time: "10:00", weekdays: [2] }, durationMinutes: 30, attachments: [], nextRunAt: NOW + 30 * H, createdAt: 1, updatedAt: 1 }];

const start = (extra: Partial<AppState> = {}): AppState => ({
  ...initialState, connected: true, hydrated: true, bots, routines, routineRuns: runs, routineFolders: { ada: ["Reports", "Clients"] }, routinesLoadState: "ready",
  groups: [{ id: "room1", name: "Research room", botIds: ["ada", "nimbus"] }] as unknown as AppState["groups"],
  config: { ...initialState.config, features: { skillAuthoring: true }, profile: { name: "Sam Rivera" }, viewer: { principalId: "pr_viewer", profileManagedBy: "perspicax", role: "admin" } } as unknown as AppState["config"],
  ...extra,
});

let host: HTMLDivElement;
let root: Root;
let state: AppState;
/** What the server answers for the scope: the same routines and runs the store holds. */
let served: { routines: Routine[]; runs: RoutineRun[] } = { routines, runs };
/** What the single-run read answers as a run's whole report, by run id. */
let wholeReports: Record<string, string> = {};
/** The runs the page read one by one, for their whole report. */
const readOneByOne: string[] = [];
let mounts = 0;
const sent: Action[] = [];
const closed = vi.fn();
const rooms: string[] = [];

function Harness({ first }: { first: AppState }) {
  const [current, apply] = useReducer((before: AppState, action: Action) => { try { return reducer(before, action); } catch { return before; } }, first);
  state = current;
  const value = useMemo(() => ({ state: current, dispatch: (action: Action) => { sent.push(action); apply(action); }, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [current]);
  const onOpenRoom = (id: string) => { rooms.push(id); };
  return createElement(BotEditorStore, {
    value: value as never,
    children: createElement(ConfirmProvider, null, createElement(MyProfileHost, { organization: true, onRoutinesBack: closed, onOpenRoom })),
  });
}

const settle = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
async function mount(view: "routines" | "routines-logs" | "routines-calendar" | "routines-webhooks" | "routine-detail" = "routines", extra: Partial<AppState> = {}) {
  const first = start(extra);
  const action: Action = { type: "showProfile", view, ...(view === "routine-detail" ? { routineId: "r1" } : {}) };
  await mountState(reducer(first, action));
}
async function mountState(first: AppState) {
  served = { routines: first.routines, runs: first.routineRuns };
  // A fresh page each time: a second mount in one test starts over.
  await act(async () => { root.render(createElement(Harness, { key: ++mounts, first })); });
  await settle();
  await settle();
}
const find = <E extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<E>(selector);
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const click = async (selector: string) => {
  const target = find(selector);
  if (!target) throw new Error(`nothing to press at ${selector}`);
  await act(async () => { target.click(); });
  await settle();
};
const choose = async (selector: string, value: string) => {
  const select = find<HTMLSelectElement>(selector)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const type = async (selector: string, value: string) => {
  const input = find<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};
const options = (selector: string) => [...(find<HTMLSelectElement>(selector)?.options ?? [])].map((option) => option.value);
const view = () => find("[data-my-profile]")?.getAttribute("data-my-profile-view");
/** A key pressed while the focus is in the frame, as Escape or Cmd+[ on the page. */
const press = async (init: KeyboardEventInit) => {
  await act(async () => { find("[data-profile-frame]")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
  await settle();
};
const names = () => all("[data-routine-row] [data-card-row-open] > span:first-child").map((node) => node.textContent);

beforeEach(() => {
  calendarAvailability.enabled = undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  setLocale("en");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  // Saved scope choices also live in module memory, which clearing storage leaves alone.
  resetRoutineScopePrefsForTests();
  localStorage.setItem("sagax.interfaceMode.v1", "advanced");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
    // Returning to the profile can ask for features this fixture's server does not have.
    if (/\/api\/me\/(achievements|profile-summary)$/.test(url)) return new Response(null, { status: 404 });
    const oneRun = /\/api\/routines\?run=([^&]+)/.exec(url)?.[1];
    if (oneRun) readOneByOne.push(oneRun);
    const body = oneRun ? { runs: served.runs.filter((entry) => entry.id === oneRun).map((entry) => ({ ...entry, ...(wholeReports[oneRun] ? { report: wholeReports[oneRun] } : {}) })) }
      : url.includes("/api/calendar-calls") ? { calls }
      : url.includes("/activity/item") ? { item: { id: "run:x", kind: "routine", botId: "ada", title: "Run", status: "finished", startedAt: NOW, updatedAt: NOW, steps: [], stepsTruncated: false, files: [], children: [], threadId: "run-thread" } }
      : url.includes("/api/routines") ? { ...served, triggerBotIds: ["ada"], folders: { ada: ["Reports", "Clients"] }, scope: "mine", allowed: { mine: true, team: true, all: true }, facets: { teams: [{ id: "t1", name: "Research" }], owners: [{ id: "pr_other", name: "Lee Park" }], botChoices: bots.map((bot) => ({ id: bot.id, name: bot.name })) } }
      : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  (window as unknown as { ogb?: unknown }).ogb = { routines: { wakeState: async () => ({ keepAwake: true, onBattery: false, hold: false }), keepAwake: async (next: boolean) => ({ keepAwake: next, onBattery: false, hold: false }) } };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  sent.length = 0;
  rooms.length = 0;
  wholeReports = {};
  readOneByOne.length = 0;
  closed.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as unknown as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Routines in My profile: the frame and the title row", () => {
  it("draws in the shared frame, once: the frame's bar, no bar of the host, no close of the page's own", async () => {
    await mount();
    expect(find("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("routines");
    expect(find("[data-my-profile-bar]")).toBeNull();
    expect(find('[data-page-header][data-page-look="profile"] h1')?.textContent).toBe("Routines");
    expect(find("[data-automations-close]")).toBeNull();
  });

  it("Close: the frame's round close does what the page's own did (the way back Routines was given)", async () => {
    await mount();
    await click("[data-profile-frame-close]");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("New routine: Scheduled task, Scheduled call and Webhook under the one primary action", async () => {
    await mount();
    expect(find("[data-page-actions] [data-automations-create]")?.textContent).toBe("New routine");
    expect(all("[data-routines-new] [data-routine-new]").map((item) => item.getAttribute("data-routine-new"))).toEqual(["task", "call", "webhook"]);
    await click('[data-routine-new="task"]');
    expect(find("[data-automations-create]")?.getAttribute("aria-expanded")).toBe("true");
    await click('[data-routine-new="webhook"]');
    expect(view()).toBe("routines-webhooks");
  });

  it("says how many runs are in flight on the subtitle line", async () => {
    await mount();
    expect(find("[data-page-subtitle] [data-automations-running]")?.textContent).toContain("1 running");
  });
});

describe("Routines in My profile: the toolbar", () => {
  function expectListWithoutCalendar() {
    expect(all("[data-routines-tabs] [data-page-tab]").map((tab) => tab.getAttribute("data-page-tab"))).toEqual(["list", "logs"]);
    expect(find('[data-page-tab="list"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(find('[data-routines-body="list"]')).not.toBeNull();
    expect(find('[data-routines-body="calendar"], [data-calendar-upcoming]')).toBeNull();
    expect(view()).toBe("routines");
  }

  it("falls back to List when the remembered view was Calendar", async () => {
    await mountState(start({
      activeView: "routines",
      profileView: { view: "routines-calendar", nonce: 1 },
      routinesFocus: { section: "schedule", view: "calendar", nonce: 1 },
    }));

    expectListWithoutCalendar();
    await click('[data-page-tab="logs"]');
    expect(view()).toBe("routines-logs");
  });

  it("opens Calendar from the saved Customize choice and returns to List when hidden", async () => {
    const key = "sagax.routineCalendarView.v1";
    localStorage.setItem(key, "on");
    await mount();
    await click('[data-page-tab="calendar"]');
    expect(view()).toBe("routines-calendar");
    expect(find('[data-routines-body="calendar"]')).not.toBeNull();
    await act(async () => {
      localStorage.setItem(key, "off");
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
    await settle();
    expectListWithoutCalendar();
  });

  it("opens a legacy Calendar link on List", async () => {
    const target = profileHashTarget("#profile/routines-calendar");
    expect(target).toEqual({ view: "routines-calendar" });
    await mountState(reducer(start(), { type: "showProfile", ...target }));

    expectListWithoutCalendar();
    expect(state.profileView.view).toBe("routines");
  });

  it("List, Calendar and Run logs are the segment; each one is a view of the profile", async () => {
    calendarAvailability.enabled = true;
    await mount();
    expect(all("[data-page-toolbar] [data-page-tab]").map((tab) => tab.getAttribute("data-page-tab"))).toEqual(["list", "calendar", "logs"]);
    await click('[data-page-tab="logs"]');
    expect(view()).toBe("routines-logs");
    expect(find("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("routines-logs");
    await click('[data-page-tab="list"]');
    expect(view()).toBe("routines");
    await click('[data-page-tab="calendar"]');
    expect(view()).toBe("routines-calendar");
  });

  it("omits the Webhooks segment in the calendar and routes back to List", async () => {
    calendarAvailability.enabled = true;
    await mount("routines-calendar");
    expect(view()).toBe("routines-calendar");
    expect(all("[data-routines-tabs] [data-page-tab]").map((tab) => tab.getAttribute("data-page-tab"))).toEqual(["list", "calendar", "logs"]);

    await click('[data-page-tab="list"]');
    expect(view()).toBe("routines");
    expect(find("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("routines");
  });

  it("the problem runs badge sits on Run logs and opens them on the problems", async () => {
    await mount();
    expect(find('[data-page-tab="logs"] [data-page-tab-badge]')?.textContent).toBe("1");
    await click("[data-page-tab-badge]");
    expect(view()).toBe("routines-logs");
    expect(find<HTMLSelectElement>("[data-logs-status]")?.value).toBe("problems");
  });

  it("opens only problem runs from the badge in the calendar", async () => {
    calendarAvailability.enabled = true;
    await mount("routines-calendar");
    expect(find('[data-page-tab="logs"] [data-page-tab-badge]')?.textContent).toBe("1");
    const actionsBeforePress = sent.length;
    await click('[data-page-tab="logs"] [data-page-tab-badge]');

    expect(view()).toBe("routines-logs");
    expect(find<HTMLSelectElement>("[data-logs-status]")?.value).toBe("problems");
    expect(all("[data-run-log-row]").map((row) => row.getAttribute("data-run-log-row"))).toEqual(["x3"]);
    expect(sent.slice(actionsBeforePress).filter((action) => action.type === "showProfile" || action.type === "showRoutines")).toEqual([
      { type: "showRoutines", section: "logs", runStatus: "problems" },
    ]);
  });

  it("Search narrows the list", async () => {
    await mount();
    await type("[data-page-toolbar] [data-routines-search]", "midday");
    expect(names()).toEqual(["Midday check"]);
    await type("[data-routines-search]", "nothing like it");
    expect(find("[data-page-empty]")?.textContent).toContain("No routine matches.");
  });

  it("the more menu holds the filters (Paused included), Group by, Figures for and Clear filters", async () => {
    await mount();
    const menu = "[data-page-toolbar] [data-automations-menu]";
    expect(options(`${menu} [data-routine-scope-select]`)).toEqual(["mine", "team", "all"]);
    expect(options(`${menu} [data-routine-filter="owner"]`)).toContain("pr_viewer");
    expect(options(`${menu} [data-routine-filter="status"]`)).toEqual(["", "active", "paused", "failing"]);
    expect(options(`${menu} [data-routine-filter="bot"]`)).toEqual(["all", "ada", "nimbus"]);
    expect(options(`${menu} [data-routines-group-by]`)).toEqual(["next", "bot", "folder", "none"]);
    expect(options(`${menu} [data-routines-period]`)).toEqual(["day", "week", "month"]);
    expect(find(`${menu} [data-routine-filter-reset]`)).toBeNull();
    await choose('[data-routine-filter="status"]', "paused");
    expect(names()).toEqual(["Research digest"]);
    await choose('[data-routine-filter="bot"]', "nimbus");
    expect(find(`${menu} [data-routine-filter-reset]`)?.textContent).toBe("Clear filters");
    await click("[data-routine-filter-reset]");
    expect(names()).toHaveLength(5);
    // a wider scope adds Team
    await choose("[data-routine-scope-select]", "team");
    expect(options(`${menu} [data-routine-filter="team"]`)).toEqual(["", "t1"]);
  });

  it("shows active bot work even on battery in the existing switch", async () => {
    const bridge = window.ogb!.routines!;
    vi.spyOn(bridge, "wakeState").mockResolvedValue({
      hold: true, keepAwake: true, onBattery: true, reason: "working", at: null,
    });
    await mount();
    const row = find("[data-routine-wake]");
    expect(row?.textContent).toContain("A bot is working on this computer");
    expect(row?.querySelector('[role="switch"]')?.getAttribute("aria-label")).toContain("bots and routines");
  });

  it("the more menu holds Webhooks, the folders (Sort by prefix included), Move to after reset and the keep-awake switch", async () => {
    await mount();
    const menu = "[data-automations-menu]";
    expect(all(`${menu} [data-routine-folder-entry]`).map((entry) => entry.getAttribute("data-routine-folder-entry"))).toEqual(["new", "rename", "delete", "sort"]);
    expect(find(`${menu} [data-limit-move="engine-one"]`)?.textContent).toContain("Move to after reset");
    expect(find(`${menu} [data-routine-wake] [role="switch"]`)?.getAttribute("aria-checked")).toBe("true");
    await click("[data-routines-webhooks]");
    expect(view()).toBe("routines-webhooks");
  });

  it("a folder entry asks which folder, then acts on it; Group by regroups the list", async () => {
    await mount();
    await click('[data-routine-folder-entry="rename"]');
    expect(all("[data-routine-folder-pick]").map((row) => row.textContent)).toEqual(["Reports", "Clients"]);
    await click('[data-routine-folder-pick="Reports"]');
    expect(find<HTMLInputElement>('[data-routine-folder-step="rename-name"] input')?.value).toBe("Reports");
    await mount();
    await click('[data-routine-folder-entry="new"]');
    expect(all("[data-routine-folder-bot]").map((row) => row.textContent)).toEqual(["Ada", "Nimbus"]);
    await mount();
    await choose("[data-routines-group-by]", "folder");
    expect(all("[data-routine-group-header]").map((band) => band.getAttribute("data-routine-group-header"))).toEqual(["Reports", "Clients", "No folder"]);
    await choose("[data-routines-group-by]", "bot");
    expect(all("[data-routine-group-header]").map((band) => band.getAttribute("data-routine-group-header"))).toEqual(["Ada", "Nimbus"]);
    await choose("[data-routines-group-by]", "none");
    expect(all("[data-routines-group]").map((group) => group.getAttribute("data-routines-group"))).toEqual(["all"]);
  });
});

describe("Routines in My profile: the List", () => {
  it("the away notice keeps Run now and Got it", async () => {
    await mount();
    const notice = find("[data-routines-body] [data-routines-away]")!;
    expect(notice.textContent).toContain("Routines paused while you were away");
    expect(notice.textContent).toContain("Research digest");
    expect(notice.querySelector("[data-routine-away-run]")?.textContent).toBe("Run now");
    expect(notice.querySelector("[data-routine-away-seen]")?.textContent).toBe("Got it");
  });

  it("three figures for the period, and View opens the Run logs on the failed runs of that period", async () => {
    await mount();
    expect(find('[data-routines-figure="total"]')?.textContent).toContain("Runs, last 7 days");
    expect(find('[data-routines-figure="total"] strong')?.textContent).toBe("4");
    expect(find('[data-routines-figure="rate"]')?.textContent).toContain("75%");
    expect(find('[data-routines-figure="rate"]')?.textContent).toContain("3 of 4 runs");
    expect(find('[data-routines-figure="failed"] strong')?.textContent).toBe("1");
    await choose("[data-routines-period]", "day");
    expect(find('[data-routines-figure="total"]')?.textContent).toContain("Runs, last 24 hours");
    await click("[data-routines-failed-runs]");
    expect(view()).toBe("routines-logs");
    expect(find<HTMLSelectElement>("[data-logs-status]")?.value).toBe("problems");
    expect(find<HTMLSelectElement>("[data-logs-period]")?.value).toBe("day");
  });

  it("groups by next run: Today and Later, each with its count", async () => {
    await mount();
    expect(all("[data-routines-group]").map((group) => group.getAttribute("data-routines-group"))).toEqual(["today", "later"]);
    expect(find('[data-routines-group="today"] h2')?.textContent).toMatch(/^Today/);
    expect(find('[data-routines-group="later"] h2')?.textContent).toMatch(/^Later/);
    expect(all('[data-routines-group="today"] [data-routine-row]').map((row) => row.getAttribute("data-routine-id")).sort()).toEqual(["r1", "r2", "r3", "r5"]);
    expect(all('[data-routines-group="later"] [data-routine-row]').map((row) => row.getAttribute("data-routine-id"))).toEqual(["r4"]);
  });

  it("keeps queued and approval-waiting routines under Today after the schedule advances", async () => {
    const tomorrow = new Date(NOW);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const currentRuns = [
      run("queued", "r1", "queued", 0, { startedAt: undefined }),
      run("approval", "r2", "waiting", 30, { attention: "Waiting for approval" }),
      run("completed", "r3", "completed", 0, { finishedAt: NOW }),
      run("failed", "r4", "failed", 0, { finishedAt: NOW }),
      run("old-failure", "r5", "failed", 30),
    ];
    await mount("routines", {
      routines: routines.map((entry) => ({ ...entry, enabled: true, nextRunAt: tomorrow.getTime() })),
      routineRuns: currentRuns,
    });

    expect(find("[data-automations-running]")?.textContent).toContain("2 running");
    expect(all('[data-routines-group="today"] [data-routine-row]').map((row) => row.dataset.routineId).sort()).toEqual(["r1", "r2", "r3", "r4"]);
    expect(all('[data-routines-group="later"] [data-routine-row]').map((row) => row.dataset.routineId)).toEqual(["r5"]);
  });

  it("a row says its schedule, bot and folder, its last runs, what it is doing and its next run", async () => {
    await mount();
    const row = find('[data-routine-id="r1"]')!;
    expect(row.querySelector("[data-bot-profile-state]")?.textContent).toMatch(/8:00.*· Ada · Reports$/);
    expect(row.querySelectorAll("[data-trend-mark]")).toHaveLength(7);
    expect(row.querySelector("[data-routine-next]")).not.toBeNull();
    expect(find('[data-routine-id="r2"] [data-routine-activity]')?.getAttribute("data-routine-activity")).toBe("running");
    expect(find('[data-routine-id="r3"] [data-routine-activity]')?.textContent).toBe("1 failing");
    expect(find('[data-routine-id="r4"] [data-routine-state]')?.textContent).toBe("Paused");
  });

  it("every item of a row's menu is under its own more button", async () => {
    await mount();
    const items = async (id: string) => {
      await click(`[data-routine-id="${id}"] [data-routine-row-more]`);
      const found = all('[data-anchored-menu] [role="menuitem"]').map((item) => item.getAttribute("data-routine-action"));
      await click(`[data-routine-id="${id}"] [data-routine-row-more]`);
      return found;
    };
    expect(await items("r1")).toEqual(["run-now", "pause", "rename", "open", "view-runs", "move-Clients", "move-out", "duplicate", "delete"]);
    expect(await items("r2")).toEqual(["stop", "pause", "rename", "open", "view-runs", "move-Reports", "move-Clients", "duplicate", "delete"]);
    expect((await items("r4")).slice(0, 2)).toEqual(["run-now", "resume"]);
    expect(await items("r5")).toContain("open-room");
  });

  it("the row menu acts: View runs opens the log on that routine, Rename edits in place, Duplicate opens the editor", async () => {
    await mount();
    await click('[data-routine-id="r1"] [data-routine-row-more]');
    await click('[data-anchored-menu] [data-routine-action="view-runs"]');
    expect(view()).toBe("routines-logs");
    expect(all("[data-run-log-row]").map((row) => row.getAttribute("data-run-log-row"))).toEqual(["x1", "x5"]);
    expect(find<HTMLSelectElement>("[data-logs-routine]")?.value).toBe("r1");
    await mount();
    await click('[data-routine-id="r2"] [data-routine-row-more]');
    await click('[data-anchored-menu] [data-routine-action="rename"]');
    expect(find<HTMLInputElement>('[data-routine-id="r2"] [data-routine-name-input] input')?.value).toBe("Midday check");
    await mount();
    await click('[data-routine-id="r2"] [data-routine-row-more]');
    await click('[data-anchored-menu] [data-routine-action="duplicate"]');
    expect(find("[data-calendar-editor-panel]")).not.toBeNull();
    await mount();
    await click('[data-routine-id="r5"] [data-routine-row-more]');
    await click('[data-anchored-menu] [data-routine-action="open-room"]');
    expect(rooms).toEqual(["room1"]);
  });

  it("a click on the name opens the routine, F2 renames, a right click opens the same menu, a trend mark opens its run in the chat", async () => {
    await mount();
    await click('[data-routine-id="r1"] [data-card-row-open]');
    expect(find("[data-routine-profile-detail]")).toBeNull();
    expect(view()).toBe("routines");
    expect(state).toMatchObject({ settingsOpen: true, selectedId: "ada", botActivityTarget: { botId: "ada", itemId: "routine:r1" } });
    await mount();
    await click('[data-routine-id="r5"] [data-card-row-open]');
    expect(view()).toBe("routines");
    expect(state).toMatchObject({ settingsOpen: true, selectedId: "room1", botActivityTarget: { botId: "ada", itemId: "routine:r5" } });
    await mount();
    await act(async () => { find('[data-routine-id="r1"] [data-card-row-open]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true })); });
    expect(find('[data-routine-id="r1"] [data-routine-name-input]')).not.toBeNull();
    await mount();
    await act(async () => { find('[data-routine-id="r2"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); });
    expect(all('[data-routine-folder-menu="row"] [role="menuitem"]').map((item) => item.getAttribute("data-routine-action"))).toContain("delete");
    await mount();
    await click('[data-routine-id="r1"] [data-trend-run]');
    expect(sent.some((action) => action.type === "openRoutineRunWindow")).toBe(true);
  });

  it("Escape closes the side panel and stays on Routines, then leaves for My profile", async () => {
    await mount();
    await click('[data-routine-id="r1"] [data-card-row-open]');
    expect(find("[data-routine-profile-detail]")).toBeNull();
    expect(view()).toBe("routines");
    expect(state.settingsOpen).toBe(true);
    await press({ key: "Escape" });
    expect(state.settingsOpen).toBe(false);
    expect(view()).toBe("routines");
    await press({ key: "Escape" });
    expect(view()).toBe("profile");
  });

  describe.each(["Escape", "Cmd+["])("%s", (shortcut) => {
    it.each(["new", "duplicate"])("closes the %s editor beside the List before leaving the view", async (mode) => {
      await mount();
      if (mode === "new") {
        await click('[data-routine-new="task"]');
        await click('[data-quick-create] button[title="Choose repeating schedules and other options"]');
      } else {
        await click('[data-routine-id="r2"] [data-routine-row-more]');
        await click('[data-anchored-menu] [data-routine-action="duplicate"]');
      }
      expect(find("[data-calendar-editor-panel]")).not.toBeNull();

      Object.assign(window.ogb!, { platform: "darwin" });
      const key = shortcut === "Escape" ? { key: "Escape" } : { key: "[", metaKey: true };
      await press(key);
      expect(view()).toBe("routines");
      expect(find("[data-calendar-editor-panel]")).toBeNull();
      await press(key);
      expect(view()).toBe("profile");
    });
  });

  it("the scheduled calls keep their card; a call opens its details", async () => {
    await mount();
    expect(find("[data-routines-calls] h3")?.textContent).toBe("Scheduled calls");
    await click("[data-routines-calls] [data-card-row-open]");
    expect(find('[data-event-details="call"]')).not.toBeNull();
  });

  it("empty: No schedules yet, with New routine", async () => {
    await mount("routines", { routines: [], routineRuns: [] });
    expect(find("[data-page-empty]")?.textContent).toContain("No schedules yet.");
    expect(find("[data-page-empty] [data-routines-empty-new]")?.textContent).toBe("New routine");
  });
});

describe("Routines in My profile: the Calendar", () => {
  beforeEach(() => { calendarAvailability.enabled = true; });

  it("shows the date controls, time zone and reset in the grid; the mini month changes the range", async () => {
    await mount("routines-calendar");
    expect(find('[data-page-tab="calendar"]')?.getAttribute("aria-pressed")).toBe("true");
    const range = () => find("[data-automations-range]")?.textContent;
    const initial = range();
    expect(find("[data-calendar-zone]")?.textContent).toContain("GMT");
    expect(find("[role=grid] [data-limit-marker]")).not.toBeNull();
    await click('button[aria-label="Previous dates"]');
    expect(range()).not.toBe(initial);
    await click('button[aria-label="Next dates"]');
    expect(range()).toBe(initial);
    await click('[data-calendar-upcoming] button[aria-pressed="false"]');
    expect(range()).not.toBe(initial);
    const today = all("[data-routines-toolbar] button").find((button) => button.textContent === "Today")!;
    await act(async () => today.click());
    expect(range()).toBe(initial);
  });

  it("keeps Show, Bot, whose routines, Clear filters, Upcoming, limit moves and keep awake in the menu", async () => {
    await mount("routines-calendar");
    expect(options("[data-calendar-range]")).toEqual(["7", "3", "1"]);
    expect(find("[data-routine-filter=bot]")).not.toBeNull();
    expect(find("[data-routine-scope-select]")).not.toBeNull();
    await choose("[data-calendar-range]", "3");
    expect(all("[role=gridcell]")).toHaveLength(3);
    await choose("[data-calendar-range]", "1");
    expect(all("[role=gridcell]")).toHaveLength(1);
    await choose("[data-routine-filter=bot]", "nimbus");
    await click("[data-routine-filter-reset]");
    expect(find<HTMLSelectElement>("[data-routine-filter=bot]")?.value).toBe("all");
    expect(find("[data-routine-wake] [role=switch]")).not.toBeNull();
    expect(find("[data-automations-menu]")?.textContent).toContain("Move to after reset");
    await click("[data-calendar-toggle-upcoming]");
    expect(find("[data-calendar-upcoming]")).toBeNull();
    await click("[data-calendar-toggle-upcoming]");
    expect(find("[data-calendar-upcoming] [data-calendar-drag-hint]")).not.toBeNull();
  });

  it("names another person's routine in ink on a profile day card (#6358)", async () => {
    const owned = routine("r-other", "Lee's digest", { owner: { id: "pr_other", name: "Lee Park" }, durationMinutes: 60, nextRunAt: NOW + H });
    await mount("routines-calendar", { routines: [...routines, owned] });
    await choose("[data-calendar-range]", "1");
    const badge = find("[data-routine-owner='pr_other']");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain("Lee Park");
    expect(badge?.className).toContain("text-ink-secondary");
    expect(badge?.className).not.toContain("text-white");
  });

  it("opens calls from the grid and the day list and closes the details before leaving the frame", async () => {
    await mount("routines-calendar");
    for (const selector of ["[role=grid] [data-event-card]", "[data-calendar-agenda] [data-card-row-open]"]) {
      const call = all(selector).find((entry) => entry.textContent?.includes("Team stand-up"))!;
      await act(async () => call.click());
      expect(find('[data-event-details="call"]')?.textContent).toContain("Join group");
      await press({ key: "Escape" });
      expect(find('[data-event-details="call"]')).toBeNull();
      expect(view()).toBe("routines-calendar");
    }
    await click("[data-routine-new=task]");
    expect(find("[data-quick-create]")).not.toBeNull();
  });
});

describe("Routines in My profile: the Run logs", () => {
  it("the more menu holds the filters, Mark all as read and Clear logs; the search is the toolbar's", async () => {
    await mount("routines-logs");
    expect(find("[data-page-toolbar] [data-logs-search]")?.getAttribute("placeholder")).toBe("Search run logs");
    const menu = "[data-page-toolbar] [data-logs-menu]";
    expect(options(`${menu} [data-logs-status]`)).toEqual(["all", "problems", "queued", "running", "waiting", "completed", "failed", "blocked", "missed", "nothing_to_report", "cancelled"]);
    expect(options(`${menu} [data-logs-routine]`)).toEqual(["", "r3", "r2", "r1", "r5"]);
    expect(options(`${menu} [data-routine-filter="bot"]`)).toEqual(["all", "ada", "nimbus"]);
    expect(options(`${menu} [data-logs-period]`)).toEqual(["all", "day", "week", "month"]);
    expect(options(`${menu} [data-routine-scope-select]`)).toEqual(["mine", "team", "all"]);
    await click("[data-logs-mark-all]");
    expect(sent.some((action) => action.type === "markAllRoutineRunsSeen")).toBe(true);
    await click("[data-logs-clear]");
    expect(document.body.textContent).toContain("Clear run logs?");
  });

  it("lists the runs by day; a run in flight keeps Stop on its row", async () => {
    await mount("routines-logs");
    // newest day first, each day once, in the app's words (Today, Yesterday, then a date)
    const days = [...new Set(runs.map((entry) => dayLabel(entry.scheduledFor)))];
    expect(days.length).toBeGreaterThan(1);
    expect(all("[data-run-logs-day] h2").map((heading) => heading.firstChild?.textContent)).toEqual(days);
    expect(all("[data-run-log-row]")).toHaveLength(5);
    expect(find('[data-run-log-row="x3"] [data-run-unread]')?.textContent).toBe("new");
    await click('[data-run-log-row="x2"] [data-run-stop]');
    expect(sent).toContainEqual({ type: "cancelRoutineRun", runId: "x2" });
  });

  it("a run opens in place with its views and its actions; Continue goes to the chat", async () => {
    await mount("routines-logs");
    await click('[data-run-log-row="x1"] [data-card-row-open]');
    expect(find('[data-run-log-row="x1"] [data-card-row-open]')?.getAttribute("aria-expanded")).toBe("true");
    const detail = '[data-run-log-detail="x1"]';
    expect(all(`${detail} [data-run-view]`).map((tab) => tab.getAttribute("data-run-view"))).toEqual(["result", "steps", "conversation", "configuration"]);
    expect(find(`${detail} [data-run-result]`)?.textContent).toContain("Done.");
    expect(find(`${detail} [data-run-again] button`)?.textContent).toBe("Run again");
    expect(find(`${detail} [data-run-continue]`)?.textContent).toBe("Continue in the conversation");
    expect(find(`${detail} [data-run-open-routine]`)?.textContent).toBe("Routine");
    expect(find(`${detail} [data-routine-check]`)?.textContent).toBe("Check routine");
    await click(`${detail} [data-run-view="steps"]`);
    expect(find(`${detail} [data-run-view-panel="steps"]`)).not.toBeNull();
    await click(`${detail} [data-run-view="configuration"]`);
    expect(find(`${detail} [data-run-view-panel="configuration"]`)).not.toBeNull();
    await click(`${detail} [data-run-open-routine]`);
    expect(find("[data-routine-profile-detail]")).toBeNull();
    expect(view()).toBe("routines-logs");
    expect(state).toMatchObject({ settingsOpen: true, selectedId: "ada", botActivityTarget: { botId: "ada", itemId: "routine:r1" } });
    await mount("routines-logs");
    await click('[data-run-log-row="x1"] [data-card-row-open]');
    await click(`${detail} [data-run-continue]`);
    expect(state.activeView).toBe("chat");
    expect(state.selectedId).toBe("ada");
  });

  it("a run opened in place shows its whole report, where its record keeps only the first 2,000 characters", async () => {
    const kept = "One line of the morning report. ".repeat(80).slice(0, 2_000);
    const whole = `${kept}\n\nThe rest of the report, past what the record keeps.\n\nLast line: nothing else to flag.`;
    wholeReports = { long: whole };
    await mount("routines-logs", { routineRuns: [run("long", "r1", "completed", 1, { output: kept })] });
    await click('[data-run-log-row="long"] [data-card-row-open]');
    await settle();
    const result = find('[data-run-log-detail="long"] [data-run-result]')?.textContent ?? "";
    expect(result).toContain("One line of the morning report.");
    expect(result).toContain("Last line: nothing else to flag.");
    // asked once, and never for a short report, which is whole already
    await mount("routines-logs");
    await click('[data-run-log-row="x1"] [data-card-row-open]');
    await settle();
    expect(readOneByOne).toEqual(["long"]);
  });

  it("Escape and Cmd+[ close the run opened in place first, then leave the view", async () => {
    await mount("routines-logs");
    await click('[data-run-log-row="x1"] [data-card-row-open]');
    expect(find('[data-run-log-detail="x1"]')).not.toBeNull();
    await press({ key: "Escape" });
    expect(find('[data-run-log-detail="x1"]')).toBeNull();
    expect(view()).toBe("routines-logs");
    await press({ key: "Escape" });
    expect(view()).toBe("profile");
    // the page stays mounted from the List to the Run logs, and so does its back step
    await mount("routines");
    await click('[data-page-tab="logs"]');
    await click('[data-run-log-row="x1"] [data-card-row-open]');
    await press({ key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true });
    expect(find('[data-run-log-detail="x1"]')).toBeNull();
    expect(view()).toBe("routines-logs");
  });

  it("the more menu's count includes an owner or a team that narrows the log", async () => {
    await mount("routines-logs");
    const count = () => find("[data-logs-menu] > summary")?.textContent ?? "";
    expect(count()).toBe("");
    await choose('[data-logs-menu] [data-routine-filter="owner"]', "pr_other");
    expect(count()).toBe("1");
    await choose("[data-logs-status]", "completed");
    expect(count()).toBe("2");
  });

  it("a failed run that paused its routine offers Resume; a team goal opens its group chat; opening marks a failure read", async () => {
    await mount("routines-logs", { routines: routines.map((entry) => entry.id === "r3" ? { ...entry, enabled: false } : entry) });
    await click('[data-run-log-row="x3"] [data-card-row-open]');
    expect(sent).toContainEqual({ type: "markRoutineRunSeen", runId: "x3" });
    expect(find('[data-run-log-detail="x3"] [data-run-error]')?.textContent).toContain("The share refused the read.");
    await click('[data-run-log-detail="x3"] [data-routine-resume]');
    expect(sent).toContainEqual({ type: "updateRoutine", routineId: "r3", patch: { enabled: true } });
    await click('[data-run-log-row="x4"] [data-card-row-open]');
    await click('[data-run-log-detail="x4"] [data-run-open-room]');
    expect(rooms).toEqual(["room1"]);
    expect(find('[data-run-log-detail="x4"] [data-run-continue]')).toBeNull();
  });

  it("Show all routines: the Routine field's first choice, and the empty state's button", async () => {
    await mount("routines-logs");
    await choose("[data-logs-routine]", "r2");
    await choose("[data-logs-status]", "failed");
    expect(find("[data-page-empty]")?.textContent).toContain("No runs match these filters.");
    await click("[data-logs-show-all]");
    expect(find<HTMLSelectElement>("[data-logs-routine]")?.value).toBe("");
    expect(all("[data-run-log-row]").map((row) => row.getAttribute("data-run-log-row"))).toEqual(["x3"]);
  });

  it("Show more runs at the bottom, and the first-run empty state", async () => {
    const many = Array.from({ length: 60 }, (_, index) => run(`m${index}`, "r1", "completed", 1 + index * 0.1));
    await mount("routines-logs", { routineRuns: many });
    expect(all("[data-run-log-row]")).toHaveLength(50);
    await click("[data-logs-more]");
    expect(all("[data-run-log-row]")).toHaveLength(60);
    await mount("routines-logs", { routineRuns: [] });
    expect(find("[data-page-empty]")?.textContent).toContain("No runs recorded yet.");
  });
});

describe("One routine in My profile", () => {
  it("an address of one routine stays on the list and opens the existing side panel", async () => {
    await mount("routine-detail");
    expect(find("[data-routine-profile-detail]")).toBeNull();
    expect(find("[data-routines-body='list']")).not.toBeNull();
    expect(view()).toBe("routines");
    expect(state).toMatchObject({
      settingsOpen: true,
      selectedId: "ada",
      botActivityTarget: { botId: "ada", itemId: "routine:r1" },
    });
  });

  it("a read-only routine still opens the same panel and stays on the list", async () => {
    await mount("routine-detail", { routines: routines.map((item) => item.id === "r1" ? { ...item, canEdit: false, canRun: true } : item) });
    expect(find("[data-routine-profile-detail]")).toBeNull();
    expect(view()).toBe("routines");
    expect(find("[data-routines-body='list']")).not.toBeNull();
    expect(state).toMatchObject({ settingsOpen: true, selectedId: "ada", botActivityTarget: { botId: "ada", itemId: "routine:r1" } });
  });
});

describe("Webhooks in My profile", () => {
  const filed: AppState["webhooks"] = ["Support", "Calendar"].map((name, index) => ({
    id: "hook-" + index, name, endpointId: "demo-" + index, botId: "ada", prompt: "Summarize.", runOn: "maus",
    enabled: true, deliveryCount: 0, createdAt: NOW, updatedAt: NOW, folder: "Reports",
    ...(index ? { source: { type: "calendar" as const, filters: {}, events: ["event.starting"] } } : {}),
  }));

  it("filters filed triggers by the bot selected on the page", async () => {
    await mount("routines", { webhooks: filed.map((hook, i) => i ? { ...hook, botId: "nimbus" } : hook),
      routineFolders: { ada: ["Reports"], nimbus: ["Reports"] } });
    await choose("[data-routines-group-by]", "folder");
    await choose('[data-routine-filter="bot"]', "ada");
    expect(all("[data-trigger-folder]").map(node => node.dataset.triggerFolder)).toEqual(["hook-0"]);
  });

  it("opens the selected app trigger from its folder", async () => {
    await mount("routines", { webhooks: filed });
    await choose("[data-routines-group-by]", "folder");
    await click('[data-filed-trigger="hook-1"] [data-card-row-open]');
    expect(view()).toBe("routines-webhooks");
    expect(find('[data-trigger-row="hook-1"] [data-trigger-folder]')).not.toBeNull();
    expect(find('[data-trigger-row="hook-0"] [data-trigger-folder]')).toBeNull();
  });

  it("keeps only the owner's filed triggers even without a routine", async () => {
    await mount("routines", { routines: [], webhooks: filed.map((hook, i) => i ? { ...hook, botId: "nimbus" } : hook),
      routineFolders: { ada: ["Reports"], nimbus: ["Reports"] } });
    await choose("[data-routines-group-by]", "folder");
    await choose('[data-routine-filter="owner"]', "pr_viewer");
    expect(all("[data-trigger-folder]").map(node => node.dataset.triggerFolder)).toEqual(["hook-0"]);
  });

  it("shows both trigger kinds alongside routines and collapses them together", async () => {
    await mount("routines", { webhooks: filed });
    await choose("[data-routines-group-by]", "folder");
    const block = '[data-routine-group-folder="Reports"]';
    expect(all(block + " [data-trigger-folder]")).toHaveLength(2);
    expect(find(block)?.textContent).toContain("Morning brief");
    await click(block + " [aria-expanded]");
    expect(all(block + " [data-trigger-folder]")).toHaveLength(0);
  });

  it("keeps trigger-only folders visible and respects the saved Customize choice", async () => {
    const block = '[data-routine-group-folder="Clients"]';
    const webhooks = filed.map(hook => ({ ...hook, folder: "Clients" }));
    await mount("routines", { webhooks, routines: [] });
    await choose("[data-routines-group-by]", "folder");
    expect(all(block + " [data-trigger-folder]")).toHaveLength(2);
    expect(find(block + " [data-routine-folder-empty]")).toBeNull();
    localStorage.setItem("sagax.triggerFolders.v1", "off");
    await mount("routines", { webhooks });
    await choose("[data-routines-group-by]", "folder");
    expect(find(block + " [data-trigger-folder]")).toBeNull();
    expect(find(block + " [data-routine-folder-empty]")).not.toBeNull();
  });

  const byFolder = async (extra: Partial<AppState> = {}) => {
    await mount("routines", { webhooks: filed, ...extra });
    await choose("[data-routines-group-by]", "folder");
  };
  const group = (folder: string) => `[data-routine-group-folder="${folder}"]`;
  /** Answers PATCH /api/webhooks/:id as the server does, or refuses it. */
  const answerMoves = (ok = true) => {
    const patch = vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.includes("/api/webhooks/")) return new Response("{}", { headers: { "content-type": "application/json" } });
      if (!ok) return new Response(JSON.stringify({ error: "refused" }), { status: 500, headers: { "content-type": "application/json" } });
      const hook = state.webhooks.find((item) => url.endsWith(item.id))!;
      const { folder } = JSON.parse(String(init?.body)) as { folder: string | null };
      return new Response(JSON.stringify({ webhook: { ...hook, folder: folder ?? undefined } }), { headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", patch);
    return patch;
  };
  const frames = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 60)); }); };

  it("reports the second failed move beside the last saved folder", async () => {
    await byFolder();
    const first = Promise.withResolvers<Response>();
    const patch = answerMoves(false).mockImplementationOnce(() => first.promise);
    const select = '[data-trigger-folder="hook-0"]';
    await choose(select, "Clients");
    await choose(select, "Reports");
    expect(patch).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.resolve(Response.json({ webhook: { ...filed[0], folder: "Clients" } }));
    });
    await frames();
    expect(patch).toHaveBeenCalledTimes(2);
    expect(find<HTMLSelectElement>(group("Clients") + " " + select)?.value).toBe("Clients");
    expect(find('[data-filed-trigger="hook-0"] [role="alert"]')?.textContent).toBe("Could not change the folders.");
  });

  it("uses the wrapping meta slot for narrow trigger cards", async () => {
    await byFolder();
    expect(all("[data-filed-trigger] [data-card-row-meta] [data-trigger-folder]")).toHaveLength(2);
  });

  it("keeps the keyboard on the trigger's select after a move, in the folder it went to", async () => {
    await byFolder();
    answerMoves();
    const select = '[data-trigger-folder="hook-0"]';
    find(select)!.focus();
    await choose(select, "Clients");
    await frames();
    const moved = find(`${group("Clients")} ${select}`);
    expect(moved).not.toBeNull();
    expect(document.activeElement).toBe(moved);
  });

  it("puts the keyboard on the folder's header when the folder it went to is folded", async () => {
    await byFolder({ routines: [routines[0]!, routine("c", "Client check", { folder: "Clients" })] });
    await click(`${group("Clients")} [data-group-toggle]`);
    answerMoves();
    find('[data-trigger-folder="hook-0"]')!.focus();
    await choose('[data-trigger-folder="hook-0"]', "Clients");
    await frames();
    expect(document.activeElement).toBe(find(`${group("Clients")} [data-group-toggle]`));
  });

  it("does not disable the select while it saves", async () => {
    await byFolder();
    let answer!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((done) => { answer = done; }));
    await choose('[data-trigger-folder="hook-0"]', "Clients");
    const select = find<HTMLSelectElement>('[data-trigger-folder="hook-0"]')!;
    expect(select.disabled).toBe(false);
    expect(select.getAttribute("aria-busy")).toBe("true");
    expect(select.value).toBe("Clients");
    await act(async () => { answer(new Response("{}", { status: 500 })); });
    await settle();
  });

  it("names the trigger's own folder even when the folder list does not hold it yet", async () => {
    await byFolder({ webhooks: filed.map((hook) => ({ ...hook, folder: "Weekly digests" })) });
    expect(all("[data-trigger-folder]").map((node) => (node as HTMLSelectElement).value)).toEqual(["Weekly digests", "Weekly digests"]);
  });

  it("says a failed save once, beside the control, in the folder view and in the options", async () => {
    await byFolder();
    answerMoves(false);
    await choose('[data-trigger-folder="hook-0"]', "Clients");
    expect(find('[data-filed-trigger="hook-0"] [role="alert"]')?.textContent).toBe("Could not change the folders.");
    expect(find<HTMLSelectElement>('[data-trigger-folder="hook-0"]')?.value).toBe("Reports");
    expect(sent.filter((action) => action.type === "error")).toEqual([]);
    answerMoves();
    await choose('[data-trigger-folder="hook-0"]', "Clients");
    expect(find('[data-filed-trigger="hook-0"] [role="alert"]')).toBeNull();

    await mount("routines-webhooks", { webhooks: filed });
    await click('[data-trigger-row="hook-0"] [data-card-row-open]');
    answerMoves(false);
    await choose('[data-trigger-row="hook-0"] [data-trigger-folder]', "Clients");
    expect(find('[data-trigger-row="hook-0"] [role="alert"]')?.textContent).toBe("Could not change the folders.");
  });

  it("draws triggers as rows of the routines' card, before or after them as Customize says", async () => {
    await byFolder();
    const rows = () => [...find(`${group("Reports")} [data-routine-rows-card]`)!.children].map((row) => row.getAttribute("data-filed-trigger") ?? row.getAttribute("data-routine-id"));
    expect(rows()).toEqual(["hook-1", "hook-0", "r1"]);
    expect(find('[data-filed-trigger="hook-1"] [data-bot-profile-state]')?.textContent).toMatch(/ · Ada$/);
    localStorage.setItem("sagax.triggerFolders.position.v1", "end");
    await byFolder();
    expect(rows()).toEqual(["r1", "hook-1", "hook-0"]);
  });

  it("counts routines and triggers in words", async () => {
    await byFolder({ webhooks: [filed[0]!, { ...filed[1]!, folder: "Clients" }] });
    expect(find(`${group("Reports")} [data-group-count]`)?.textContent).toBe("1 routine · 1 trigger");
    expect(find(`${group("Clients")} [data-group-count]`)?.textContent).toBe("1 trigger");
    await byFolder();
    expect(find(`${group("Reports")} [data-group-count]`)?.textContent).toBe("1 routine · 2 triggers");
  });

  it("offers pause and resume only in a folder that holds a routine", async () => {
    await byFolder({ webhooks: filed.map((hook) => ({ ...hook, folder: "Clients" })) });
    await click(`${group("Clients")} [data-group-menu]`);
    expect(all("[data-routine-folder-action]").map((item) => item.dataset.routineFolderAction)).toEqual(["rename", "delete"]);
    await byFolder();
    await click(`${group("Reports")} [data-group-menu]`);
    expect(all("[data-routine-folder-action]").map((item) => item.dataset.routineFolderAction)).toEqual(["rename", "pause", "delete"]);
  });

  it("lists a trigger taken out of its folder under No folder", async () => {
    await byFolder();
    answerMoves();
    await choose('[data-trigger-folder="hook-0"]', "");
    expect(find(`${group("")} [data-filed-trigger="hook-0"]`)).not.toBeNull();
  });

  it("says that a deleted folder's triggers have no folder now", async () => {
    await byFolder();
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ folders: ["Clients"], routines: [], undo: { botId: "ada", folders: ["Reports", "Clients"], routines: [], triggers: { folder: "Reports", ids: ["hook-0"] } } }), { headers: { "content-type": "application/json" } }));
    await click(`${group("Reports")} [data-group-menu]`);
    await click('[data-routine-folder-action="delete"]');
    expect(find("[data-routine-folder-notice]")?.textContent).toContain("Its routines and triggers have no folder now.");
  });

  it("finds triggers by their bot's name, as it finds its routines", async () => {
    await byFolder({ webhooks: [filed[0]!, { ...filed[1]!, botId: "nimbus" }], routineFolders: { ada: ["Reports"], nimbus: ["Reports"] } });
    await type("[data-routines-search]", "nimbus");
    expect(all("[data-filed-trigger]").map((row) => row.dataset.filedTrigger)).toEqual(["hook-1"]);
  });

  it("does not call a folder empty when a search hides its triggers", async () => {
    await byFolder({ webhooks: filed.map((hook) => ({ ...hook, folder: "Clients" })) });
    await type("[data-routines-search]", "morning");
    expect(find("[data-routine-folder-empty]")).toBeNull();
    expect(find(group("Clients"))).toBeNull();
  });

  it("offers each trigger its own bot's folders in advanced options", async () => {
    await mount("routines-webhooks", { webhooks: filed, routineFolders: { ada: ["Reports", "Clients"] } });
    for (const hook of filed) {
      const row = '[data-trigger-row="' + hook.id + '"]';
      await click(row + " [data-card-row-open]");
      const select = find<HTMLSelectElement>(row + " [data-trigger-folder]");
      expect(select?.value).toBe("Reports");
      expect(Array.from(select!.options, option => option.value)).toEqual(["", "Reports", "Clients"]);
      const patch = vi.fn(async (_url: string, init: RequestInit) =>
        new Response(JSON.stringify({ webhook: { ...hook, ...JSON.parse(String(init.body)) } }), {
          headers: { "content-type": "application/json" },
        }));
      vi.stubGlobal("fetch", patch);
      await choose(row + " [data-trigger-folder]", "Clients");
      expect(patch).toHaveBeenCalledWith(expect.stringContaining("/api/webhooks/" + hook.id),
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ folder: "Clients" }) }));
      expect(state.webhooks.find(item => item.id === hook.id)?.folder).toBe("Clients");
    }
  });

  it("keeps the builder, row switch, actions, token hint and recent deliveries", async () => {
    await mount("routines-webhooks", {
      webhooks: [{
        id: "w1", endpointId: "demo-hook", name: "Support ticket", botId: "ada", prompt: "Summarize.", runOn: "maus",
        enabled: true, deliveryCount: 1, lastReceivedAt: NOW, tokenLast4: "4f2a", createdAt: NOW, updatedAt: NOW,
      }],
      webhookIngress: { available: true, baseUrl: "https://hooks.example.com" },
      webhookAttempts: [{ id: "attempt", webhookId: "w1", receivedAt: NOW, statusCode: 200, outcome: "accepted", preview: "Demo delivery" }],
    });
    expect(find("[data-routines-tabs]")).toBeNull();
    expect(find("[data-trigger-builder]")?.textContent).toContain("Create trigger");
    await click("[data-new-webhook]");
    expect(find("[data-webhook-editor-panel]")).not.toBeNull();
    await click("[data-webhook-editor-panel] [data-detail-panel-close]");
    expect(find("[data-webhook-editor-panel]")).toBeNull();
    expect(find("[data-trigger-row] [role=switch]")?.getAttribute("aria-checked")).toBe("true");
    await click("[data-trigger-more]");
    expect(all("[data-anchored-menu] [role=menuitem]").map((node) => node.textContent))
      .toEqual(expect.arrayContaining(["Advanced options", "Edit settings", "Copy URL", "Regenerate token", "Open chat", "Delete"]));
    await act(async () => { all("[data-anchored-menu] [role=menuitem]").find((node) => node.textContent === "Advanced options")!.click(); });
    expect(find("[data-trigger-row]")?.textContent).toContain("4f2a");
    expect(find("[data-trigger-row]")?.textContent).toContain("Demo delivery");
    await press({ key: "Escape" });
    expect(find("[data-trigger-row]")?.textContent).not.toContain("Demo delivery");
    expect(view()).toBe("routines-webhooks");
    await click("[data-profile-frame-back]");
    expect(view()).toBe("routines");
  });

  it("Escape closes a webhook row opened from its name before it leaves Webhooks", async () => {
    await mount("routines-webhooks", {
      webhooks: [{
        id: "w1", endpointId: "demo-hook", name: "Support ticket", botId: "ada", prompt: "Summarize.", runOn: "maus",
        enabled: true, deliveryCount: 1, lastReceivedAt: NOW, tokenLast4: "4f2a", createdAt: NOW, updatedAt: NOW,
      }],
      webhookIngress: { available: true, baseUrl: "https://hooks.example.com" },
      webhookAttempts: [{ id: "attempt", webhookId: "w1", receivedAt: NOW, statusCode: 200, outcome: "accepted", preview: "Demo delivery" }],
    });
    await click("[data-card-row-open]");
    expect(find("[data-card-row-open]")?.getAttribute("aria-expanded")).toBe("true");
    expect(find("[data-trigger-row]")?.textContent).toContain("Demo delivery");
    await press({ key: "Escape" });
    expect(find("[data-trigger-row]")?.textContent).not.toContain("Demo delivery");
    expect(find("[data-card-row-open]")?.getAttribute("aria-expanded")).toBe("false");
    expect(view()).toBe("routines-webhooks");
    await press({ key: "Escape" });
    expect(view()).toBe("routines");
  });

  it("Advanced options closes a webhook row that is already open", async () => {
    await mount("routines-webhooks", {
      webhooks: [{
        id: "w1", endpointId: "demo-hook", name: "Support ticket", botId: "ada", prompt: "Summarize.", runOn: "maus",
        enabled: true, deliveryCount: 1, lastReceivedAt: NOW, tokenLast4: "4f2a", createdAt: NOW, updatedAt: NOW,
      }],
      webhookIngress: { available: true, baseUrl: "https://hooks.example.com" },
      webhookAttempts: [{ id: "attempt", webhookId: "w1", receivedAt: NOW, statusCode: 200, outcome: "accepted", preview: "Demo delivery" }],
    });
    await click("[data-card-row-open]");
    expect(find("[data-trigger-row]")?.textContent).toContain("Demo delivery");
    await click("[data-trigger-more]");
    await act(async () => { all("[data-anchored-menu] [role=menuitem]").find((node) => node.textContent === "Advanced options")!.click(); });
    expect(find("[data-trigger-row]")?.textContent).not.toContain("Demo delivery");
    expect(find("[data-card-row-open]")?.getAttribute("aria-expanded")).toBe("false");
    expect(view()).toBe("routines-webhooks");
  });

  it("shows the no-bot and no-trigger states without inapplicable create controls", async () => {
    await mount("routines-webhooks", { bots: [] });
    expect(find("[data-trigger-builder], [data-new-webhook]")).toBeNull();
    expect(all("[data-page-empty]").map((node) => node.textContent)).toEqual([
      "Create a bot first, then come back here.", "No triggers yet. Build one above.",
    ]);
  });
});

it("the calendar's New routine menu opens the profile webhook builder", async () => {
  calendarAvailability.enabled = true;
  await mount("routines-calendar");
  await click('[aria-label="Create a webhook"]');
  expect(view()).toBe("routines-webhooks");
  expect(find("[data-trigger-builder]")).not.toBeNull();
});

it("a signed webhook keeps setup, filter and test actions while its record identifiers stay out of its row", async () => {
  const endpointId = "85466e22-9c25-47a9-9eea-2c81664efd83";
  await mount("routines-webhooks", {
    webhooks: [{
      id: "a1ea9979-902b-4513-8a81-a97459f46997", endpointId, name: "Issue updates", botId: "ada", prompt: "Summarize.",
      runOn: "maus", enabled: false, deliveryCount: 0, createdAt: NOW, updatedAt: NOW,
      source: { type: "github", events: [], filters: {} },
    }],
    webhookIngress: { available: true, baseUrl: "https://hooks.example.com" },
  });
  expect(find("[data-trigger-row]")?.textContent).toContain("Issue updates");
  expect(find("[data-trigger-row]")?.textContent).not.toContain(endpointId);
  await click("[data-trigger-more]");
  expect(all("[data-anchored-menu] [role=menuitem]").map((node) => node.textContent))
    .toEqual(expect.arrayContaining(["Advanced options", "Edit settings", "Copy URL", "Send a test event", "Open chat", "Delete"]));
  await click("[data-card-row-open]");
  expect(find("[data-typed-setup]")).not.toBeNull();
  expect(find("[data-trigger-row]")?.textContent).toContain(`https://hooks.example.com/sources/${endpointId}`);
});
