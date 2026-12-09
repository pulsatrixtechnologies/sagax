// @vitest-environment happy-dom
// Compact account rows used outside Settings > My plans (#4445).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { accountLimitRows, type PlanProvider, type PlanWindow } from "@/lib/plan-usage";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
  useStore: () => ({ state: { instances: [], bots: [], config: {} }, dispatch: () => {} }),
}));

import { AccountLimits, PlanUsageView, orderAccountRows, type PlanUsageViewProps } from "./PlanUsage";
import { SpendCapRow, UsagePlan, type PersonalUsage } from "./UsageSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CLOSED: PlanWindow = { available: false, remainingPercent: null, usedPercent: null, resetsAt: null };
const open = (used: number, resetsAt: string | null = "2026-11-20T15:00:00Z", hours?: number): PlanWindow => ({ available: true, remainingPercent: 100 - used, usedPercent: used, resetsAt, ...(hours ? { hours } : {}) });
const account = (id: string, fiveHour: PlanWindow, weekly: PlanWindow, patch: Partial<PlanProvider> = {}): PlanProvider => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), driver: "claude", plan: "Pro", ok: true, error: null, state: "windows",
  access: "subscription", instanceId: id, failure: null, fiveHour, weekly, extra: [], models: [], ...patch,
});

let host: HTMLDivElement;
let root: Root;
function mount(element: React.ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(element); });
  return host;
}
function view(providers: PlanProvider[], patch: Partial<PlanUsageViewProps> = {}): HTMLElement {
  const rows = orderAccountRows(accountLimitRows({ providers }), patch.favorite?.id);
  return mount(createElement("div", null, rows.map((provider) => createElement(AccountLimits, {
    key: provider.id, provider, loading: false, onRefresh: () => {}, ...patch,
  }))));
}

beforeEach(() => { setLocale("en"); });
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("Usage limits: one slim row per account (#4445)", () => {
  it("the favourite first, then the account closest to a limit, an account with no figure last", () => {
    const page = view([
      account("calm", open(10), open(20)),
      account("broken", CLOSED, CLOSED, { state: "error", ok: false, failure: { kind: "http", status: 429 } }),
      account("hot", open(30), open(95)),
      account("starred", open(5), open(4)),
      account("warm", open(72), CLOSED),
    ], { favorite: { id: "starred", onToggle: () => {} } });
    const order = [...page.querySelectorAll("[data-plan-row]")].map((row) => row.getAttribute("data-plan-row"));
    expect(order).toEqual(["starred", "hot", "warm", "calm", "broken"]);
  });

  it("a row holds the name and plan, then both windows on one line, each a label, a percent, a thin bar and its renewal; no large figure", () => {
    const page = view([account("personal", open(34, "2026-11-16T17:00:00Z", 5), open(46))]);
    const row = page.querySelector('[data-plan-row="personal"]')!;
    expect(row.querySelector("[data-plan-name]")?.textContent).toBe("Claude · Personal");
    const meters = row.querySelectorAll("[data-plan-meters] > [data-plan-col]");
    expect(meters).toHaveLength(2);
    const [short, week] = [...meters];
    expect(short!.textContent).toContain("5-hour session");
    expect(short!.textContent).toContain("34% used");
    expect(short!.querySelector('[role="meter"]')?.className).toContain("h-1");
    expect(short!.textContent).toContain("Renews ");
    expect(week!.textContent).toContain("Week");
    expect(week!.textContent).toContain("46% used");
    // #4441's large 22 px percent made each account about 240 px tall
    expect(row.innerHTML).not.toContain("text-[22px]");
  });

  it("a window the vendor does not report is absent, the week keeps its column, no zero", () => {
    const page = view([account("both", open(10), open(20)), account("weekonly", CLOSED, open(57))]);
    const row = page.querySelector('[data-plan-row="weekonly"]')!;
    expect(row.querySelector('[data-plan-window-kind="fiveHour"]')).toBeNull();
    expect(row.textContent).not.toContain("session");
    expect(row.textContent).not.toContain("0% used");
    const week = row.querySelector('[data-plan-window-kind="weekly"]')!.closest("[data-plan-col]")!;
    expect(week.getAttribute("data-plan-col")).toBe("2");
    expect(week.className).toContain("col-start-2");
    const other = page.querySelector('[data-plan-row="both"] [data-plan-window-kind="weekly"]')!.closest("[data-plan-col]")!;
    expect(other.className).toContain("col-start-2");
  });

  it("a failed read keeps its full reason readable in the empty meter columns, with Try again (#6016)", () => {
    const retry = vi.fn();
    const page = view([account("backup", CLOSED, CLOSED, { state: "error", ok: false, failure: { kind: "http", status: 429 } })], { onRefresh: retry });
    const row = page.querySelector('[data-plan-row="backup"]')!;
    const failed = row.querySelector('[data-plan-state="error"]')!;
    expect(row.hasAttribute("data-plan-line")).toBe(true);
    expect(failed.closest("[data-plan-line]")).toBe(row);
    expect(row.querySelector("[data-plan-name]")?.closest("[data-plan-line]")).toBe(row);
    // reason uses the empty meter columns; the whole text is in the cell (no hover title)
    expect(failed.getAttribute("data-plan-col")).toBe("reason");
    expect(failed.closest("[data-plan-detail]")).toBeNull();
    const reason = failed.querySelector("[data-plan-reason]")!;
    expect(reason.getAttribute("title")).toBeNull();
    expect(reason.textContent).toContain("limiting requests");
    expect(reason.textContent).toContain("retrying shortly");
    expect(reason.className).toMatch(/break-words|flex-1/);
    act(() => (row.querySelector("[data-plan-retry]") as HTMLButtonElement).click());
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("every row shares the same two fixed columns: both windows, the week alone, a failed read in the meter columns, figures kept with as of visible (#5987, #6016)", () => {
    const page = view([
      account("both", open(10), open(20)),
      account("weekonly", CLOSED, open(57)),
      account("broken", CLOSED, CLOSED, { state: "error", ok: false, failure: { kind: "http", status: 429 } }),
      account("kept", open(12), open(41), { error: "Could not reach Claude: network error", failure: { kind: "network" }, staleSince: "2026-11-16T14:40:00Z" }),
    ]);
    const rows = [...page.querySelectorAll("[data-plan-row]")];
    expect(rows).toHaveLength(4);
    // one grid for every row: the name, then two columns of the same width; a narrow card stacks the name over them
    const grids = new Set(rows.map((row) => row.className));
    expect(grids.size).toBe(1);
    const grid = [...grids][0]!;
    expect(grid).toContain("@[520px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]");
    expect(grid).toContain("@[520px]:min-h-[62px]");
    expect(grid).toContain("grid-rows-[auto_minmax(46px,auto)]");
    // each window always in its own column, whatever the row holds
    for (const row of rows) {
      for (const cell of row.querySelectorAll("[data-plan-col]:not([data-plan-col='reason'])")) {
        const kind = cell.querySelector("[data-plan-window-kind]")!.getAttribute("data-plan-window-kind");
        expect(cell.getAttribute("data-plan-col")).toBe(kind === "weekly" ? "2" : "1");
        expect(cell.className).toContain(kind === "weekly" ? "@[520px]:col-start-3" : "@[520px]:col-start-2");
        // label and percent on one line over the bar, the reset time under it
        const parts = [...cell.querySelector("[data-limit-meter]")!.children];
        expect(parts[0]!.hasAttribute("data-limit-figure")).toBe(true);
        expect(parts[1]!.getAttribute("role")).toBe("meter");
        expect(parts[2]!.hasAttribute("data-limit-footer")).toBe(true);
      }
    }
    const cells = (id: string) => page.querySelectorAll(`[data-plan-row="${id}"] [data-plan-col]`).length;
    expect([cells("both"), cells("weekonly"), cells("broken"), cells("kept")]).toEqual([2, 1, 1, 2]);
    // failed read: full reason in the empty meter columns
    const brokenReason = page.querySelector('[data-plan-row="broken"] [data-plan-col="reason"] [data-plan-reason]');
    expect(brokenReason).not.toBeNull();
    expect(brokenReason!.closest("[data-plan-detail]")).toBeNull();
    expect(brokenReason!.textContent).toContain("limiting requests");
    // figures kept: reason under the name, "as of" visible in the text (not only on hover)
    const kept = page.querySelector('[data-plan-row="kept"] [data-plan-detail] [data-plan-reason]');
    expect(kept).not.toBeNull();
    expect(kept!.closest("[data-plan-col]")).toBeNull();
    expect(kept!.textContent).toContain("network error");
    expect(kept!.textContent).toMatch(/as of/i);
    expect(page.querySelector('[data-plan-row="kept"] [data-plan-state="stale"]')?.textContent).toContain("network error");
    expect(page.querySelector('[data-plan-row="both"] [data-plan-reason]')).toBeNull();
  });

  it("in French: the short window in hours, Semaine, the percent used and the renewal", () => {
    setLocale("fr");
    const page = view([account("perso", open(27, "2026-11-16T17:00:00Z", 5), open(40))]);
    const row = page.querySelector('[data-plan-row="perso"]')!;
    expect(row.textContent).toContain("Session de 5 h");
    expect(row.textContent).toContain("Semaine");
    expect(row.textContent).toContain("27 % utilisé");
    expect(row.textContent).toContain("Se renouvelle le ");
  });
});

it("My plans keeps only the first account until the full list is opened", () => {
  const report = { providers: [account("both", open(10), open(80)), account("weekonly", CLOSED, open(57))] };
  const page = mount(createElement(PlanUsageView, { report, loading: false, now: Date.parse("2026-11-16T15:00:00Z"), onRefresh: () => {} }));
  expect(page.querySelectorAll("[data-plan-row]")).toHaveLength(1);
  const toggle = page.querySelector<HTMLButtonElement>("[data-plan-more] button")!;
  expect(toggle.textContent).toContain("Show all 2 accounts");
  act(() => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(page.querySelectorAll("[data-plan-row]")).toHaveLength(2);
  for (const row of page.querySelectorAll("[data-plan-row]")) {
    expect(row.querySelector('[data-plan-window-kind="weekly"]')?.getAttribute("data-plan-col")).toBe("1");
  }
  expect(page.querySelector('[data-plan-row="weekonly"] [data-plan-window-kind="fiveHour"]')).toBeNull();
  expect(page.querySelector('[data-plan-row="both"] [data-plan-window-kind="fiveHour"]')?.getAttribute("data-plan-col")).toBe("2");
  act(() => toggle.click());
  expect(page.querySelectorAll("[data-plan-row]")).toHaveLength(1);
});

describe("the spending limit is one slim row of the same block (#4445)", () => {
  it("label, percent, bar, amount and Edit on one line, the month's renewal said there once", () => {
    const cap = { supported: true, minUsd: 1, cap: { month: "2026-11", monthlyUsd: 60, spentUsd: 31, percent: 52, warn: false, exceeded: false } };
    const page = mount(createElement(SpendCapRow, { data: cap, now: Date.parse("2026-11-16T15:00:00Z"), write: () => new Promise<never>(() => {}) }));
    const row = page.querySelector('[data-settings-row="cap-state"]')!;
    const line = row.querySelector("[data-plan-line]")!;
    expect(line.textContent).toContain("Spending limit");
    expect(line.querySelector('[data-usage-bar="cap"] [role="meter"]')?.getAttribute("aria-valuenow")).toBe("52");
    expect(line.textContent).toContain("52% used");
    expect(line.textContent).toContain("$31.00");
    expect(line.textContent).toMatch(/Renews Dec/);
    expect(line.querySelector("[data-cap-edit]")).not.toBeNull();
    expect(row.innerHTML).not.toContain("text-[22px]");
  });

  it("the My plan card with only a renewal date is gone; a page with nothing to show still says so with Try again", () => {
    const usage: PersonalUsage = { month: null, previous: null, days30: null, byBot: null, byModel: null } as unknown as PersonalUsage;
    const loaded = mount(createElement(UsagePlan, { usage, error: null }));
    expect(loaded.querySelector('[data-settings-group="usage-plan"]')).toBeNull();
    expect(loaded.textContent).toBe("");
    act(() => root.unmount());
    host.remove();
    const nothing = mount(createElement(UsagePlan, { usage: null, error: "unavailable", onRetry: () => {} }));
    expect(nothing.querySelector("[data-usage-unavailable]")).not.toBeNull();
    expect(nothing.querySelector("[data-usage-retry]")).not.toBeNull();
  });
});
