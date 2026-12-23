// @vitest-environment happy-dom
// The message bar's context and plan limits (#10385, M-20261223-082): two
// rings with a panel each in Claude's layout, one ring and one panel in the
// others. What the pill before them protected stays (#5372, #5406, #5421,
// #6113, #7162, #7467): the server's verdict alone says blocked, no action is
// lost, no figure is made up, and typing after opening never compacts.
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

const { setLocale } = await import("@/lib/i18n");
const limits = await import("@/lib/limit-resets");
const { ComposerMeterScope, ContextMeter, PlanMeter } = await import("./ComposerMeter");
const { interfaceLayoutChoice, INTERFACE_LAYOUT_IDS } = await import("@/lib/interface-layout");
const prefs = await import("@/lib/usage-pill-preferences");
const { atTime } = await import("@/lib/composer-meter");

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
const BOTH = { context: true, plan: true, paired: true };
const mount = async ({ bot: shown = bot(), places = BOTH }: { bot?: never; places?: Record<string, boolean> } = {}) => {
  act(() => root.render(createElement(ComposerMeterScope, {
    bot: shown, threadId: "t-1", places: places as never,
    children: [createElement(ContextMeter, { key: "context" }), createElement(PlanMeter, { key: "plan" })],
  })));
  await settle();
};
const fresh = () => { act(() => root.unmount()); root = createRoot(host); };
/** This conversation at `percent` of a 200k window. */
const at = (percent: number, over: Record<string, unknown> = {}) => bot({ tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: percent * 2_000, window: 200_000 } } }], ...over });
const layout = (id: (typeof INTERFACE_LAYOUT_IDS)[number]) => act(() => interfaceLayoutChoice.set(id));

const half = (name: string) => host.querySelector<HTMLButtonElement>(`[data-composer-meter-half="${name}"]`);
const label = (name: string) => half(name)?.getAttribute("aria-label")?.replace(/ /g, " ") ?? "";
const drawn = (name: string) => half(name)?.querySelector("[data-meter-ring]")?.getAttribute("data-meter-ring");
const words = () => half("context")?.querySelector("[data-meter-words]")?.textContent?.replace(/ /g, " ") ?? "";
const panel = () => document.querySelector<HTMLElement>("[data-composer-meter-detail]:not([data-closing])")!;
/** A time as the rings say it, in the machine's own zone. */
const when = (iso: string) => atTime(Date.parse(iso)).replace(/\u00a0/g, " ");
const week = () => when("2026-10-21T19:40:00Z");
const session = () => when("2026-10-19T17:30:00Z");
const text = (node: Element | null = panel()) => node?.textContent?.replace(/ /g, " ") ?? "";
const action = (name: string) => panel().querySelector<HTMLButtonElement>(`[data-testid="engine-limit-${name}"]`);
const accountRow = (id: string) => panel().querySelector<HTMLElement>(`[data-usage-account="${id}"]`)!;
const accountIds = () => [...panel().querySelectorAll<HTMLElement>("[data-usage-account]")].map((node) => node.dataset.usageAccount);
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
const compactions = () => fixture.api.mock.calls.filter(([path]) => path === "/api/bots/scout/compact");

const second = (over: Partial<PlanProvider> = {}) => provider({ id: "work", name: "work@acme.test", instanceId: "work", instanceIds: ["work"], fiveHour: window(0, "2026-10-19T17:30:00Z"), weekly: window(11), ...over });
const noWindow = () => provider({ access: "api-key", state: "no-windows", fiveHour: window(null), weekly: window(null) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  setLocale("en");
  fixture.dispatch.mockReset();
  modelWindow.open.mockReset();
  fixture.plan = [provider({ weekly: window(44) })];
  fixture.api.mockReset();
  fixture.serves = undefined;
  for (const key of ["sagax.usagePillInBar.v1", "sagax.contextIndicator.v1"]) localStorage.removeItem(key);
  engineLimits([limit(44)]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  prefs.usagePillInBar.set("on");
  prefs.contextIndicator.set("on");
  vi.useRealTimers();
});

describe("Claude's layout: two rings, each with its panel", () => {
  beforeEach(() => layout("claude"));

  it("names each ring, with no abbreviation and no limit dot", async () => {
    await mount();
    expect(label("context")).toBe("Context 84k / 200k (42%)");
    expect(label("usage")).toBe(`Weekly 44% · Resets ${week()}`);
    expect([drawn("context"), drawn("usage")]).toEqual(["42", "44"]);
    expect(host.textContent).toBe("");
    expect(host.querySelector('[data-testid="engine-limit-indicator"]')).toBeNull();
    for (const name of ["context", "usage"]) {
      expect(half(name)?.getAttribute("aria-haspopup")).toBe("dialog");
      expect(half(name)?.getAttribute("aria-expanded")).toBe("false");
    }
  });

  it.each([[16, "quiet"], [58, "quiet"], [74, "quiet"], [75, "warning"], [78, "warning"], [92, "danger"], [100, "danger"], [120, "danger"]] as const)(
    "the context at %i percent: the ring, the figure and the bar share the %s tone", async (percent, tone) => {
      await mount({ bot: at(percent) });
      expect(half("context")?.dataset.tone).toBe(tone);
      expect(drawn("context")).toBe(String(Math.min(100, percent)));
      await click(half("context"));
      const figure = panel().querySelector("[data-composer-meter-context] [data-tone]");
      expect([figure?.getAttribute("data-tone"), figure?.textContent]).toEqual([tone, `${percent}% used`]);
      expect(panel().querySelector('[role="meter"] [data-tone]')?.getAttribute("data-tone")).toBe(tone);
    });

  it("the context's panel: the parts estimated to the unit, the free space, the servers, the person's last compaction", async () => {
    const buckets = { messages: 40, messageBytes: 160_000, prompt: 45_600, tools: 27_200, memory: 8_800, skills: 12_400, agents: 9_600 };
    await mount({ bot: bot({
      messages: [{ id: "c", role: "bot", kind: "compaction", at: NOW - 13 * 3_600_000 }, { id: "m", role: "bot", kind: "text", text: "Done.", at: NOW }],
      tasks: [{ threadId: "t-1", usage: { turns: 4, input: 1, output: 1, context: { tokens: 84_000, window: 200_000, buckets } },
        connectors: { at: NOW, connectors: [{ name: "Tickets", source: "server", state: "connected" }, { name: "Mail", source: "claude", state: "connected" }, { name: "Wiki", source: "personal", state: "reconnect" }] } }],
    }) });
    await click(half("context"));
    const parts = [...panel().querySelectorAll<HTMLElement>("[data-meter-part]")].map((node) => [node.dataset.meterPart, text(node)]);
    expect(parts[0]).toEqual(["messages", "Messages≈ 40k20%"]);
    expect(parts.at(-1)).toEqual(["free", "Free space116k58%"]);
    // every part but the free space, which the model's own total gives, is marked as an estimate
    expect(parts.slice(0, -1).every(([, line]) => line!.includes("≈") && !/\d[.,]\d+%/.test(line!))).toBe(true);
    const servers = panel().querySelector<HTMLButtonElement>("[data-meter-servers]")!;
    expect(text(servers)).toBe("MCP servers of the last turn1");
    await click(servers);
    expect(text()).toContain("Tickets");
    expect(text()).not.toMatch(/Mail|Wiki/);
    expect(text()).toMatch(/Compacted 13 hr\. ago/);
  });

  it("what the server does not send is absent, never made up: no part, no server, no compaction", async () => {
    await mount();
    await click(half("context"));
    expect([...panel().querySelectorAll<HTMLElement>("[data-meter-part]")].map((node) => node.dataset.meterPart)).toEqual(["free"]);
    expect(panel().querySelector("[data-meter-servers]")).toBeNull();
    expect(text()).not.toMatch(/≈|Compacted/);
  });

  it("the auto-compact point is the bot's own setting: Auto follows the server, a point set elsewhere keeps its row", async () => {
    await mount();
    await click(half("context"));
    const select = () => panel().querySelector<HTMLButtonElement>("[data-meter-compact-at] [data-pill-select]")!;
    expect(text(select())).toBe("Auto");
    await click(select());
    const options = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
    expect(options().map((node) => text(node))).toEqual(["Auto", "50%", "75%", "90%"]);
    // the list hangs outside the panel: choosing in it keeps the panel open
    act(() => { options()[2]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    await click(options()[2]!);
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "updateBot", botId: "scout", patch: { compactAt: 0.75 } });
    expect(panel()).not.toBeNull();
    await mount({ bot: bot({ compactAt: 120_000 }) });
    expect(text(select())).toBe("120k");
    await click(select());
    await click(options()[0]!);
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "updateBot", botId: "scout", patch: { compactAt: null } });
  });

  it("nothing measured: the context's ring stays, empty, and its panel says why; no plan, no plan ring", async () => {
    fixture.plan = [];
    engineLimits([]);
    await mount({ bot: bot({ tasks: [{ threadId: "t-1" }] }) });
    expect(half("usage")).toBeNull();
    expect([label("context"), drawn("context")]).toEqual(["Context not measured", "0"]);
    await click(half("context"));
    expect(text()).toContain("Context is measured at the next reply.");
    expect(text()).not.toMatch(/\d%/);
    await mount({ bot: bot({ tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000 } } }] }) });
    expect(text()).toContain("This engine does not report the context's size.");
  });

  it("the plan's panel: one account, its two limits each with its own reset, its plan and its star; See all opens Usage", async () => {
    await mount();
    await click(half("usage"));
    expect(text(panel().querySelector("h2"))).toBe("Plan usage limits · Max");
    expect(accountIds()).toEqual(["claude"]);
    expect(text(accountRow("claude"))).toBe(`Claude · ada@acme.test5-hour sessionResets ${session()}31%WeeklyResets ${week()}44%`);
    expect(accountRow("claude").querySelector("[data-usage-favorite]")).not.toBeNull();
    for (const name of ["continue", "release", "switch", "usage"]) expect(action(name)).toBeNull();
    await click(panel().querySelector("[data-meter-see-all]"));
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "usage" });
    expect(half("usage")?.getAttribute("aria-expanded")).toBe("false");
  });

  // M-20261223-082: "on peut avoir plusieurs comptes d'afficher dans les limites"
  it("several accounts: every one that can serve, the serving one marked, one at its limit with its return, one with no session limit, one with no limit", async () => {
    fixture.plan = [
      provider({ fiveHour: window(62), weekly: window(71) }),
      second({ fiveHour: window(38), weekly: window(100) }),
      provider({ id: "codex", name: "dev@acme.test", driver: "codex", plan: "business", instanceId: "codex", instanceIds: ["codex"], fiveHour: window(null), weekly: window(55) }),
      provider({ id: "key", name: "Key", driver: "grok", plan: null, access: "api-key", state: "no-windows", instanceId: "key", instanceIds: ["key"], fiveHour: window(null), weekly: window(null) }),
    ];
    fixture.serves = ["claude", "work", "codex", "key"];
    engineLimits([limit(71), { ...limit(100, true), engine: "work" }]);
    await mount();
    expect(label("usage")).toBe("Claude Max · Weekly 71% · 3 of 4 accounts available");
    expect([drawn("usage"), half("usage")?.dataset.tone]).toEqual(["71", "quiet"]);
    await click(half("usage"));
    expect(text(panel().querySelector("[data-usage-free]"))).toBe("3 of 4 accounts available");
    expect(accountIds()).toEqual(["claude", "work", "codex", "engine:key"]);
    expect(text(accountRow("claude"))).toContain("Serves this conversation");
    expect(accountRow("claude").querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Serves this conversation");
    expect(text(accountRow("work"))).toContain(`Limit reached · back ${week()}`);
    expect(accountRow("work").hasAttribute("data-blocked")).toBe(true);
    expect(accountRow("work").querySelector('[data-usage-col="week"] [data-tone="danger"]')).not.toBeNull();
    expect(text(accountRow("codex"))).toMatch(/Available.*5-hour sessionNo limitWeekly55%/);
    expect(text(accountRow("engine:key"))).toMatch(/Available · no limit$/);
    expect(panel().querySelectorAll("[data-serving]")).toHaveLength(1);
    expect(panel().querySelectorAll("[data-usage-favorite]")).toHaveLength(3);
    // one of them is stopped, not all: no action
    expect(panel().querySelector("[data-meter-actions]")).toBeNull();
  });

  it("the serving account at its limit while another is free: the ring is the relay's, said in words, and nothing is alarming", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second()];
    fixture.serves = ["claude", "work"];
    engineLimits([limit(100, true)]);
    await mount();
    expect(label("usage")).toBe("Claude Max · work@acme.test takes over · Weekly 11% · 1 of 2 accounts available");
    expect([drawn("usage"), half("usage")?.dataset.tone]).toEqual(["11", "quiet"]);
    await click(half("usage"));
    expect(text(accountRow("work"))).toContain("Takes over");
    expect(text(accountRow("claude"))).toMatch(/Limit reached · back/);
    expect(accountRow("claude").hasAttribute("data-serving")).toBe(true);
    expect(action("switch")).toBeNull();
  });

  it("every account at its limit: a full red ring, the first return, and the limit's actions, each wired", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second({ weekly: window(100, "2026-10-22T03:00:00Z") })];
    fixture.serves = ["claude", "work"];
    engineLimits([limit(100, true), { ...limit(100, true), engine: "work", name: "Claude (work)", resetsAt: Date.parse("2026-10-22T03:00:00Z") }]);
    await mount();
    expect(label("usage")).toBe(`Weekly 100% · Back ${week()}`);
    expect([drawn("usage"), half("usage")?.dataset.tone]).toEqual(["100", "danger"]);
    await click(half("usage"));
    expect(text(action("continue"))).toBe(`Resume automatically ${week()}`);
    expect(action("release")).toBeNull();
    await click(action("continue"));
    expect(fixture.api).toHaveBeenCalledWith("/api/limit-resets/continue", expect.objectContaining({ method: "POST", body: JSON.stringify({ botId: "scout", threadId: "t-1" }) }));
    await click(half("usage"));
    await click(action("switch"));
    expect(modelWindow.open).toHaveBeenCalledWith("scout");
  });

  it("refused by the provider with room left: red, the hold's words, and Try again now", async () => {
    fixture.plan = [provider({ fiveHour: window(96), weekly: window(72) })];
    engineLimits([{ ...limit(96, true), window: "5-hour", held: true, resetsAt: Date.parse("2026-10-19T17:30:00Z") }]);
    await mount();
    expect(label("usage")).toBe(`5-hour session 96% · Back ${session()}`);
    expect([drawn("usage"), half("usage")?.dataset.tone]).toEqual(["100", "danger"]);
    await click(half("usage"));
    expect(text(accountRow("claude"))).toContain(`Limiting requests · back ${session()}`);
    fixture.api.mockClear();
    await click(action("release"));
    expect(fixture.api).toHaveBeenCalledWith("/api/limit-resets/release", expect.objectContaining({ method: "POST", body: JSON.stringify({ engine: "claude" }) }));
  });

  // #5421 review, HIGH 1: "blocked" is the server's limit report, never a window at 100%
  it("#5421 review H1: the week at 100%, Extra Usage free, the report says not blocked: no return, no action", async () => {
    fixture.plan = [provider({ weekly: window(100) })];
    engineLimits([limit(100)]);
    await mount();
    expect(label("usage")).toBe(`Weekly 100% · Resets ${week()}`);
    await click(half("usage"));
    for (const name of ["continue", "release", "switch"]) expect(action(name)).toBeNull();
    expect(accountRow("claude").hasAttribute("data-blocked")).toBe(false);
    expect(panel().querySelector('[data-usage-col="back"]')).toBeNull();
    // the same figure in a layout with one ring is a warning, not a stop
    act(() => { layout("sagax"); });
    await settle();
    expect(half("context")?.dataset.tone).toBe("warning");
  });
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
    layout("claude");
    fixture.plan = [provider({ weekly: window(100) }), codex()];
    fixture.serves = ["claude", "codex"];
  });

  it.each(["pending", "fail"] as const)("the panel opens while the pool is read again (%s): both accounts, no limit action but Try again now", async (next) => {
    pool(["answer", next]);
    await mount();
    const before = label("usage");
    expect(before).toContain("takes over");
    await click(half("usage"));
    expect(label("usage")).toBe(before);
    expect(half("usage")?.dataset.tone).not.toBe("danger");
    expect(accountIds()).toEqual(["claude", "codex"]);
    expect(text(panel().querySelector("[data-usage-free]"))).toBe("1 of 2 accounts available");
    for (const name of ["continue", "switch"]) expect(action(name)).toBeNull();
    // the serving engine's hold keeps its own action
    expect(text(action("release"))).toBe("Try again now");
  });

  it("before the first answer, what the app knows shows, and the whole is never called blocked", async () => {
    pool(["pending"]);
    layout("sagax");
    await mount();
    expect(half("context")?.dataset.tone).toBe("warning");
    expect(words()).toBe("Weekly 100%");
    await click(half("context"));
    for (const name of ["continue", "switch"]) expect(action(name)).toBeNull();
  });

  it("an older server names no pool: the accounts of the serving engine's provider answer", async () => {
    fixture.plan = [provider({ weekly: window(100) }), second(), codex()];
    fixture.serves = undefined;
    engineLimits([]);
    await mount();
    await click(half("usage"));
    expect(accountIds()).toEqual(["claude", "work"]);
  });

  it("an answer without its lists (an older or partial server) still draws the rings", async () => {
    fixture.plan = [provider({ weekly: window(44) })];
    fixture.api.mockImplementation(async (path: unknown) => (typeof path === "string" && path.includes("/auto-model") ? {} : answer(path, () => ({ providers: fixture.plan }), [])));
    limits.rememberLimits({ checkedAt: NOW, engines: [] });
    await mount();
    expect(drawn("usage")).toBe("44");
  });
});

describe.each(["sagax", "grok", "dots"] as const)("%s: one ring, one panel", (id) => {
  beforeEach(() => layout(id));

  it("shows this conversation at rest, with both measures in its name, and no word", async () => {
    await mount({ bot: at(58) });
    expect(half("usage")).toBeNull();
    expect(label("context")).toBe(`Context 116k / 200k (58%). Weekly 44% · Resets ${week()}`);
    expect([drawn("context"), half("context")?.dataset.tone, words()]).toEqual(["58", "quiet", ""]);
    await click(half("context"));
    expect(panel().getAttribute("aria-label")).toBe("Context and plan limits");
    expect([...panel().querySelectorAll<HTMLElement>("[data-meter-section]")].map((node) => node.dataset.meterSection)).toEqual(["context", "usage"]);
    expect(text()).toContain("58%116k of 200k tokens");
    expect(text(accountRow("claude"))).toBe(`Claude Max · ada@acme.test5-hour session31%Resets ${session()}Weekly44%Resets ${week()}`);
  });

  it.each([[16, "quiet", ""], [78, "warning", "Conversation almost full"], [92, "warning", "Conversation almost full"], [100, "danger", "Conversation full"]] as const)(
    "the context at %i percent is %s, in words from 75%", async (percent, tone, said) => {
      await mount({ bot: at(percent) });
      expect([half("context")?.dataset.tone, words()]).toEqual([tone, said]);
      await click(half("context"));
      const figure = panel().querySelector("[data-composer-meter-context] [data-tone]");
      expect([figure?.getAttribute("data-tone"), figure?.textContent]).toEqual([tone, `${percent}%`]);
    });

  it("the plan takes the ring once it presses more, and opens the panel", async () => {
    fixture.plan = [provider({ weekly: window(91) })];
    engineLimits([limit(91)]);
    await mount({ bot: at(31) });
    expect([drawn("context"), half("context")?.dataset.tone, words()]).toEqual(["91", "warning", "Weekly 91%"]);
    await click(half("context"));
    expect([...panel().querySelectorAll<HTMLElement>("[data-meter-section]")].map((node) => node.dataset.meterSection)).toEqual(["usage", "context"]);
    expect(text(accountRow("claude"))).toContain(`91%Weekly · resets ${week()}`);
    // the conversation presses as much: it leads again
    fresh();
    await mount({ bot: at(78) });
    expect(words()).toBe("Conversation almost full");
  });

  it("the plan at 100%, with its return: the words, the actions, and Compact still in reach", async () => {
    fixture.plan = [provider({ weekly: window(100) })];
    engineLimits([limit(100, true)]);
    await mount({ bot: at(31) });
    expect([half("context")?.dataset.tone, words()]).toEqual(["danger", `Back ${week()}`]);
    await click(half("context"));
    expect(text(action("continue"))).toBe(`Resume automatically ${week()}`);
    expect(action("switch")).not.toBeNull();
    expect(panel().querySelector("[data-composer-meter-compact]")).not.toBeNull();
  });

  it("several accounts in the same panel, one at its limit: the ring stays quiet", async () => {
    fixture.plan = [provider({ fiveHour: window(62), weekly: window(71) }), second({ weekly: window(100) }), provider({ id: "codex", name: "dev@acme.test", driver: "codex", instanceId: "codex", instanceIds: ["codex"], fiveHour: window(null), weekly: window(55) })];
    fixture.serves = ["claude", "work", "codex"];
    engineLimits([{ ...limit(100, true), engine: "work" }]);
    await mount({ bot: at(58) });
    expect([half("context")?.dataset.tone, words()]).toEqual(["quiet", ""]);
    await click(half("context"));
    expect(text(panel().querySelector("[data-usage-free]"))).toBe("2 of 3 accounts available");
    expect(accountIds()).toEqual(["claude", "work", "codex"]);
    expect(text(accountRow("work"))).toMatch(/Limit reached · back/);
    expect(text(accountRow("codex"))).toMatch(/5-hour sessionNo limit/);
  });

  it("nothing measured and no plan: an empty ring, and the panel says both", async () => {
    fixture.plan = [];
    engineLimits([]);
    await mount({ bot: bot({ tasks: [{ threadId: "t-1", usage: { turns: 2, input: 1, output: 1 } }] }) });
    expect([drawn("context"), label("context")]).toEqual(["0", "Context not measured"]);
    await click(half("context"));
    expect(text()).toContain("This engine does not report the context's size.");
    expect(text()).toContain("This engine reports no limit.");
  });

  it("Show details opens the parts and the auto-compact point in place, and folds them away", async () => {
    await mount();
    await click(half("context"));
    const more = () => panel().querySelector<HTMLButtonElement>("[data-meter-more]")!;
    expect(panel().querySelector("[data-meter-parts]")).toBeNull();
    await click(more());
    expect([text(more()), more().getAttribute("aria-expanded")]).toEqual(["Hide details", "true"]);
    expect(panel().querySelector("[data-meter-parts]")).not.toBeNull();
    expect(panel().querySelector("[data-meter-compact-at]")).not.toBeNull();
    await click(more());
    await act(async () => { vi.advanceTimersByTime(60); });
    expect(panel().querySelector("[data-meter-parts]")).toBeNull();
  });

  it("moved apart, the plan has its own ring and panel, and the context's panel is the conversation's alone", async () => {
    await mount({ places: { context: true, plan: true, paired: false } });
    expect([drawn("context"), drawn("usage")]).toEqual(["42", "44"]);
    await click(half("context"));
    expect(panel().querySelector('[data-meter-section="usage"]')).toBeNull();
    await click(half("usage"));
    expect(accountIds()).toEqual(["claude"]);
    // the two are never open together
    expect(document.querySelectorAll("[data-composer-meter-detail]:not([data-closing])")).toHaveLength(1);
  });
});

describe("what the pill showed is still in reach", () => {
  it("Grok leaves a rounded zero context out and keeps the account's limits", async () => {
    const tiny = bot({ tasks: [{ threadId: "t-1", usage: { turns: 1, input: 1, output: 1, context: { tokens: 10, window: 200_000 } } }] });
    layout("grok");
    await mount({ bot: tiny });
    expect(label("context")).toBe(`Weekly 44% · Resets ${week()}`);
    await click(half("context"));
    expect(text()).not.toContain("0%of");
    expect([...panel().querySelectorAll<HTMLElement>("[data-meter-section]")].map((node) => node.dataset.meterSection)).toEqual(["usage"]);
    act(() => prefs.usagePillInBar.set("off"));
    await settle();
    expect(half("context")).toBeNull();
    await mount();
    expect(half("context")).not.toBeNull();
  });

  // #5372 review, HIGH 1: the engine's own limit report draws the plan when no plan window does
  it("with the plan read rejected, an engine at its limit and held still shows it, its line, Try again now and Switch engine", async () => {
    engineLimits([{ ...limit(100, true), held: true }], () => { throw new Error("plan report unreachable"); });
    await mount();
    expect([half("context")?.dataset.tone, words()]).toEqual(["danger", `Back ${week()}`]);
    await click(half("context"));
    expect(panel().querySelector("[data-composer-meter-limit]")?.textContent).toContain("Claude: at its limit");
    expect(accountIds()).toEqual(["engine:claude"]);
    // the report names the week alone: nothing is said of a session
    expect(text(accountRow("engine:claude"))).not.toContain("session");
    expect(text(action("release"))).toBe("Try again now");
    await click(action("switch"));
    expect(modelWindow.open).toHaveBeenCalledWith("scout");
  });

  it("an API key account has no plan window: near its limit the engine's own share shows; under the threshold there is no plan", async () => {
    fixture.plan = [noWindow()];
    engineLimits([limit(93)]);
    await mount();
    expect(words()).toBe("Weekly 93%");
    await click(half("context"));
    expect(panel().querySelector("[data-composer-meter-limit]")?.textContent).toContain("Claude: 93% used");
    act(() => engineLimits([limit(40)]));
    await settle();
    expect(words()).toBe("");
    expect(text()).toContain("This engine reports no limit.");
    expect(label("context")).toBe("Context 84k / 200k (42%)");
  });

  it("a refusal's hold with no window reported is a full red ring without a figure it does not have", async () => {
    fixture.plan = [];
    engineLimits([{ ...limit(0, true), usedPercent: null, window: null, resetsAt: null, held: true }]);
    await mount();
    expect([drawn("context"), half("context")?.dataset.tone, words()]).toEqual(["100", "danger", "Limit reached"]);
    expect(label("context")).not.toMatch(/Weekly|session/);
    await click(half("context"));
    expect(text(accountRow("engine:claude"))).toMatch(/Limiting requests/);
    expect(action("release")).not.toBeNull();
  });

  it("the only room left is an engine with no window: it is named, with no figure made up", async () => {
    layout("claude");
    fixture.plan = [provider({ weekly: window(100) })];
    fixture.serves = ["claude", "local"];
    engineLimits([limit(100, true), { ...limit(0), engine: "local", name: "Ollama", driver: "" as never, usedPercent: null, window: null }]);
    await mount();
    expect(label("usage")).toBe("Ollama takes over · 1 of 2 accounts available");
    expect(drawn("usage")).toBe("0");
  });

  it("free accounts first, the ones at their limit after, whatever their number", async () => {
    const free = ["b", "c", "d", "e"].map((name, index) => provider({ id: name, name: `${name}@acme.test`, instanceId: name, instanceIds: [name], fiveHour: window(0), weekly: window(10 + index) }));
    fixture.plan = [provider({ id: "z", name: "z@acme.test", instanceId: "z", instanceIds: ["z"], fiveHour: window(5), weekly: window(100) }), provider({ weekly: window(60) }), ...free];
    fixture.serves = ["claude", "b", "c", "d", "e", "z"];
    engineLimits([limit(60), { ...limit(100, true), engine: "z", name: "Claude (z)" }]);
    await mount();
    await click(half("context"));
    expect(accountIds()).toEqual(["claude", "b", "c", "d", "e", "z"]);
    expect(text(panel().querySelector("[data-usage-free]"))).toBe("5 of 6 accounts available");
  });

  it("each limit says its own reset, in the reader's language; an unknown one says none (#6113)", async () => {
    setLocale("fr");
    layout("claude");
    fixture.plan = [provider({ fiveHour: window(31, "2026-10-19T17:30:00Z"), weekly: window(89, "2026-10-21T19:40:00Z") }), second({ fiveHour: window(0, "invalid"), weekly: { ...window(11), resetsAt: null } })];
    fixture.serves = ["claude", "work"];
    await mount();
    expect(label("usage")).toBe("Claude Max · Semaine 89 % · 2 comptes sur 2 disponibles");
    await click(half("usage"));
    expect(text(panel().querySelector("h2"))).toBe("Limites de ton forfait");
    expect([...accountRow("claude").querySelectorAll("[data-usage-reset]")].map((node) => text(node))).toEqual([`Remise à zéro ${session()}`, `Remise à zéro ${week()}`]);
    expect(accountRow("work").querySelectorAll("[data-usage-reset]")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/\bctx\b|\bwk\b|\bsem\./);
  });

  it("D-20261125-014: the figures and who can serve are read again when a panel opens, then the figures every minute while it stays open", async () => {
    await mount();
    const before = planCalls();
    const pools = () => fixture.api.mock.calls.filter((call) => String(call[0]).includes("/auto-model")).length;
    const poolsBefore = pools();
    fixture.plan = [provider({ weekly: window(93) })];
    await click(half("context"));
    expect(planCalls()).toBe(before + 1);
    expect(pools()).toBe(poolsBefore + 1);
    expect(words()).toBe("Weekly 93%");
    fixture.plan = [provider({ weekly: window(95) })];
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await settle();
    expect(planCalls()).toBe(before + 2);
    expect(words()).toBe("Weekly 95%");
    // closed: no read every minute any more
    await click(half("context"));
    const closed = planCalls();
    await act(async () => { vi.advanceTimersByTime(3 * 60_000); });
    expect(planCalls()).toBeLessThanOrEqual(closed + 1);
  });

  it("another conversation than the one on screen offers no compaction", async () => {
    await mount({ bot: bot({ threadId: "t-main" }) });
    await click(half("context"));
    expect(panel().querySelector("[data-composer-meter-compact]")).toBeNull();
  });
});

describe("the keyboard and compacting", () => {
  // Happy DOM dispatches key events without the browser's native button activation.
  const pressKey = (key: string, repeat = false, type = "keydown", shiftKey = false) => {
    const target = document.activeElement!;
    const event = new KeyboardEvent(type, { key, repeat, shiftKey, bubbles: true, cancelable: true });
    act(() => {
      if (!target.dispatchEvent(event) || !(target instanceof HTMLButtonElement)) return;
      if ((key === "Enter" && type === "keydown") || (key === " " && type === "keyup")) target.click();
    });
  };

  // #7467: focusing the action let the next space in a message request compaction.
  it.each(["claude", "sagax"] as const)("%s: opens on the panel, ignores typing, keeps Tab inside, and Escape gives the focus back to the ring", async (id) => {
    layout(id);
    await mount();
    const ring = half("context")!;
    await click(ring);
    expect(document.activeElement).toBe(panel());
    for (const key of "ok go") {
      pressKey(key);
      pressKey(key, false, "keyup");
    }
    expect(compactions()).toHaveLength(0);
    const stops = [...panel().querySelectorAll<HTMLElement>("button:not(:disabled)")];
    pressKey("Tab");
    expect(document.activeElement).toBe(stops[0]);
    pressKey("Tab", false, "keydown", true);
    expect(document.activeElement).toBe(stops.at(-1));
    pressKey("Tab");
    expect(document.activeElement).toBe(stops[0]);
    const closing = panel();
    pressKey("Escape");
    expect(document.activeElement).toBe(ring);
    expect(ring.getAttribute("aria-expanded")).toBe("false");
    // the panel leaves as a picture of itself: nobody can reach it
    expect(closing.getAttribute("aria-hidden")).toBe("true");
    expect(closing.hasAttribute("inert")).toBe(true);
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(document.querySelector("[data-composer-meter-detail]")).toBeNull();
  });

  it("a press outside closes the panel, a press inside does not", async () => {
    await mount();
    await click(half("context"));
    act(() => { panel().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(panel()).not.toBeNull();
    act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(panel()).toBeNull();
  });

  it.each(["Enter", " "])("opening with %j and repeating it never chooses Compact", async (key) => {
    await mount();
    half("context")!.focus();
    pressKey(key);
    pressKey(key, true);
    pressKey(key, false, "keyup");
    expect(document.activeElement).toBe(panel());
    pressKey(key, true);
    pressKey(key, false, "keyup");
    panel().querySelector<HTMLElement>("[data-composer-meter-compact]")!.focus();
    pressKey(key, true);
    expect(compactions()).toHaveLength(0);
  });

  it("compacts once, and the ring says so while the request is pending", async () => {
    await mount();
    await click(half("context"));
    const compact = panel().querySelector<HTMLButtonElement>("[data-composer-meter-compact]")!;
    const request = Promise.withResolvers<unknown>();
    fixture.api.mockImplementationOnce(() => request.promise);
    await click(compact);
    expect(label("context")).toMatch(/^Compacting…/);
    expect(compact.disabled).toBe(true);
    await click(compact);
    expect(compactions()).toEqual([["/api/bots/scout/compact", { method: "POST", body: JSON.stringify({ threadId: "t-1" }) }]]);
    await act(async () => { request.resolve({}); });
    expect(compact.disabled).toBe(false);
  });

  it("keeps the last measured context while the bot works, Compact disabled until it is idle", async () => {
    await mount({ bot: bot({ busy: true }) });
    await click(half("context"));
    const reading = panel().querySelector("[data-composer-meter-context]");
    const compact = panel().querySelector<HTMLButtonElement>("[data-composer-meter-compact]")!;
    expect([text(reading), compact.disabled]).toEqual(["42%84k of 200k tokens", true]);
    await mount({ bot: bot({ busy: false }) });
    expect([text(reading), compact.disabled]).toEqual(["42%84k of 200k tokens", false]);
  });
});

describe("Settings > Appearance and the Customize mode: each of the two shows, hides and comes back on its own (M-20261126-106, M-20261220-058)", () => {
  it.each(["claude", "sagax"] as const)("%s: the plan off leaves the context's ring and its panel, and reads no pool", async (id) => {
    layout(id);
    act(() => prefs.usagePillInBar.set("off"));
    await mount();
    expect(half("usage")).toBeNull();
    expect(label("context")).toBe("Context 84k / 200k (42%)");
    expect(fixture.api.mock.calls.some((call) => String(call[0]).includes("/auto-model"))).toBe(false);
    await click(half("context"));
    expect(panel().querySelector("[data-usage-account]")).toBeNull();
    expect(panel().querySelector("[data-composer-meter-compact]")).not.toBeNull();
  });

  it.each(["claude", "sagax"] as const)("%s: the context off leaves the plan's ring, with Compact now in its panel (#5421 review M4)", async (id) => {
    layout(id);
    act(() => prefs.contextIndicator.set("off"));
    await mount();
    expect(half("context")).toBeNull();
    await click(half("usage"));
    expect(text()).not.toContain("84k");
    await click(panel().querySelector("[data-composer-meter-compact]"));
    expect(compactions()).toHaveLength(1);
    act(() => prefs.usagePillInBar.set("off"));
    await settle();
    expect(host.querySelector("[data-composer-meter]")).toBeNull();
  });

  it("#5421 review M4: both off, a nearly full context brings its ring back, with Compact", async () => {
    act(() => prefs.contextIndicator.set("off"));
    act(() => prefs.usagePillInBar.set("off"));
    await mount({ bot: at(85) });
    expect(label("context")).toContain("(85%)");
    await click(half("context"));
    expect(panel().querySelector("[data-composer-meter-compact]")).not.toBeNull();
  });

  it("#5421 review M3: the plan off, a held serving engine brings it back with Try again now, never the limit dot (M-20261125-070)", async () => {
    engineLimits([{ ...limit(100, true), held: true }]);
    act(() => prefs.usagePillInBar.set("off"));
    await mount();
    expect(host.querySelector('[data-testid="engine-limit-indicator"]')).toBeNull();
    await click(half("context"));
    expect(text(action("release"))).toBe("Try again now");
    fresh();
    layout("claude");
    await mount();
    await click(half("usage"));
    expect(action("release")).not.toBeNull();
  });

  it("hidden by the Customize mode, an element stays out of the bar; the one ring's panel still says a stop", async () => {
    await mount({ places: { context: true, plan: false, paired: false } });
    expect(half("usage")).toBeNull();
    expect(label("context")).toBe("Context 84k / 200k (42%)");
    fresh();
    await mount({ places: { context: false, plan: true, paired: false } });
    expect(half("context")).toBeNull();
    expect(half("usage")).not.toBeNull();
    fresh();
    fixture.plan = [provider({ weekly: window(100) })];
    engineLimits([{ ...limit(100, true), held: true }]);
    await mount({ places: { context: true, plan: false, paired: false } });
    await click(half("context"));
    expect(action("release")).not.toBeNull();
  });

  it("while customizing, both rings show, even with nothing to say, and no panel opens", async () => {
    fixture.plan = [];
    engineLimits([]);
    await mount({ bot: bot({ tasks: [{ threadId: "t-1" }] }), places: { ...BOTH, customizing: true } });
    expect([drawn("context"), drawn("usage")]).toEqual(["0", "0"]);
    await click(half("context"));
    expect(panel()).toBeNull();
  });
});
