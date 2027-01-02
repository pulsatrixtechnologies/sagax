// @vitest-environment happy-dom
// The account menu's Usage › (owner 2026-11-25, M-20261125-084, #5372; owner
// 2026-11-26, M-20261126-095, #5406): the chat bar's own usage detail
// (UsageAccountsDetail), one row per account with aligned limits (D-20261208-033).
// Read again when Usage › opens, then every minute
// while it stays open (D-20261125-014). Cost this month and View usage stay.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlanRow, PlanWindow } from "@/lib/plan-usage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ api: vi.fn(async (..._args: unknown[]) => ({}) as unknown), providers: null as unknown[] | null, instances: [] as unknown[] }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  api: (...args: unknown[]) => fixture.api(...args),
  // the usage table reads the instances' addresses (shared/account-identity.ts)
  useStore: () => ({ state: { instances: fixture.instances, config: {} }, dispatch: () => {} }),
}));

const { setLocale } = await import("@/lib/i18n");
const { SidebarPopoverMenu } = await import("./SidebarPopoverMenu");
const { profileMenuItems } = await import("./SidebarProfileMenu");

const closed: PlanWindow = { available: false, remainingPercent: null, usedPercent: null, resetsAt: null };
const open = (used: number): PlanWindow => ({ available: true, remainingPercent: 100 - used, usedPercent: used, resetsAt: "2026-10-21T19:40:00Z" });
const row = (patch: Partial<PlanRow>): PlanRow => ({
  id: "claude", name: "ada@acme.test", driver: "claude", plan: "Max", state: "windows", access: "subscription", instanceId: null, instanceIds: [],
  message: null, fiveHour: closed, weekly: closed, extra: [], models: [], ...patch,
});
const noop = () => {};
const handlers = new Proxy({}, { get: () => noop }) as Parameters<typeof profileMenuItems>[0]["handlers"];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  fixture.providers = null;
  fixture.instances = [];
  fixture.api.mockReset();
  // the plan report: unreachable until a test gives it providers
  fixture.api.mockImplementation(async (path: unknown) => {
    if (path === "/api/plan-usage" && fixture.providers) return { providers: fixture.providers };
    if (path === "/api/plan-usage") throw new Error("unreachable");
    return { checkedAt: 0, engines: [] };
  });
  setLocale("en");
  document.documentElement.dataset.reducedMotion = "true";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const openUsage = (usageRows: PlanRow[], onToggle = vi.fn()) => {
  const items = profileMenuItems({
    usagePercent: 89, usageRows, usageFavorite: { id: "claude", onToggle }, monthCost: "$3.10", mobile: false,
    updateItem: null, switchTargets: [], canAddOrganization: false, signOut: false, handlers,
    myProfile: { active: false, onOpen: () => {} },
  });
  flushSync(() => root.render(createElement(SidebarPopoverMenu, { items, ariaLabel: "Account", renderTrigger: () => createElement("span", null, "Owner") })));
  flushSync(() => host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click());
  flushSync(() => host.querySelector<HTMLElement>('[data-menu-key="usage"]')!.click());
  return document.querySelector<HTMLElement>('[data-submenu="usage"]')!;
};

const planReads = () => fixture.api.mock.calls.filter((call) => call[0] === "/api/plan-usage").length;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("the account menu's Usage ›", () => {
  it("draws each provider, account and plan with its aligned limits and one star", () => {
    const toggle = vi.fn();
    const card = openUsage([
      row({ fiveHour: open(31), weekly: open(89) }),
      row({ id: "grok", name: "ada@acme.test", driver: "grok", plan: "Ultra", weekly: open(40) }),
    ], toggle);
    expect(card.querySelectorAll("[data-usage-detail]")).toHaveLength(1);
    const rows = [...card.querySelectorAll<HTMLElement>("[data-usage-account]")];
    // one row per account, with its provider (no bot serves here: by name)
    expect(rows.map((node) => node.dataset.usageAccount)).toEqual(["claude", "grok"]);
    expect([...card.querySelectorAll("[data-usage-provider]")].map((node) => node.getAttribute("data-usage-provider"))).toEqual(["Claude", "Grok"]);
    expect(rows.map((node) => node.querySelector("[data-usage-account-name]")?.textContent)).toEqual(["Claude", "Grok"]);
    expect(rows[0]!.textContent).toContain("Max");
    expect(rows[1]!.textContent).toContain("Ultra");
    expect(rows.every((node) => node.textContent?.includes("ada@acme.test"))).toBe(true);
    expect([...card.querySelectorAll('th[scope="col"]')].map((header) => header.textContent)).toEqual(["5h", "Week"]);
    expect([...rows[0]!.querySelectorAll("[data-usage-percent]")].map((cell) => cell.textContent)).toEqual(["31%", "89%"]);
    expect(rows[0]!.querySelector('[data-usage-col="back"]')).toBeNull();
    // an account with no 5-hour window gets a dash in that column, and the
    // sentence it stands for stays as its accessible text and its hover
    const dash = rows[1]!.querySelector('[data-usage-col="session-5"]')!;
    expect(dash.textContent).toBe("-");
    expect(dash.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("no 5h limit");
    expect(dash.querySelector('[role="img"]')?.getAttribute("title")).toBe("no 5h limit");
    expect(rows[1]!.querySelector("[data-usage-percent]")?.textContent).toBe("40%");
    expect(rows[1]!.querySelector('[data-usage-col="back"]')).toBeNull();
    expect(card.textContent).not.toContain("no 5h limit");
    const free = card.querySelector("[data-usage-free]")!;
    expect(free.getAttribute("aria-label")).toBe("Available accounts: 2 of 2");
    expect(free.textContent).toContain("Available accounts");
    expect(free.textContent).toContain("2 of 2");
    // no bot here: no account is marked as serving
    expect(card.querySelector("[data-serving]")).toBeNull();
    // one star per account, the favorite's on
    const stars = [...card.querySelectorAll<HTMLButtonElement>("[data-usage-favorite]")];
    expect(stars.map((star) => star.dataset.usageFavorite)).toEqual(["on", "off"]);
    flushSync(() => stars[1]!.click());
    expect(toggle).toHaveBeenCalledWith("grok");
    expect(document.querySelector('[data-submenu="usage"]')).not.toBeNull();
    // the month's cost stays one info line
    expect(card.querySelector("[data-submenu-info] [data-info-text]")?.textContent).toBe("Cost this month");
  });

  it("uses the reported duration for each session", () => {
    const card = openUsage([
      row({ fiveHour: { ...open(31), hours: 4 }, weekly: open(89) }),
      row({ id: "grok", name: "sam@acme.test", driver: "grok", fiveHour: { ...open(27), hours: 6 } }),
    ]);
    const labels = [...card.querySelectorAll('th[scope="col"]')].map((header) => header.textContent);
    expect(labels).toEqual(["4h", "6h", "Week"]);
    const grok = card.querySelector('[data-usage-account="grok"]')!;
    expect(grok.querySelector('[data-usage-col="session-4"]')?.textContent).toBe("-");
    expect(grok.querySelector('[data-usage-col="session-6"] [role="meter"]')?.getAttribute("aria-valuenow")).toBe("27");
  });

  // M-20261209-024 (two accounts shown for one) through the real read
  it("two sign-ins of one address with different figures are one line: the most recently refreshed reading", async () => {
    const provider = (id: string, name: string, used: number, patch: Record<string, unknown> = {}) => ({ id, name, driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription", instanceId: id, instanceIds: [id], fiveHour: closed, weekly: open(used), ...patch });
    // the first reading is the one kept from an earlier refresh; the second is fresh
    // the two names differ; both instances report one address (any case)
    fixture.instances = [
      { instanceId: "claude", snapshot: { account: { email: "ada@acme.test" } } },
      { instanceId: "claude-2", snapshot: { account: { email: "Ada@Acme.test" } } },
    ];
    fixture.providers = [provider("claude", "Home", 30, { staleSince: "2026-10-21T10:00:00Z", failure: { kind: "network" } }), provider("claude-2", "Work laptop", 62)];
    const card = openUsage([row({ weekly: open(30) })]);
    await settle();
    const lines = card.querySelectorAll("[data-usage-account]");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.querySelector('[data-usage-col="week"] [data-usage-percent]')?.textContent).toBe("62%");
    expect(card.querySelector("[data-usage-free]")?.getAttribute("aria-label")).toBe("Available accounts: 1 of 1");
  });

  // the sign-in that cannot be read: its name and why, from the report's own rows
  it("lists an account whose read failed with its name and the reason, through the real read; a signed-out one is not listed", async () => {
    const base = { driver: "codex", plan: null, access: "subscription", fiveHour: closed, weekly: closed, extra: [], models: [] };
    fixture.providers = [
      { id: "claude", name: "ada@acme.test", driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude", instanceIds: ["claude"], fiveHour: closed, weekly: open(40) },
      { ...base, id: "codex", name: "work@acme.test", ok: false, error: null, state: "error", failure: { kind: "renewing" }, instanceId: "codex", instanceIds: ["codex"] },
      { ...base, id: "grok", name: "gone@acme.test", driver: "grok", ok: false, error: "Sign in again", state: "signed-out", instanceId: "grok", instanceIds: ["grok"] },
    ];
    const card = openUsage([row({ weekly: open(40) })]);
    await settle();
    expect([...card.querySelectorAll("[data-usage-account]")].map((node) => (node as HTMLElement).dataset.usageAccount)).toEqual(["claude", "codex"]);
    const failed = card.querySelector('[data-usage-account="codex"]')!;
    expect(failed.textContent).toContain("work@acme.test");
    // the reason is the warning mark's accessible text and its tooltip, not a paragraph in the row
    const mark = failed.querySelector('[data-usage-col="back"]')!;
    expect(mark.getAttribute("aria-label")).toContain("renews on the next turn");
    expect(mark.getAttribute("title")).toBe(mark.getAttribute("aria-label"));
    expect(mark.textContent).toBe("");
  });

  it("D-20261125-014: reads the figures again when Usage › opens, then every minute while it stays open", async () => {
    const provider = (used: number) => ({ id: "claude", name: "ada@acme.test", driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude", instanceIds: ["claude"], fiveHour: closed, weekly: open(used) });
    fixture.providers = [provider(92)];
    const card = openUsage([row({ weekly: open(89) })]);
    expect(card.querySelector('[data-usage-col="week"] [data-usage-percent]')?.textContent).toBe("89%");
    expect(planReads()).toBe(1);
    await settle();
    expect(card.querySelector('[data-usage-col="week"] [data-usage-percent]')?.textContent).toBe("92%");
    fixture.providers = [provider(95)];
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await settle();
    expect(planReads()).toBe(2);
    expect(card.querySelector('[data-usage-col="week"] [data-usage-percent]')?.textContent).toBe("95%");
  });

  it("keeps Cost this month and View usage", () => {
    const card = openUsage([row({ weekly: open(89) })]);
    expect(card.querySelector("[data-submenu-foot]")?.textContent).toContain("Cost this month");
    expect(card.querySelector("[data-submenu-foot]")?.textContent).toContain("View usage");
  });
});
