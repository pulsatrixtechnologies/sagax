import { expect, it } from "vitest";
import { accountStatus, createPlanReports } from "./plan-reports";

it("shares a plan across a folded login without letting an older response replace it", () => {
  const reports = createPlanReports();
  const row = { id: "one", name: "Work", ok: true, error: null, instanceId: "one", instanceIds: ["one", "alias"], plan: "pro" };
  reports.publish({ fetchedAt: "2026-01-02T00:00:00Z", providers: [row] });
  reports.publish({ fetchedAt: "2026-01-01T00:00:00Z", providers: [] });
  expect([...reports.snapshot()]).toEqual([["one", "Pro"], ["alias", "Pro"]]);
  reports.publish({ fetchedAt: "2026-01-03T00:00:00Z", providers: [{ ...row, access: "api-key" }, { ...row, state: "signed-out" }] });
  expect(reports.snapshot().size).toBe(0);
});

it("keeps the limiting balance on each confirmed login after a refused switch", () => {
  const reports = createPlanReports();
  const row = { id: "fern", name: "Fern", ok: true, error: null, instanceId: "fern", instanceIds: ["fern", "alias"] };
  const window = { available: true, remainingPercent: 75, usedPercent: 25, resetsAt: null };
  reports.publish({ providers: [{ ...row, fiveHour: window, weekly: { ...window, remainingPercent: 0 } },
    { ...row, id: "iris", instanceId: "iris", instanceIds: [] }] });
  expect(reports.balances().get("alias")).toBe(0);
  expect(reports.balances().get("iris")).toBeUndefined();
  const confirmed = "fern";
  expect(accountStatus(["fern"], confirmed, reports.balances())).toEqual({ active: true, remaining: 0 });
  expect(accountStatus(["iris"], confirmed, reports.balances())).toEqual({ active: false, remaining: null });
  expect(accountStatus(["fern"], confirmed, reports.balances(), true)).toEqual({ active: false, remaining: null });
  // Provider rows have no timestamp to distinguish an older reading.
  reports.publish({ providers: [{ ...row, ok: false, fiveHour: window }] });
  expect(reports.balances().get("alias")).toBeUndefined();
});

// #8292: the usage pill reads the viewer's newest report; a failed read of an
// account keeps its last good figures there, and an older reply never replaces it
it("keeps the newest report, an account whose read failed holding its last good figures", () => {
  const reports = createPlanReports();
  expect(reports.latest()).toBeNull();
  const week = { available: true, remainingPercent: 56, usedPercent: 44, resetsAt: null };
  const good = { id: "claude", name: "Ada", ok: true, error: null, state: "windows" as const, instanceId: "claude", instanceIds: ["claude"], weekly: week };
  reports.publish({ fetchedAt: "2026-12-17T15:00:00Z", providers: [good] });
  reports.publish({ fetchedAt: "2026-12-17T15:10:00Z", providers: [{ ...good, ok: false, error: "rate limited", state: "error", weekly: undefined, failure: { kind: "http", status: 429 } }] });
  const kept = reports.latest()!.providers[0]!;
  expect(kept.weekly?.usedPercent).toBe(44);
  expect(kept.staleSince).toBe("2026-12-17T15:00:00Z");
  expect(kept.failure).toEqual({ kind: "http", status: 429 });
  reports.publish({ fetchedAt: "2026-12-17T14:00:00Z", providers: [] });
  expect(reports.latest()!.providers).toHaveLength(1);
});
