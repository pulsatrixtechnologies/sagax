// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ZoneLayout } from "@/lib/ui-layout/types";
import type { Bot } from "@/state/store";

const NOW = Date.parse("2026-10-19T15:00:00Z");
const LIMITS = vi.hoisted(() => [{ engine: "claude", name: "Claude", driver: "claude" as const, window: "weekly" as const, usedPercent: 44, resetsAt: Date.parse("2026-10-21T19:40:00Z"), blocked: false }]);
const PLAN = vi.hoisted(() => {
  const window = (used: number) => ({ available: true, usedPercent: used, remainingPercent: 100 - used, resetsAt: "2026-10-21T19:40:00Z" });
  return { fetchedAt: "2026-10-19T15:00:00Z", providers: [{ id: "claude", name: "ada@acme.test", driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude", instanceIds: ["claude"], fiveHour: window(31), weekly: window(44) }] };
});
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  const dispatch = () => undefined;
  let store: unknown;
  return { ...original,
    useStore: () => (store ??= { state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "claude", driverKind: "claude", displayName: "Claude", capabilities: { queueing: true } }] }, dispatch }),
    api: async (path: unknown) => (String(path).startsWith("/api/plan-usage") ? PLAN : { auto: false, pick: null, chain: [], excluded: [], backups: [], checkedAt: NOW, engines: LIMITS }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
const { rememberLimits } = await import("@/lib/limit-resets");
const { setLocale } = await import("@/lib/i18n");
const { resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
const bench = await import("./composer-meter/meter-places-bench");
const bot: Bot = { id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "", color: "green", notifications: false, unread: false, messages: [], modelSelection: { instanceId: "claude", model: "claude-opus-5-5" }, tasks: [{ threadId: "t-nova", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000, window: 200_000 } } }] } as never;
let box: ReturnType<typeof bench.mountBench>;
beforeAll(async () => {
  localStorage.clear(); resetUiLayoutStoreForTests(); setLocale("en");
  vi.stubGlobal("fetch", async () => Response.json({}));
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  rememberLimits({ checkedAt: NOW, engines: LIMITS });
  box = bench.mountBench(bot);
  await new Promise((resolve) => setTimeout(resolve, 100));
});
describe("trace", () => {
  it("B", () => {
    let state: bench.State = { zone: bench.barOf({ usagePlacement: "above" }), limits: "on" };
    const moves: [string, any[]][] = [
      ["sagax", [{ via: "customize", kind: "right", id: "usage" }]],
      ["sagax", [{ via: "customize", kind: "hide", id: "usage" }]],
    ];
    for (const [made, gestures] of moves) {
      state = box.after(state, { made, gestures });
      console.log("STATE", JSON.stringify(state.zone));
      for (const layout of bench.LAYOUTS) console.log(layout, "|", bench.without(box.view(state.zone, state.limits, layout), ""));
    }
    expect(true).toBe(true);
  });
  it("A", () => {
    let state: bench.State = { zone: bench.barOf(), limits: "on" };
    const moves: [string, any[]][] = [
      ["sagax", [{ via: "settings", kind: "down", id: "context" }]],
      ["sagax", [{ via: "settings", kind: "switch" }]],
      ["sagax", [{ via: "customize", kind: "down", id: "usage" }]],
    ];
    for (const [made, gestures] of moves) {
      state = box.after(state, { made, gestures });
      console.log("STATE", JSON.stringify(state.zone));
      for (const layout of bench.LAYOUTS) console.log(layout, "|", bench.without(box.view(state.zone, state.limits, layout), ""));
    }
    expect(true).toBe(true);
  });
});
