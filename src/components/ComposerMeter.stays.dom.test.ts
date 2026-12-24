// @vitest-environment happy-dom
// #8292: the plan's limits of the message bar (a pill then, rings since
// #10385) often disappeared, with their setting on. Every condition that hides it:
// - by design: the setting off (unless the serving engine is held), the pill
//   placed above or below the bar, a room or a remote client, Customize
//   hiding it, an engine with no plan window (an API key, a local model)
//   under its limit. An account whose figures are not there keeps the ring,
//   and says why (M-20261223-082);
// - wrongly, the two this file pins:
//   1. the plan rows started empty at each mount of the message box (a
//      conversation switch mounts it again), though the app had read the
//      report: no pill until the box's own read answered;
//   2. a refresh whose read of the account failed (Claude limiting
//      requests, a timeout) dropped the account (connectedPlanRows keeps no
//      "error" row): no pill until the next good read, ten minutes later,
//      while Settings > Usage kept the last figures (keepLastFigures).
// The pill now reads the viewer's newest report, which keeps an account's
// last good figures after a failed read, and its detail says the read failed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlanProvider } from "@/lib/plan-usage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  plan: null as unknown,
  api: vi.fn(async (..._args: unknown[]) => ({}) as unknown),
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({ state: { routines: [], bots: [] }, dispatch: vi.fn() }),
  api: (...args: unknown[]) => fixture.api(...args),
}));

const { setLocale } = await import("@/lib/i18n");
const limits = await import("@/lib/limit-resets");
const { PLAN_USAGE_REFRESH_MS } = await import("@/lib/plan-usage");
const { createPlanReports, PlanReports } = await import("@/state/plan-reports");
const { ComposerMeterScope, ContextMeter, PlanMeter } = await import("./ComposerMeter");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");

const NOW = Date.parse("2026-12-17T15:00:00Z");
const window = (used: number | null) => ({ available: used !== null, usedPercent: used, remainingPercent: used === null ? null : 100 - used, resetsAt: used === null ? null : "2026-12-20T19:40:00Z" });
const good = (weekly: number): PlanProvider => ({
  id: "claude", name: "ada@acme.test", driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription",
  instanceId: "claude", instanceIds: ["claude"], fiveHour: window(31), weekly: window(weekly),
});
// Claude limiting the plan read (HTTP 429): the server's row has no figure
const limited = (): PlanProvider => ({
  id: "claude", name: "ada@acme.test", driver: "claude", plan: null, ok: false, error: "rate limited", state: "error", access: "subscription",
  instanceId: "claude", instanceIds: ["claude"], failure: { kind: "http", status: 429 }, fiveHour: window(null), weekly: window(null),
});
let reads = 0;
const report = (providers: PlanProvider[]) => ({ fetchedAt: new Date(NOW + ++reads * 60_000).toISOString(), providers });
const bot = () => ({
  id: "christopher", name: "Christopher", threadId: "t-1", busy: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
  tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000, window: 200_000 } } }],
}) as never;

let host: HTMLDivElement;
let root: Root;
let reports: ReturnType<typeof createPlanReports>;
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
const mount = async () => {
  act(() => root.render(createElement(PlanReports.Provider, { value: reports }, createElement(ComposerMeterScope, { bot: bot(), threadId: "t-1", places: { context: true, plan: true, paired: true }, children: [createElement(ContextMeter, { key: "c" }), createElement(PlanMeter, { key: "p" })] }))));
  await settle();
};
const remount = async () => {
  act(() => root.unmount());
  root = createRoot(host);
  await mount();
};
// two rings: the plan has its own, which says its figure
const ring = () => host.querySelector<HTMLButtonElement>('[data-composer-meter-half="usage"]');
const ringText = () => ring()?.getAttribute("aria-label") ?? "";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  setLocale("en");
  interfaceLayoutChoice.set("claude");
  reads = 0;
  for (const key of ["sagax.usagePillInBar.v1", "sagax.contextIndicator.v1"]) localStorage.removeItem(key);
  // the engine's own limit report says nothing: the pill has only the plan report
  limits.rememberLimits({ checkedAt: NOW, engines: [] });
  fixture.plan = report([good(44)]);
  fixture.api.mockReset();
  fixture.api.mockImplementation(async (path: unknown) => {
    if (path === "/api/plan-usage") return typeof fixture.plan === "function" ? (fixture.plan as () => unknown)() : fixture.plan;
    if (typeof path === "string" && path.includes("/auto-model")) return { auto: false, pick: null, chain: [], excluded: [], backups: [] };
    return { checkedAt: NOW, engines: [] };
  });
  reports = createPlanReports();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  interfaceLayoutChoice.set("sagax");
});

describe("the plan's ring stays in the message bar (#8292)", () => {
  it("a refresh whose read of the account fails keeps the ring on its last figures; the detail says the read failed", async () => {
    await mount();
    expect(ringText()).toContain("Weekly 44%");
    fixture.plan = report([limited()]);
    act(() => { vi.advanceTimersByTime(PLAN_USAGE_REFRESH_MS); });
    await settle();
    expect(ring()).not.toBeNull();
    expect(ringText()).toContain("Weekly 44%");
    act(() => ring()!.click());
    await settle();
    const account = document.querySelector('[data-composer-meter-detail="usage"] [data-usage-account="claude"]');
    expect(account?.textContent).toContain("Claude is limiting requests, retrying shortly");
  });

  it("a conversation switch mounts the message box again: the ring is there at once, from the report the app already read", async () => {
    await mount();
    expect(ringText()).toContain("Weekly 44%");
    // the new box's own read has not answered yet
    fixture.plan = () => new Promise(() => {});
    await remount();
    expect(ringText()).toContain("Weekly 44%");
  });

  it("a newer report another reader brought (the account menu, Settings) reaches the ring", async () => {
    await mount();
    act(() => reports.publish(report([good(61)])));
    await settle();
    expect(ringText()).toContain("Weekly 61%");
  });

  it("a first read that fails, with no figure known yet, still draws no made-up figure", async () => {
    fixture.plan = report([limited()]);
    await mount();
    expect(ringText()).toBe("Claude · no figure");
    expect(ring()?.querySelector("[data-meter-ring]")?.getAttribute("data-meter-ring")).toBe("0");
  });
});
