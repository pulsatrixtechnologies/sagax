import { expect, it } from "vitest";
import { createPlanReports } from "./plan-reports";

it("shares a plan across a folded login without letting an older response replace it", () => {
  const reports = createPlanReports();
  const row = { id: "one", name: "Work", ok: true, error: null, instanceId: "one", instanceIds: ["one", "alias"], plan: "pro" };
  reports.publish({ fetchedAt: "2026-01-02T00:00:00Z", providers: [row] });
  reports.publish({ fetchedAt: "2026-01-01T00:00:00Z", providers: [] });
  expect([...reports.snapshot()]).toEqual([["one", "Pro"], ["alias", "Pro"]]);
  reports.publish({ fetchedAt: "2026-01-03T00:00:00Z", providers: [{ ...row, access: "api-key" }, { ...row, state: "signed-out" }] });
  expect(reports.snapshot().size).toBe(0);
});
