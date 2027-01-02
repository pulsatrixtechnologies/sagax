import { writeUsageFavorite } from "./usage-favorite";
import { describe, expect, it, vi } from "vitest";
import { installMenuBarUsage, menuBarUsage, menuBarUsageDetail } from "./menu-bar-usage";
import { connectedPlanRows, PLAN_USAGE_REFRESH_MS, type PlanProvider, type PlanUsageReport } from "./plan-usage";

function account(id: string, week: number | null, session: number | null, hours?: number): PlanProvider {
  const window = (used: number | null, extra: object = {}) => used === null
    ? { available: false, remainingPercent: null, usedPercent: null, resetsAt: null }
    : { available: true, remainingPercent: 100 - used, usedPercent: used, resetsAt: null, ...extra };
  return { id, name: `${id}@acme.example`, driver: "claude", ok: true, error: null, state: "windows", access: "subscription", instanceId: id, weekly: window(week), fiveHour: window(session, hours ? { hours } : {}) };
}

const report = (...providers: PlanProvider[]): PlanUsageReport => ({ providers });

describe("the menu bar's usage figures", () => {
  it("uses both readings of the closest account", () => {
    const usage = menuBarUsage(connectedPlanRows(report(account("ada", 44.2, 12), account("nimbus", 30, 20.4))));
    expect(usage).toEqual({ week: 44, session: 12, text: "44%", tooltip: "Claude · ada@acme.example · Week" });
    expect(menuBarUsageDetail(usage)).toBe("Claude · ada@acme.example · Week");
  });

  it("has no figure when no account reports a window", () => {
    const usage = menuBarUsage(connectedPlanRows(report({ id: "key", name: "Claude (API key)", ok: true, error: null, state: "no-windows", access: "api-key" })));
    expect(usage).toEqual({ week: null, session: null, text: "", tooltip: "" });
    expect(menuBarUsageDetail(usage)).toBe("");
  });

  it("names only the window that is reported", () => {
    const usage = menuBarUsage(connectedPlanRows(report(account("ada", null, 61))));
    expect(usage).toEqual({ week: null, session: 61, text: "61%", tooltip: "Claude · ada@acme.example · 5-hour session" });
    expect(menuBarUsageDetail(usage, 3)).toBe("Claude · ada@acme.example · 5-hour session");
  });

  it("uses the favorite for equal figures", () => {
    writeUsageFavorite("nimbus");
    try {
      expect(menuBarUsage(connectedPlanRows(report(account("ada", 44, 12), account("nimbus", 44, 20)))).session).toBe(20);
    } finally {
      writeUsageFavorite(null);
    }
  });

  it("counts the reported blocked window as full", () => {
    const usage = menuBarUsage(
      connectedPlanRows(report(account("ada", 0, 0), account("nimbus", 40, 20))),
      [{ engine: "ada", name: "Ada", driver: "claude", window: "weekly", usedPercent: 100, blocked: true, resetsAt: null, held: false }],
    );
    expect(usage).toEqual({ week: 100, session: 0, text: "100%", tooltip: "Claude · ada@acme.example · Week" });
  });
});

describe("the page answers the shell", () => {
  function bridge() {
    let refresh: (() => void) | null = null;
    const update = vi.fn();
    const stop = vi.fn();
    return { update, stop, ask: () => refresh?.(), onRefresh: (cb: () => void) => { refresh = cb; return stop; } };
  }

  it("hands the figures over when it loads and each time the shell asks", async () => {
    const shell = bridge();
    const read = vi.fn(async () => report(account("ada", 44, 20, 3)));
    const stop = installMenuBarUsage({ bridge: shell, read, readLimits: async () => [], enabled: () => true });
    await vi.waitFor(() => expect(shell.update).toHaveBeenCalledTimes(1));
    expect(shell.update).toHaveBeenLastCalledWith({ week: 44, session: 20, text: "44%", tooltip: "Claude · ada@acme.example · Week" });
    shell.ask();
    await vi.waitFor(() => expect(shell.update).toHaveBeenCalledTimes(2));
    stop();
    expect(shell.stop).toHaveBeenCalled();
  });

  it("hands the figures over again at the app's background cadence, ten minutes, until stopped", async () => {
    const shell = bridge();
    const read = vi.fn(async () => report(account("ada", 44, 20)));
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const cleared: unknown[] = [];
    const stop = installMenuBarUsage({
      bridge: shell,
      read,
      readLimits: async () => [],
      enabled: () => true,
      setIntervalImpl: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearIntervalImpl: (timer) => { cleared.push(timer); },
    });
    expect(timers.map((timer) => timer.ms)).toEqual([PLAN_USAGE_REFRESH_MS]);
    expect(PLAN_USAGE_REFRESH_MS).toBe(10 * 60_000);
    await vi.waitFor(() => expect(shell.update).toHaveBeenCalledTimes(1));
    timers[0]!.fn();
    await vi.waitFor(() => expect(shell.update).toHaveBeenCalledTimes(2));
    expect(read).toHaveBeenCalledTimes(2);
    stop();
    expect(cleared).toEqual([1]);
    expect(shell.stop).toHaveBeenCalled();
  });

  it("reads nothing while the switch is off", async () => {
    const shell = bridge();
    const read = vi.fn(async () => report(account("ada", 44, 20)));
    installMenuBarUsage({ bridge: shell, read, readLimits: async () => [], enabled: () => false });
    shell.ask();
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
    expect(shell.update).not.toHaveBeenCalled();
  });

  it("keeps quiet when the figures cannot be read", async () => {
    const shell = bridge();
    const read = vi.fn(async () => { throw new Error("signed out"); });
    installMenuBarUsage({ bridge: shell, read, readLimits: async () => [], enabled: () => true });
    shell.ask();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(shell.update).not.toHaveBeenCalled();
  });

  it("does nothing in the browser, where there is no shell", () => {
    expect(installMenuBarUsage({ read: async () => report(), readLimits: async () => [] })()).toBeUndefined();
  });
});
