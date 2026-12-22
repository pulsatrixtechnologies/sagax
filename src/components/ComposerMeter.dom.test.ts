// @vitest-environment happy-dom
// The context and usage meter under the message box (owner 2026-11-25,
// M-20261125-070, M-20261125-072 to M-20261125-074, #5372), now the usage
// pill (owner 2026-11-26, M-20261126-095, M-20261126-096, M-20261126-099,
// M-20261126-106, M-20261126-108, #5406): it replaces the orange limit dot.
// One pill, a shape of three measures and a named percentage read without a
// hover, summed over every account that can serve the bot; a click opens the
// accounts' detail.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineLimit } from "../../shared/limit-reset";
import type { PlanProvider } from "@/lib/plan-usage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  bots: [] as unknown[],
  plan: [] as unknown[],
  serves: undefined as string[] | undefined,
  api: vi.fn(async (..._args: unknown[]) => ({}) as unknown),
}));
const modelWindow = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@/lib/model-window", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/model-window")>(), openModelWindow: modelWindow.open }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({ state: { routines: [], bots: fixture.bots }, dispatch: fixture.dispatch }),
  api: (...args: unknown[]) => fixture.api(...args),
}));

const { setLocale, t } = await import("@/lib/i18n");
const { renewalDate } = await import("./PlanUsage");
const limits = await import("@/lib/limit-resets");
const { ComposerMeter } = await import("./ComposerMeter");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const prefs = await import("@/lib/usage-pill-preferences");

const NOW = Date.parse("2026-10-19T15:00:00Z");
const limit = (usedPercent: number, blocked = false): EngineLimit => ({ engine: "claude", name: "Claude", driver: "claude", window: "weekly", usedPercent, resetsAt: Date.parse("2026-10-21T19:40:00Z"), blocked });
const window = (used: number | null, resetsAt = "2026-10-21T19:40:00Z") => ({ available: used !== null, usedPercent: used, remainingPercent: used === null ? null : 100 - used, resetsAt: used === null ? null : resetsAt });
const provider = (over: Partial<PlanProvider> = {}): PlanProvider => ({
  id: "claude", name: "ada@acme.test", driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude", instanceIds: ["claude"],
  fiveHour: window(31, "2026-10-19T17:30:00Z"), weekly: window(89), ...over,
});
const bot = (over: Record<string, unknown> = {}) => ({
  id: "scout", name: "Scout", threadId: "t-1", busy: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
  tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000, window: 200_000 } } }],
  ...over,
}) as never;

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const mount = async (props: Record<string, unknown> = {}) => {
  act(() => root.render(createElement(ComposerMeter, { bot: bot(), threadId: "t-1", ...props } as never)));
  await settle();
};
const half = (name: string) => host.querySelector<HTMLButtonElement>(`[data-composer-meter-half="${name}"]`);
const click = async (node: Element | null) => { act(() => { (node as HTMLElement).click(); }); await settle(); };
/** The server: the plan report, who can serve this conversation (`serves` of
 * the Auto preview; absent: an older server), the limit report. */
const answer = (path: unknown, plan: () => unknown, engines: EngineLimit[]) => {
  if (path === "/api/plan-usage") return plan();
  if (typeof path === "string" && path.includes("/auto-model")) return { auto: false, pick: null, chain: [], excluded: [], backups: [], ...(fixture.serves ? { serves: fixture.serves } : {}) };
  return { checkedAt: NOW, engines };
};
/** What the server's own limit report says, on mount and on every poll. */
const engineLimits = (engines: EngineLimit[], plan: () => unknown = () => ({ providers: fixture.plan })) => {
  fixture.api.mockImplementation(async (path: unknown) => answer(path, plan, engines));
  limits.rememberLimits({ checkedAt: NOW, engines });
};
const planCalls = () => fixture.api.mock.calls.filter((call) => call[0] === "/api/plan-usage").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  setLocale("en");
  fixture.dispatch.mockReset();
  modelWindow.open.mockReset();
  fixture.plan = [provider()];
  fixture.api.mockReset();
  fixture.serves = undefined;
  for (const key of ["sagax.usagePillInBar.v1", "sagax.usagePillShape.v1", "sagax.contextIndicator.v1"]) localStorage.removeItem(key);
  fixture.api.mockImplementation(async (path: unknown) => answer(path, () => ({ providers: fixture.plan }), [limit(89)]));
  limits.rememberLimits({ checkedAt: NOW, engines: [limit(89)] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const pillText = () => half("usage")?.querySelector("[data-usage-pill-text]")?.textContent ?? "";
const detailOf = () => document.querySelector<HTMLElement>('[data-composer-meter-detail="usage"]')!;
const accountIds = () => [...detailOf().querySelectorAll<HTMLElement>("[data-usage-account]")].map((node) => node.dataset.usageAccount);
const second = (over: Partial<PlanProvider> = {}) => provider({ id: "work", name: "work@acme.test", instanceId: "work", instanceIds: ["work"], fiveHour: window(0, "2026-10-19T17:30:00Z"), weekly: window(11), ...over });

describe("the usage pill of the message bar", () => {
  it("hides only a rounded zero context in Grok and keeps account usage", async () => {
    const tiny = bot({ tasks: [{ threadId: "t-1", usage: { context: { tokens: 10, window: 200_000 } } }] });
    await mount({ bot: tiny });
    expect(pillText()).toContain("ctx 0%");
    try {
      act(() => interfaceLayoutChoice.set("grok"));
      await settle();
      expect(pillText()).toBe("wk 89%");
      await mount();
      expect(pillText()).toContain("ctx 42%");
      act(() => prefs.usagePillInBar.set("off"));
      await mount({ bot: tiny });
      expect(half("context")).toBeNull();
      await mount();
      expect(half("context")).not.toBeNull();
    } finally {
      act(() => interfaceLayoutChoice.set("sagax"));
    }
  });

  it("shows one pill: three circles and a named percentage read without a hover, and no dot", async () => {
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 89%");
    const pill = half("usage")!.querySelector<HTMLElement>("[data-usage-pill]")!;
    expect(pill.dataset.shape).toBe("circles");
    // three measures: the week, the session, the context
    expect(pill.querySelectorAll("svg g")).toHaveLength(3);
    expect(half("usage")?.getAttribute("aria-label")).toBe("Usage of every account that can serve this bot: ctx 42% · 5h 31% · wk 89%");
    // the pill carries the context: no second ring
    expect(half("context")).toBeNull();
    expect(host.querySelector('[data-testid="engine-limit-indicator"]')).toBeNull();
  });

  // #7162: one unlabeled percentage was trading the conversation's context
  // for the account limit as plan figures arrived. Each figure keeps its name.
  // M-20261212-005 keeps #7162's visible names on the combined pill.
  // The standalone ring now names context through its accessible name and tooltip.
  it("#7162: names the context beside the account limit, and names the context when it is the only figure", async () => {
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 89%");
    expect(half("context")).toBeNull();
    fixture.plan = [provider({ access: "api-key", state: "no-windows", fiveHour: window(null), weekly: window(null) })];
    engineLimits([]);
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    expect(half("usage")).toBeNull();
    expect(half("context")?.textContent).toBe("42%");
    expect(half("context")?.getAttribute("aria-label")).toBe("Context: 42% used");
  });

  it("M-20261126-096: the serving account full is not 100% while another account can take over", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second()];
    fixture.serves = ["claude", "work"];
    engineLimits([limit(100)]);
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 56%");
    expect(half("usage")?.dataset.tone).toBe("quiet");
    await click(half("usage"));
    // nothing is blocked: no action, no sentence
    expect(detailOf().querySelector('[data-testid="engine-limit-switch"]')).toBeNull();
    expect(detailOf().querySelector("[data-composer-meter-limit]")).toBeNull();
  });

  it("an older server names no pool: the accounts of the serving engine's provider are summed", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second(), provider({ id: "codex", driver: "codex", instanceId: "codex", instanceIds: ["codex"], weekly: window(1) })];
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 56%");
  });

  it("an answer without its lists (an older or partial server) still draws the pill", async () => {
    fixture.api.mockImplementation(async (path: unknown) => (typeof path === "string" && path.includes("/auto-model") ? {} : answer(path, () => ({ providers: fixture.plan }), [limit(89)])));
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 89%");
  });

  it("M-20261126-099: says the return only when every account is blocked, in danger, and then offers the actions", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second({ weekly: window(100, "2026-10-22T03:00:00Z") })];
    fixture.serves = ["claude", "work"];
    // the server's limit report blocks both (#5421 review H1: its verdict, not the windows')
    engineLimits([limit(100, true), { ...limit(100, true), engine: "work", name: "Claude (work)" }]);
    await mount();
    expect(pillText()).toMatch(/^ctx 42% · wk 100% · back /);
    expect(half("usage")?.dataset.tone).toBe("danger");
    await click(half("usage"));
    expect(detailOf().querySelector('[data-testid="engine-limit-continue"]')?.textContent).toContain("Continue at");
    await click(detailOf().querySelector('[data-testid="engine-limit-switch"]'));
    expect(modelWindow.open).toHaveBeenCalledWith("scout");
    await click(half("usage"));
    await click(detailOf().querySelector('[data-testid="engine-limit-usage"]'));
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "usage" });
  });

  // #5421 review, HIGH 1: "blocked" is the server's limit report, never a window at 100%
  it("#5421 review H1: one Claude account, its week at 100%, Extra Usage free, the report says not blocked: no danger, no return, no limit action", async () => {
    fixture.plan = [provider({ weekly: window(100) })];
    engineLimits([{ ...limit(100), blocked: false }]);
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 100%");
    expect(half("usage")?.dataset.tone).toBe("warning");
    expect(half("usage")?.querySelector("[data-usage-pill]")?.className).not.toContain("text-danger");
    await click(half("usage"));
    for (const action of ["engine-limit-continue", "engine-limit-release", "engine-limit-switch", "engine-limit-usage"]) {
      expect(detailOf().querySelector(`[data-testid="${action}"]`)).toBeNull();
    }
    expect(detailOf().querySelector('[data-usage-account="claude"]')?.hasAttribute("data-blocked")).toBe(false);
    expect(detailOf().querySelector('[data-usage-col="back"]')).toBeNull();
  });

  // #5421 review, HIGH 2: the pool is never dropped while it is read again
  describe("#5421 review H2: who can serve stays on screen", () => {
    const codex = () => provider({ id: "codex", name: "dev@acme.test", driver: "codex", instanceId: "codex", instanceIds: ["codex"], fiveHour: window(null), weekly: window(10) });
    /** The pool's read: answered (`serves`), never answered, or refused. */
    const pool = (answers: Array<"answer" | "pending" | "fail">) => {
      const held = [{ ...limit(100, true), held: true }];
      limits.rememberLimits({ checkedAt: NOW, engines: held });
      fixture.api.mockImplementation(async (path: unknown) => {
        if (typeof path === "string" && path.includes("/auto-model")) {
          const next = answers.shift() ?? "answer";
          if (next === "pending") return new Promise(() => {});
          if (next === "fail") throw new Error("server away");
        }
        return answer(path, () => ({ providers: fixture.plan }), held);
      });
    };

    beforeEach(() => {
      fixture.plan = [provider({ weekly: window(100) }), codex()];
      fixture.serves = ["claude", "codex"];
    });

    it("the detail opens while the pool is read again: the same figure, both accounts, no limit action but Try again now", async () => {
      pool(["answer", "pending"]);
      await mount();
      expect(pillText()).toBe("ctx 42% · wk 55%");
      await click(half("usage"));
      expect(pillText()).toBe("ctx 42% · wk 55%");
      expect(half("usage")?.dataset.tone).not.toBe("danger");
      // each provider has its group; Claude is held but still there
      expect(accountIds()).toEqual(["claude", "codex"]);
      expect(detailOf().querySelector("[data-usage-free]")?.getAttribute("aria-label")).toBe("Available accounts: 1 of 2");
      expect(detailOf().querySelector("[data-usage-free]")?.textContent).toMatch(/Available accounts\s*1 of 2/);
      expect(detailOf().querySelector("[data-usage-fold]")).toBeNull();
      for (const action of ["engine-limit-continue", "engine-limit-switch", "engine-limit-usage"]) {
        expect(detailOf().querySelector(`[data-testid="${action}"]`)).toBeNull();
      }
      // the serving engine's hold keeps its own action, as before the pill
      expect(detailOf().querySelector('[data-testid="engine-limit-release"]')?.textContent).toBe("Try again now");
    });

    it("a read that fails keeps the last pool", async () => {
      pool(["answer", "fail"]);
      await mount();
      await click(half("usage"));
      expect(pillText()).toBe("ctx 42% · wk 55%");
      expect(detailOf().querySelector("[data-usage-free]")?.getAttribute("aria-label")).toBe("Available accounts: 1 of 2");
      expect(detailOf().querySelector("[data-usage-free]")?.textContent).toMatch(/Available accounts\s*1 of 2/);
    });

    it("before the first answer, what the app knows shows, never called blocked", async () => {
      pool(["pending"]);
      await mount();
      expect(pillText()).toBe("ctx 42% · wk 100%");
      expect(half("usage")?.dataset.tone).toBe("warning");
      await click(half("usage"));
      expect(detailOf().querySelector('[data-testid="engine-limit-continue"]')).toBeNull();
      expect(detailOf().querySelector('[data-testid="engine-limit-switch"]')).toBeNull();
    });
  });

  it("turns warning from 75% of the sum, quiet below", async () => {
    await mount();
    expect(half("usage")?.dataset.tone).toBe("warning");
    fixture.plan = [provider({ weekly: window(40) })];
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    expect(half("usage")?.dataset.tone).toBe("quiet");
  });

  it("with no account figure there is no pill, the context keeps its own ring; with neither there is no meter", async () => {
    fixture.plan = [provider({ access: "api-key", state: "no-windows", fiveHour: window(null), weekly: window(null) })];
    engineLimits([]);
    await mount();
    expect(half("usage")).toBeNull();
    expect(half("context")?.textContent).toBe("42%");
    expect(half("context")?.getAttribute("aria-label")).toBe("Context: 42% used");
    await mount({ bot: bot({ tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000 } } }] }) });
    expect(half("context")).toBeNull();
    expect(host.querySelector("[data-composer-meter]")).toBeNull();
  });

  // #5372 review, HIGH 1: the dot this meter replaces showed whenever the
  // engine's own limit report said near or reached, with or without a plan
  // window. The pill then draws from that limit, so its line and its
  // actions stay within reach.
  it("with the plan read rejected, an engine at its limit and held still shows the pill, its line, Try again now, Switch engine and See usage", async () => {
    engineLimits([{ ...limit(100, true), held: true }], () => { throw new Error("plan report unreachable"); });
    await mount();
    expect(pillText()).toMatch(/^ctx 42% · wk 100% · back /);
    expect(half("usage")?.dataset.tone).toBe("danger");
    await click(half("usage"));
    expect(detailOf().querySelector("[data-composer-meter-limit]")?.textContent).toContain("Claude: at its limit");
    expect(accountIds()).toEqual(["engine:claude"]);
    expect(detailOf().querySelector('[data-testid="engine-limit-release"]')?.textContent).toBe("Try again now");
    expect(detailOf().querySelector('[data-testid="engine-limit-usage"]')).not.toBeNull();
    await click(detailOf().querySelector('[data-testid="engine-limit-switch"]'));
    expect(modelWindow.open).toHaveBeenCalledWith("scout");
  });

  it("an API key account has no plan window: near its limit the pill reads the engine's own share; under the threshold there is no pill", async () => {
    fixture.plan = [provider({ access: "api-key", state: "no-windows", fiveHour: window(null), weekly: window(null) })];
    engineLimits([limit(93)]);
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 93%");
    expect(half("usage")?.dataset.tone).toBe("warning");
    await click(half("usage"));
    expect(detailOf().querySelector("[data-composer-meter-limit]")?.textContent).toContain("Claude: 93% used");
    await click(half("usage"));
    engineLimits([limit(40)]);
    await settle();
    expect(half("usage")).toBeNull();
  });

  it("a refusal's hold with no window reported shows the pill in danger without a figure it does not have", async () => {
    fixture.plan = [];
    engineLimits([{ ...limit(0, true), usedPercent: null, window: null, resetsAt: null, held: true }]);
    await mount();
    expect(half("usage")).not.toBeNull();
    // #7162: the hold still invents no usage figure; the context keeps its name
    expect(pillText()).toBe("ctx 42%");
    expect(pillText()).not.toMatch(/wk|5h/);
    expect(half("usage")?.dataset.tone).toBe("danger");
    await click(half("usage"));
    expect(detailOf().querySelector('[data-testid="engine-limit-release"]')).not.toBeNull();
  });

  it("D-20261208-033: one row per account with the provider, account, plan, figures, serving marker and star", async () => {
    fixture.plan = [provider(), second()];
    fixture.serves = ["claude", "work"];
    await mount();
    await click(half("usage"));
    const rows = [...detailOf().querySelectorAll<HTMLElement>("[data-usage-account]")];
    expect(rows.map((node) => node.querySelector("[data-usage-account-name]")?.textContent)).toEqual(["Claude", "Claude"]);
    expect(rows[0]!.textContent).toContain("ada@acme.test");
    expect(rows[1]!.textContent).toContain("work@acme.test");
    expect(rows.every((node) => node.textContent?.includes("Max"))).toBe(true);
    expect(rows.map((node) => node.hasAttribute("data-serving"))).toEqual([true, false]);
    expect([...rows[0]!.querySelectorAll("[data-usage-percent]")].map((cell) => cell.textContent)).toEqual(["31%", "89%"]);
    expect(rows[0]!.querySelector('[data-usage-col="back"]')).toBeNull();
    const free = detailOf().querySelector("[data-usage-free]")!;
    expect(free.getAttribute("aria-label")).toBe("Available accounts: 2 of 2");
    expect(free.textContent).toContain("Available accounts");
    expect(free.textContent).toContain("2 of 2");
    expect(detailOf().querySelectorAll("[data-usage-favorite]")).toHaveLength(2);
    expect(detailOf().querySelector("[data-composer-meter-limit]")).toBeNull();
    expect(detailOf().querySelector("p[data-composer-meter-window]")).toBeNull();
  });

  it("describes each free account meter with its own local renewal on focus or hover (#6113)", async () => {
    setLocale("fr");
    const short = "2026-10-31T23:30:00Z";
    const week = "2026-11-01T08:45:00Z";
    fixture.plan = [provider({ fiveHour: window(31, short), weekly: window(89, week) }),
      second({ fiveHour: window(0, "invalid"), weekly: { ...window(11), resetsAt: null } })];
    fixture.serves = ["claude", "work"];
    await mount();
    await click(half("usage"));
    const meters = (id: string) => [...detailOf().querySelectorAll<HTMLElement>(`[data-usage-account="${id}"] [role="meter"]`)];
    const reported = meters("claude");
    expect(reported.map((meter) => meter.tabIndex)).toEqual([0, 0]);
    const descriptions = reported.map((meter) => document.getElementById(meter.getAttribute("aria-describedby")!)?.textContent);
    expect(descriptions).toEqual([short, week].map((stamp) => t("usage.headline.renews", { date: renewalDate(stamp)! })));
    expect(new Set(descriptions).size).toBe(2);
    const resets = detailOf().querySelectorAll("[data-usage-reset]");
    expect(resets).toHaveLength(1);
    expect(resets[0]?.textContent).toContain("45");
    expect(meters("work").map((meter) => meter.getAttribute("aria-describedby"))).toEqual([null, null]);
    expect(detailOf().querySelector('[data-usage-col="back"]')).toBeNull();
  });

  it("M-20261204-029, M-20261204-030: every account is in sight, free ones first, the ones at their limit after; the return time said once per limited account", async () => {
    const free = ["b", "c", "d", "e"].map((id, index) => provider({ id, name: `${id}@acme.test`, instanceId: id, instanceIds: [id], fiveHour: window(0), weekly: window(10 + index) }));
    const full = provider({ id: "z", name: "z@acme.test", instanceId: "z", instanceIds: ["z"], fiveHour: window(5), weekly: window(100) });
    fixture.plan = [full, provider({ weekly: window(60) }), ...free];
    fixture.serves = ["claude", "b", "c", "d", "e", "z"];
    engineLimits([limit(60), { ...limit(100, true), engine: "z", name: "Claude (z)" }]);
    await mount();
    await click(half("usage"));
    expect(accountIds()).toEqual(["claude", "b", "c", "d", "e", "z"]);
    expect(detailOf().querySelector("[data-usage-free]")?.getAttribute("aria-label")).toBe("Available accounts: 5 of 6");
    expect(detailOf().querySelector("[data-usage-free]")?.textContent).toContain("5 of 6");
    expect(detailOf().querySelector("[data-usage-free]")?.getAttribute("title"))
      .toBe("Available: no 5 h or weekly limit reached.");
    expect(detailOf().querySelector("[data-usage-fold]")).toBeNull();
    expect(detailOf().querySelector('[scope="rowgroup"]')).toBeNull();
    expect(new Set([...detailOf().querySelectorAll("[data-usage-provider]")].map((node) => node.getAttribute("data-usage-provider")))).toEqual(new Set(["Claude"]));
    const row = detailOf().querySelector<HTMLElement>('[data-usage-account="z"]')!;
    expect(row.hasAttribute("data-blocked")).toBe(true);
    expect(row.querySelector('[data-usage-col="back"]')?.textContent).not.toBe("");
    // a free account says no return
    expect(detailOf().querySelector('[data-usage-account="b"] [data-usage-col="back"]')).toBeNull();
  });

  it("an account with no 5-hour limit shows a dash in the 5h column", async () => {
    fixture.plan = [provider({ fiveHour: window(null) })];
    await mount();
    await click(half("usage"));
    expect(detailOf().querySelector('[data-usage-col="session-5"]')?.textContent).toBe("-");
    expect(detailOf().querySelector("[data-usage-percent]")?.textContent).toBe("89%");
    // the sentence is the dash's accessible text and its hover, not visible text
    expect(detailOf().textContent).not.toContain("no 5h limit");
    expect(detailOf().querySelector('[data-usage-col="session-5"] [role="img"]')?.getAttribute("aria-label")).toBe("no 5h limit");
    expect(detailOf().querySelector('[data-usage-col="session-5"] [role="img"]')?.getAttribute("title")).toBe("no 5h limit");
    expect(detailOf().querySelector('[data-usage-col="back"]')).toBeNull();
  });

  it("the detail holds the context's tokens and Compact now, which calls the existing compaction", async () => {
    await mount();
    await click(half("usage"));
    const context = detailOf().querySelector("[data-composer-meter-context]")!;
    expect(context.textContent).toContain("Context 84k (42% of 200k)");
    const compact = context.querySelector<HTMLButtonElement>("[data-composer-meter-compact]")!;
    expect(compact.textContent).toBe("Compact now");
    await click(compact);
    expect(fixture.api).toHaveBeenCalledWith("/api/bots/scout/compact", expect.objectContaining({ method: "POST", body: JSON.stringify({ threadId: "t-1" }) }));
  });

  it("keeps the last measured context in view when a left-side meter's bot becomes idle", async () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-composer-meter")) return new DOMRect(80, 420, 88, 24);
      if (this.hasAttribute("data-composer-meter-detail")) return new DOMRect(0, 0, 520, 120);
      return new DOMRect();
    });
    try {
      await mount({ bot: bot({ busy: true }) });
      await click(half("usage"));
      const panel = document.querySelector<HTMLElement>('[data-composer-meter-detail="usage"]')!;
      const reading = panel.querySelector("[data-composer-meter-context] p");
      const compact = panel.querySelector<HTMLButtonElement>("[data-composer-meter-compact]")!;
      expect(reading?.textContent).toBe("Context 84k (42% of 200k)");
      expect(compact.disabled).toBe(true);

      await mount({ bot: bot({ busy: false }) });
      expect(panel.style.left).toBe("8px");
      expect(reading?.textContent).toBe("Context 84k (42% of 200k)");
      expect(compact.disabled).toBe(false);
    } finally {
      rect.mockRestore();
    }
  });

  it("D-20261125-014: the figures and who can serve are read again when the detail opens, then the figures every minute while it stays open", async () => {
    await mount();
    const before = planCalls();
    const pools = () => fixture.api.mock.calls.filter((call) => String(call[0]).includes("/auto-model")).length;
    const poolsBefore = pools();
    fixture.plan = [provider({ weekly: window(93) })];
    await click(half("usage"));
    expect(planCalls()).toBe(before + 1);
    expect(pools()).toBe(poolsBefore + 1);
    expect(pillText()).toBe("ctx 42% · wk 93%");
    fixture.plan = [provider({ weekly: window(95) })];
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await settle();
    expect(planCalls()).toBe(before + 2);
    expect(pillText()).toBe("ctx 42% · wk 95%");
    // closed: no read every minute any more
    await click(half("usage"));
    const closed = planCalls();
    await act(async () => { vi.advanceTimersByTime(3 * 60_000); });
    expect(planCalls()).toBeLessThanOrEqual(closed + 1);
  });

  it("Escape and a press outside close the detail", async () => {
    await mount();
    await click(half("usage"));
    expect(document.activeElement).toBe(detailOf());
    act(() => { detailOf().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(document.querySelector("[data-composer-meter-detail]")).not.toBeNull();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector("[data-composer-meter-detail]")).toBeNull();
    expect(document.activeElement).toBe(half("usage"));
    await click(half("usage"));
    act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(document.querySelector("[data-composer-meter-detail]")).toBeNull();
  });
});

describe("Settings > Appearance: the pill, its shape, the context indicator (M-20261126-106, M-20261126-108)", () => {
  afterEach(() => {
    prefs.usagePillInBar.set("on");
    prefs.usagePillShape.set("circles");
    prefs.contextIndicator.set("on");
  });

  it("each shape draws the same measures and keeps the named percentage", async () => {
    await mount();
    const pill = () => half("usage")!.querySelector<HTMLElement>("[data-usage-pill]")!;
    for (const shape of prefs.USAGE_PILL_SHAPES) {
      act(() => prefs.usagePillShape.set(shape));
      expect(pill().dataset.shape).toBe(shape);
      if (shape === "text") {
        expect(pill().querySelector("svg")).toBeNull();
        expect([...pill().querySelectorAll("[data-measure]")].map((node) => node.textContent)).toEqual(["ctx 42%", "5h 31%", "wk 89%"]);
      } else {
        expect(pill().querySelector("svg")).not.toBeNull();
        expect(pillText()).toBe("ctx 42% · wk 89%");
      }
    }
  });

  const showContext = async (tokens: number, size = 256_000, busy = false) => {
    act(() => prefs.usagePillInBar.set("off"));
    const usage = { turns: 4, input: 100, output: 50, context: { tokens, window: size } };
    await mount({ bot: bot({ busy, tasks: [{ threadId: "t-1", usage }] }) });
    return half("context")!;
  };

  it.each([[28, "quiet"], [49, "quiet"], [50, "warning"], [74, "warning"], [79, "warning"], [80, "danger"], [93, "danger"]] as const)(
    "context indicator at %i percent has the %s tone and names the reading", async (percent, tone) => {
      const trigger = await showContext(percent * 1000, 100_000);
      expect(trigger.dataset.tone).toBe(tone);
      expect(trigger.getAttribute("aria-label")).toBe(`Context: ${percent}% used`);
      expect(trigger.title).toBe(trigger.getAttribute("aria-label"));
      expect(trigger.querySelector("[data-rolling-number]")?.textContent).toBe(`${percent}%`);
    },
  );

  // Happy DOM dispatches key events without the browser's native button activation.
  const pressKey = (key: string, repeat = false, type = "keydown") => {
    const target = document.activeElement!;
    const event = new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true });
    act(() => {
      if (!target.dispatchEvent(event) || !(target instanceof HTMLButtonElement)) return;
      if ((key === "Enter" && type === "keydown") || (key === " " && type === "keyup")) target.click();
    });
  };

  // #7467: focusing the action let the next space in a message request compaction.
  it("opens on the panel, ignores typing after a pointer click and restores focus on Escape", async () => {
    const trigger = await showContext(71_400);
    await click(trigger);
    const panel = document.querySelector('[data-composer-meter-detail="context"]')!;
    expect(panel.textContent).toContain("71.4k / 256k");
    // Keep the raw subtraction and round only for display, like the accounts panel.
    expect(panel.textContent).toContain("28% used · 185k left");
    for (const key of "ok go") {
      pressKey(key);
      pressKey(key, false, "keyup");
    }
    expect(fixture.api.mock.calls.some(([path]) => path === "/api/bots/scout/compact")).toBe(false);
    expect(document.activeElement).toBe(panel);
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(panel.getAttribute("aria-hidden")).toBe("true");
  });

  it.each(["Enter", " "])("opening with %j and repeating it never chooses Compact now", async (key) => {
    const trigger = await showContext(71_400);
    trigger.focus();
    pressKey(key);
    pressKey(key, true);
    pressKey(key, false, "keyup");
    const panel = document.querySelector('[data-composer-meter-detail="context"]')!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-label")).toBe("Context: 28% used");
    expect(document.activeElement).toBe(panel);
    pressKey(key, true);
    pressKey(key, false, "keyup");
    const action = panel.querySelector("button")!;
    action.focus();
    pressKey(key, true);
    expect(fixture.api.mock.calls.some(([path]) => path === "/api/bots/scout/compact")).toBe(false);
    pressKey("Escape");
    expect(document.activeElement).toBe(trigger);
  });

  it("context indicator compacts once and reports the pending request", async () => {
    const trigger = await showContext(71_400);
    await click(trigger);
    const action = document.querySelector<HTMLButtonElement>("[data-composer-meter-compact]")!;
    const request = Promise.withResolvers<unknown>();
    fixture.api.mockImplementationOnce(() => request.promise);
    await click(action);
    // The trigger and disabled action share the same pending label.
    expect(trigger.getAttribute("aria-label")).toBe("Compacting…");
    expect(trigger.textContent).toBe("…");
    expect(action.disabled).toBe(true);
    await click(action);
    expect(fixture.api.mock.calls.filter(([path]) => path === "/api/bots/scout/compact")).toEqual([
      ["/api/bots/scout/compact", { method: "POST", body: JSON.stringify({ threadId: "t-1" }) }],
    ]);
    await act(async () => { request.resolve({}); });
    expect(action.disabled).toBe(false);
  });

  it("context indicator keeps a busy turn disabled and focuses the panel", async () => {
    await click(await showContext(120_000, 100_000, true));
    const panel = document.querySelector('[data-composer-meter-detail="context"]')!;
    expect(panel.textContent).toContain("120% used · 0 left");
    expect(panel.querySelector("button")?.disabled).toBe(true);
    expect(document.activeElement).toBe(panel);
  });

  it("the pill switched off leaves the context's own ring and its detail", async () => {
    act(() => prefs.usagePillInBar.set("off"));
    await mount();
    expect(half("usage")).toBeNull();
    expect(half("context")?.textContent).toBe("42%");
    expect(half("context")?.getAttribute("aria-label")).toBe("Context: 42% used");
    await click(half("context"));
    const detail = document.querySelector('[data-composer-meter-detail="context"]')!;
    // M-20261212-005 splits the old sentence between the header and caption.
    expect(detail.textContent).toContain("Context84k / 200k");
    expect(detail.textContent).toContain("42% used · 116k left");
    expect(detail.querySelector("[data-composer-meter-compact]")).not.toBeNull();
  });

  it("the context indicator switched off leaves two measures and no context figure, and keeps Compact now (#5421 review M4); with the pill off too there is no meter", async () => {
    act(() => prefs.contextIndicator.set("off"));
    await mount();
    expect(half("usage")!.querySelectorAll("svg g")).toHaveLength(2);
    // the context figure stays out of the line; only the account limit is named
    expect(pillText()).toBe("wk 89%");
    expect(half("usage")?.getAttribute("aria-label")).toBe("Usage of every account that can serve this bot: 5h 31% · wk 89%");
    await click(half("usage"));
    const context = detailOf().querySelector("[data-composer-meter-context]")!;
    expect(context.textContent).not.toContain("Context 84k");
    const compact = context.querySelector<HTMLButtonElement>("[data-composer-meter-compact]")!;
    expect(compact.textContent).toBe("Compact now");
    await click(compact);
    expect(fixture.api).toHaveBeenCalledWith("/api/bots/scout/compact", expect.objectContaining({ method: "POST" }));
    act(() => prefs.usagePillInBar.set("off"));
    expect(host.querySelector("[data-composer-meter]")).toBeNull();
  });

  it("#5421 review M4: the pill and the context both hidden, a nearly full context brings its ring back, with Compact now", async () => {
    act(() => prefs.contextIndicator.set("off"));
    act(() => prefs.usagePillInBar.set("off"));
    await mount({ bot: bot({ tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: 170_000, window: 200_000 } } }] }) });
    expect(half("context")?.textContent).toBe("85%");
    expect(half("context")?.getAttribute("aria-label")).toBe("Context: 85% used");
    await click(half("context"));
    expect(document.querySelector('[data-composer-meter-detail="context"] [data-composer-meter-compact]')?.textContent).toBe("Compact now");
  });

  it("#5421 review M3: the pill hidden, a held serving engine brings the pill back with Try again now, never the limit dot (M-20261125-070)", async () => {
    engineLimits([{ ...limit(100, true), held: true }]);
    act(() => prefs.usagePillInBar.set("off"));
    await mount();
    expect(host.querySelector('[data-testid="engine-limit-indicator"]')).toBeNull();
    expect(half("usage")).not.toBeNull();
    await click(half("usage"));
    const release = detailOf().querySelector<HTMLButtonElement>('[data-testid="engine-limit-release"]');
    expect(release?.textContent).toBe("Try again now");
    fixture.api.mockClear();
    await click(release);
    expect(fixture.api).toHaveBeenCalledWith("/api/limit-resets/release", expect.objectContaining({ method: "POST", body: JSON.stringify({ engine: "claude" }) }));
  });

  it("#5421 round 2: a hold of the serving engine shows its pill and Try again now even while other accounts are free", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second()];
    fixture.serves = ["claude", "work"];
    engineLimits([{ ...limit(100, true), held: true }]);
    await mount();
    expect(pillText()).toBe("ctx 42% · wk 56%");
    await click(half("usage"));
    expect(detailOf().querySelector('[data-testid="engine-limit-release"]')).not.toBeNull();
    expect(detailOf().querySelector('[data-testid="engine-limit-switch"]')).toBeNull();
  });

  it("#5421 review M3: the pill hidden and nothing held, no pill and no dot; the pill off reads no pool", async () => {
    act(() => prefs.usagePillInBar.set("off"));
    await mount();
    expect(half("usage")).toBeNull();
    expect(host.querySelector('[data-testid="engine-limit-indicator"]')).toBeNull();
    expect(fixture.api.mock.calls.some((call) => String(call[0]).includes("/auto-model"))).toBe(false);
  });
});
