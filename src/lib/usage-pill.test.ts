// The usage pill's rules (owner 2026-11-26, M-20261126-096, M-20261126-099,
// #5406): a sum of every account that can serve the bot, a named percentage,
// "back" only when everything is blocked, and the detail's rows.
import { beforeEach, describe, expect, it } from "vitest";

import type { EngineLimit } from "../../shared/limit-reset";
import { setLocale } from "./i18n";
import type { PlanRow, PlanWindow } from "./plan-usage";
import { accountDetails, accountsUsage, accountWords, allAccounts, backText, resetClock, servingAccounts, usageCumul, usageDetailLayout, usagePill, type UsageAccount } from "./usage-pill";

const NOW = Date.parse("2026-11-26T19:35:00Z");
const SAT = "2026-11-29T02:00:00Z"; // Saturday 21:00 in Toronto
const window = (used: number | null, resetsAt: string | null = SAT): PlanWindow => ({ available: used !== null, usedPercent: used, remainingPercent: used === null ? null : 100 - used, resetsAt: used === null ? null : resetsAt });
const row = (id: string, fiveHour: number | null, weekly: number | null, over: Partial<PlanRow> = {}): PlanRow => ({
  id, name: `${id}@acme.test`, driver: "claude", plan: null, state: "windows", access: "subscription", instanceId: id, instanceIds: [id],
  message: null, fiveHour: window(fiveHour, "2026-11-26T22:00:00Z"), weekly: window(weekly), extra: [], models: [], ...over,
});
const limit = (engine: string, over: Partial<EngineLimit> = {}): EngineLimit => ({ engine, name: engine, driver: "claude", window: "weekly", usedPercent: 40, resetsAt: null, blocked: false, ...over });
/** The limit report's verdict: this engine refuses work until `resetsAt`. */
const blockedAt = (engine: string, resetsAt: string, over: Partial<EngineLimit> = {}): EngineLimit => limit(engine, { usedPercent: 100, resetsAt: Date.parse(resetsAt), blocked: true, ...over });
const pill = (accounts: readonly UsageAccount[]) => usagePill({ accounts, now: NOW, locale: "en-CA", timeZone: "America/Toronto" });
const ids = (accounts: readonly UsageAccount[]) => accounts.map((account) => account.id);

beforeEach(() => setLocale("en"));

describe("the sum of every account that can serve the bot (M-20261126-096)", () => {
  it("uses the limit report reset only for the engine window it names (#6113)", () => {
    const at = Date.parse(SAT);
    const fallback = (kind: EngineLimit["window"], resetsAt: number | null = at) => servingAccounts({
      rows: [], engine: "a", now: NOW, limits: [limit("a", { usedPercent: 93, window: kind, resetsAt })],
    })[0]!;
    expect(fallback("5-hour")).toMatchObject({ fiveHourResetsAt: at, weeklyResetsAt: undefined, backAt: null });
    expect(fallback("weekly")).toMatchObject({ fiveHourResetsAt: undefined, weeklyResetsAt: at });
    expect(fallback("other")).toMatchObject({ otherWindow: true, fiveHourResetsAt: undefined, weeklyResetsAt: at });
    for (const stamp of [NOW, NOW - 1, null, Infinity]) expect(fallback("weekly", stamp).weeklyResetsAt).toBeUndefined();
  });

  it("keeps a refusal ending on December 2 separate from a window renewing on December 4 (#6113)", () => {
    const weekly = "2026-12-04T18:00:00Z";
    const backAt = Date.parse("2026-12-02T16:00:00Z");
    const held = limit("a", { window: "weekly", usedPercent: 100, blocked: true, held: true, resetsAt: backAt });
    const input = { engine: "a", limits: [held], now: NOW };
    expect(servingAccounts({ ...input, rows: [row("a", null, 93, { weekly: window(93, weekly) })] })[0])
      .toMatchObject({ weeklyResetsAt: Date.parse(weekly), backAt });

    expect(servingAccounts({ ...input, rows: [] })[0]).toMatchObject({ weekly: 100, weeklyResetsAt: undefined, backAt });
    // A refusal layered on a full session can change its return without setting held.
    const combined = limit("a", { window: "5-hour", blocked: true, usedPercent: 100, resetsAt: backAt });
    expect(servingAccounts({ ...input, rows: [], limits: [combined] })[0])
      .toMatchObject({ fiveHour: 100, fiveHourResetsAt: undefined, backAt });
  });

  it("one account: its own figures, the fuller limit named", () => {
    const values = pill(servingAccounts({ rows: [row("a", 20, 44)], engine: "a", now: NOW }));
    expect(values).toMatchObject({ week: 44, fiveHour: 20, named: { window: "weekly", percent: 44 }, blocked: false, free: 1, total: 1, tone: "quiet" });
    expect(values.text).toBe("wk 44%");
  });

  it("names the short session when it is the fuller one", () => {
    expect(pill(servingAccounts({ rows: [row("a", 81, 12)], engine: "a", now: NOW })).text).toBe("5h 81%");
  });

  it("never says 100% while the serving account is held and another can take over", () => {
    const accounts = servingAccounts({ rows: [row("a", 12, 100), row("b", 0, 18)], serves: ["a", "b"], engine: "a", limits: [blockedAt("a", SAT)], now: NOW });
    const values = pill(accounts);
    // the held account brings no room: 100% in both of its windows
    expect(values).toMatchObject({ week: 59, fiveHour: 50, blocked: false, free: 1, total: 2 });
    expect(values.text).toBe("wk 59%");
    expect(values.back).toBe("");
  });

  it("three accounts, all held for the week: 100%, blocked, and the first return the limit report gives", () => {
    const rows = [row("a", 12, 100), row("b", 23, 100), row("c", 1, 100)];
    const held = [blockedAt("a", SAT), blockedAt("b", "2026-11-29T06:00:00Z"), blockedAt("c", "2026-12-01T19:29:00Z")];
    const values = pill(servingAccounts({ rows, serves: ["a", "b", "c"], engine: "a", limits: held, now: NOW }));
    expect(values).toMatchObject({ week: 100, fiveHour: 100, blocked: true, free: 0, total: 3, tone: "danger", backAt: Date.parse(SAT) });
    expect(values.text).toBe("wk 100% · back Sat 9 p.m.");
  });

  it("ten accounts, three of them held: the mean stays under the half, nothing blocked, no return said", () => {
    const rows = [
      ...["a", "b", "c"].map((id) => row(id, 60, 100)),
      ...["d", "e", "f", "g", "h", "i", "j"].map((id) => row(id, 0, 20)),
    ];
    const accounts = servingAccounts({ rows, serves: rows.map((entry) => entry.id), engine: "d", limits: ["a", "b", "c"].map((id) => blockedAt(id, SAT)), now: NOW });
    const values = pill(accounts);
    expect(values).toMatchObject({ week: 44, fiveHour: 30, blocked: false, free: 7, total: 10, tone: "quiet", backAt: null });
    expect(values.text).toBe("wk 44%");
  });

  it("an account with no 5-hour limit is out of that window's sum, and a pool with none has no session figure", () => {
    const mixed = servingAccounts({ rows: [row("a", 80, 10), row("codex", null, 55, { driver: "codex" })], serves: ["a", "codex"], engine: "a", now: NOW });
    expect(usageCumul(mixed)).toMatchObject({ fiveHour: { used: 80, live: true }, weekly: { used: 32.5, live: true } });
    expect(pill(mixed).text).toBe("5h 80%");
    const none = servingAccounts({ rows: [row("codex", null, 55, { driver: "codex" })], engine: "codex", now: NOW });
    expect(pill(none)).toMatchObject({ fiveHour: null, week: 55, named: { window: "weekly", percent: 55 } });
  });

  it("a rounding never says 100% before every account is full", () => {
    const rows = [row("a", 0, 100), row("b", 0, 100), row("c", 0, 99.5)];
    const values = pill(allAccounts(rows, [blockedAt("a", SAT), blockedAt("b", SAT)], NOW));
    expect(values).toMatchObject({ week: 99, blocked: false });
  });

  it("turns warning from 75% and has no figure with no account", () => {
    expect(pill(allAccounts([row("a", 10, 75)], [], NOW)).tone).toBe("warning");
    expect(pill(allAccounts([row("a", 10, 74)], [], NOW)).tone).toBe("quiet");
    expect(pill([])).toMatchObject({ week: null, fiveHour: null, named: null, blocked: false, text: "", total: 0, freeEngine: null });
  });

  it("says the figure and the return in the reader's language", () => {
    setLocale("fr");
    const blocked = usagePill({ accounts: allAccounts([row("a", 12, 100)], [blockedAt("a", SAT)], NOW), now: NOW, locale: "fr-CA", timeZone: "America/Toronto" });
    expect(blocked.text).toBe("sem. 100 % · retour sam. 21 h");
    expect(usagePill({ accounts: allAccounts([row("a", 20, 4)], [], NOW), now: NOW }).text).toBe("5 h 20 %");
    expect(backText(Date.parse("2026-12-01T19:29:00Z"), "fr-CA", "America/Toronto")).toBe("mar. 14 h 29");
    const now = Date.parse("2026-11-26T15:00:00Z");
    expect(resetClock(Date.parse("2026-11-26T19:20:00Z"), now, "en-US", "America/Toronto")).toBe("2:20 PM");
    expect(resetClock(Date.parse("2026-11-28T21:00:00Z"), now, "en-US", "America/Toronto")).toBe("Sat 4 PM");
    // midnight keeps its hour: only the zero minutes go
    expect(resetClock(Date.parse("2026-11-28T05:00:00Z"), now, "fr-CA", "America/Toronto").replace(/\s/g, " ")).toBe("sam. 00 h");
  });

  it("keeps the fullest account’s actual readings even when blocked", () => {
    const values = accountsUsage([row("a", 12, 100), row("b", 0, 18)], [blockedAt("a", SAT)], NOW);
    expect(values).toMatchObject({ week: 100, fiveHour: 12, named: { percent: 100 } });
  });
});

// #5421 review, HIGH 1: "blocked" is the limit report's verdict, never a
// window's figure: Claude goes on past a full window on its Extra Usage
// (claudeHasExtraUsageRoom), and a turn that worked clears a stale reading.
describe("blocked only when the server says so (#5421 review H1)", () => {
  it("one Claude account, its week at 100%, Extra Usage free, the report says not blocked: no danger, no return", () => {
    const accounts = servingAccounts({ rows: [row("a", 12, 100)], engine: "a", limits: [limit("a", { usedPercent: 100, resetsAt: Date.parse(SAT), blocked: false })], now: NOW });
    expect(accounts[0]).toMatchObject({ blocked: false, backAt: null });
    const values = pill(accounts);
    expect(values).toMatchObject({ week: 100, blocked: false, backAt: null, back: "", tone: "warning", free: 1 });
    expect(values.text).toBe("wk 100%");
  });

  it("a window at 100% with no entry in the limit report is not blocked either", () => {
    const values = pill(servingAccounts({ rows: [row("a", 100, 10)], engine: "a", now: NOW }));
    expect(values).toMatchObject({ blocked: false, back: "", tone: "warning" });
  });

  it("the return is the limit report's, not the window's", () => {
    const accounts = servingAccounts({ rows: [row("a", 12, 100)], engine: "a", limits: [blockedAt("a", "2026-12-01T19:29:00Z")], now: NOW });
    expect(accounts[0]).toMatchObject({ blocked: true, backAt: Date.parse("2026-12-01T19:29:00Z") });
  });
});

// #5421 review, MEDIUM 1: a blocked account brings no room, in any window.
describe("a blocked account counts as full in every window it has (#5421 review M1)", () => {
  it("A (5h 100, wk 10) and B (5h 5, wk 100), both blocked: 100% and the first return", () => {
    const rows = [row("a", 100, 10), row("b", 5, 100)];
    const values = pill(servingAccounts({ rows, serves: ["a", "b"], engine: "a", limits: [blockedAt("a", "2026-11-26T22:00:00Z"), blockedAt("b", SAT)], now: NOW }));
    expect(values).toMatchObject({ blocked: true, week: 100, fiveHour: 100, backAt: Date.parse("2026-11-26T22:00:00Z"), tone: "danger" });
    expect(values.text).toBe("wk 100% · back Thu 5 p.m.");
  });

  it("nine of ten blocked on mixed windows, one free at 50/50: about 5% of the room left", () => {
    const blocked = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id, index) => row(id, index % 2 ? 100 : 20, index % 2 ? 30 : 100));
    const rows = [...blocked, row("j", 50, 50)];
    const values = pill(servingAccounts({ rows, serves: rows.map((entry) => entry.id), engine: "j", limits: blocked.map((entry) => blockedAt(entry.id, SAT)), now: NOW }));
    expect(values).toMatchObject({ week: 95, fiveHour: 95, blocked: false, free: 1, total: 10, tone: "warning" });
    expect(values.text).toBe("wk 95%");
  });

  it("two accounts the limit report holds, their windows at 40%: blocked, 100%", () => {
    const rows = [row("a", 40, 40), row("b", 40, 40)];
    const values = pill(servingAccounts({ rows, serves: ["a", "b"], engine: "a", limits: [blockedAt("a", SAT), blockedAt("b", SAT)], now: NOW }));
    expect(values).toMatchObject({ blocked: true, week: 100, fiveHour: 100 });
    expect(values.text).toBe("wk 100% · back Sat 9 p.m.");
  });

  it("Claude (5h 90, wk 20) free and Codex blocked at its week: the free account's session is named", () => {
    const rows = [row("a", 90, 20), row("codex", null, 100, { driver: "codex" })];
    const values = pill(servingAccounts({ rows, serves: ["a", "codex"], engine: "a", limits: [blockedAt("codex", SAT, { driver: "codex" })], now: NOW }));
    expect(values).toMatchObject({ fiveHour: 90, week: 60, blocked: false, tone: "warning" });
    expect(values.text).toBe("5h 90%");
  });

  it("names a window a free account still has: a session only blocked accounts have is not the figure", () => {
    const rows = [row("a", 100, 50), row("codex", null, 10, { driver: "codex" })];
    const values = pill(servingAccounts({ rows, serves: ["a", "codex"], engine: "codex", limits: [blockedAt("a", SAT)], now: NOW }));
    expect(values).toMatchObject({ fiveHour: 100, week: 55, blocked: false });
    expect(values.text).toBe("wk 55%");
  });
});

// #5421 review, MEDIUM 2: when the only room left has no window, no figure is made up.
describe("the only free engine has no window (#5421 review M2)", () => {
  it("three Claude accounts held and a local model free: 100% of the accounts, and the free engine named", () => {
    const rows = ["a", "b", "c"].map((id) => row(id, 10, 100));
    const accounts = servingAccounts({ rows, serves: ["a", "b", "c", "local"], engine: "a", engineName: (engine) => (engine === "local" ? "Ollama" : engine), limits: ["a", "b", "c"].map((id) => blockedAt(id, SAT)), now: NOW });
    const values = pill(accounts);
    expect(values).toMatchObject({ week: 100, blocked: false, free: 1, total: 4, freeEngine: "Ollama", tone: "warning", back: "" });
    expect(values.text).toBe("wk 100% · Ollama available");
  });

  it("with no account with a window at all there is nothing to name", () => {
    const values = pill(servingAccounts({ rows: [], serves: ["local"], engine: "local", now: NOW }));
    expect(values).toMatchObject({ named: null, freeEngine: null, text: "", blocked: false });
  });
});

// #5421 review, HIGH 2: until the server has said who can serve, nothing is blocked.
describe("before the server names the pool (#5421 review H2)", () => {
  it("what the app knows is shown, never called blocked", () => {
    const accounts = servingAccounts({ rows: [row("a", 12, 100)], engine: "a", limits: [blockedAt("a", SAT)], now: NOW });
    const values = usagePill({ accounts, now: NOW, poolKnown: false, locale: "en-CA", timeZone: "America/Toronto" });
    expect(values).toMatchObject({ week: 100, blocked: false, backAt: null, back: "", tone: "warning" });
    expect(values.text).toBe("wk 100%");
  });
});

describe("which accounts can serve (no second verdict)", () => {
  const rows = [row("a", 10, 20), row("b", 30, 40), row("codex", null, 55, { driver: "codex" }), row("grok", 5, 5, { driver: "grok" })];

  it("takes the engines the server's takeover names, the serving one marked", () => {
    const accounts = servingAccounts({ rows, serves: ["a", "codex"], engine: "a", now: NOW });
    expect(ids(accounts)).toEqual(["a", "codex"]);
    expect(accounts.map((account) => account.serving)).toEqual([true, false]);
    expect(accounts[0]!.name).toBe("Claude · a@acme.test");
  });

  it("always holds the serving engine, and an engine with no plan window as an account without a figure", () => {
    const accounts = servingAccounts({ rows, serves: ["b", "local"], engine: "a", engineName: (engine) => `Engine ${engine}`, now: NOW });
    expect(ids(accounts)).toEqual(["a", "b", "engine:local"]);
    expect(accounts[2]).toMatchObject({ name: "Engine local", fiveHour: null, weekly: null, blocked: false });
    // it can serve: nothing is blocked while it is free, and it is in no sum
    const full = servingAccounts({ rows: [row("a", 0, 100)], serves: ["a", "local"], engine: "a", limits: [blockedAt("a", SAT)], now: NOW });
    expect(pill(full)).toMatchObject({ week: 100, blocked: false, free: 1, total: 2, freeEngine: "local" });
  });

  it("keeps an unavailable subscription separate from another login on the same driver", () => {
    const rows = [row("fern", 15, 27), row("mint", null, null, { state: "no-windows" })];
    const accounts = servingAccounts({ rows, engine: "mint", driver: "claude" });
    expect(ids(accounts)).toEqual(["mint"]);
    expect(accounts[0]?.unlimited).toBeUndefined();
    expect(accountWords(accounts[0]!)).toEqual({ alert: null, none: "no figure" });
    expect(accounts[0]?.weekly).toBeNull();
  });

  it("an engine the plan report reads as a key has no limit; one it does not know says nothing", () => {
    const key = row("key", null, null, { state: "no-windows", access: "api-key" });
    const accounts = servingAccounts({ rows: [row("a", 10, 20), key], serves: ["a", "key", "other"], engine: "a", now: NOW });
    expect(accounts.find((account) => account.id === "engine:key")?.unlimited).toBe(true);
    expect(accounts.find((account) => account.id === "engine:other")?.unlimited).toBeUndefined();
  });

  // M-20261223-082: an account that can serve is listed whatever is known of it
  it("lists every account the server names, its figures absent with the reason, never at zero", () => {
    const unread = [row("a", null, null, { state: "error", message: "Could not reach Claude: timeout" }), row("b", null, null, { state: "no-windows" }), row("out", null, null, { state: "signed-out" })];
    const accounts = servingAccounts({ rows: unread, serves: ["a", "b", "out", "new"], engine: "a", now: NOW });
    expect(ids(accounts)).toEqual(["a", "b", "engine:out", "engine:new"]);
    for (const account of accounts) expect([account.fiveHour, account.weekly, account.blocked]).toEqual([null, null, false]);
    expect(accounts.map((account) => account.reading)).toEqual(["failed", undefined, undefined, undefined]);
    expect(accounts.map((account) => accountWords(account))).toEqual([
      { alert: "Could not reach Claude: timeout", none: "no figure" }, { alert: null, none: "no figure" }, { alert: null, none: "no figure" }, { alert: null, none: "no figure" },
    ]);
    expect(pill(accounts)).toMatchObject({ named: null, week: null, fiveHour: null, blocked: false, free: 4, total: 4, tone: "quiet" });
  });

  it.each(["pending", "failed"] as const)("the plan report %s: the accounts are listed so, and a figure the limit report has still shows", (reading) => {
    const accounts = servingAccounts({ rows: [], serves: ["a", "b"], engine: "a", limits: [limit("b", { usedPercent: 93 })], reading, now: NOW });
    expect(accounts).toMatchObject([{ id: "engine:a", weekly: null, reading }, { id: "engine:b", weekly: 93 }]);
    expect(accounts[1]!.reading).toBeUndefined();
    expect(accountWords(accounts[0]!).none).toBe(reading === "pending" ? "reading its figures…" : "figures not read");
    // no pool named yet either: the serving engine itself
    expect(servingAccounts({ rows: [], engine: "a", reading, now: NOW })).toMatchObject([{ id: "engine:a", serving: true, reading }]);
  });

  it("an account whose read failed keeps the share its own limit reports", () => {
    const failed = [row("a", null, null, { state: "error", message: "no" })];
    expect(servingAccounts({ rows: failed, serves: ["a"], engine: "a", limits: [limit("a", { usedPercent: 93 })], now: NOW })).toMatchObject([{ id: "a", weekly: 93, reading: undefined }]);
  });

  it("says another account takes over only when the server named the pool, the serving one refuses, and one is free", () => {
    const verdict = (blocked: string[], poolKnown = true) => usagePill({ accounts: servingAccounts({ rows, serves: ["a", "b"], engine: "a", limits: blocked.map((id) => blockedAt(id, SAT)), now: NOW }), now: NOW, poolKnown }).relay;
    expect([verdict([]), verdict(["a"]), verdict(["b"]), verdict(["a", "b"]), verdict(["a"], false)]).toEqual([false, true, false, false, false]);
  });

  it("an older server names no pool: the accounts of the serving engine's provider", () => {
    expect(ids(servingAccounts({ rows, engine: "a", now: NOW }))).toEqual(["a", "b"]);
    expect(ids(servingAccounts({ rows, engine: "codex", serves: [], now: NOW }))).toEqual(["codex"]);
  });

  it("a row folded on a shared login answers for each of its instances", () => {
    const folded = [row("a", 10, 20, { instanceIds: ["a", "a-2"] })];
    const accounts = servingAccounts({ rows: folded, serves: ["a", "a-2"], engine: "a-2", now: NOW });
    expect(ids(accounts)).toEqual(["a"]);
    expect(accounts[0]!.serving).toBe(true);
  });

  it("an engine the limit report holds is blocked until its reset, whatever its windows say", () => {
    const held = [limit("b", { blocked: true, resetsAt: Date.parse(SAT) })];
    const accounts = servingAccounts({ rows, serves: ["a", "b"], engine: "a", limits: held, now: NOW });
    expect(accounts[1]).toMatchObject({ id: "b", blocked: true, backAt: Date.parse(SAT) });
    expect(pill(accounts)).toMatchObject({ blocked: false, free: 1 });
  });

  it("with no plan window for the serving engine, its own limit answers once it is near, never under the threshold", () => {
    const near = servingAccounts({ rows: [], engine: "key", limits: [limit("key", { usedPercent: 93 })], now: NOW });
    expect(near).toMatchObject([{ id: "engine:key", weekly: 93, serving: true, blocked: false }]);
    expect(servingAccounts({ rows: [], engine: "key", limits: [limit("key", { usedPercent: 40 })], now: NOW })).toEqual([]);
    const refusing = servingAccounts({ rows: [], engine: "key", limits: [limit("key", { usedPercent: null, window: null, blocked: true, held: true })], now: NOW });
    expect(refusing).toMatchObject([{ weekly: null, fiveHour: null, blocked: true }]);
    expect(pill(refusing)).toMatchObject({ named: null, blocked: true, text: "" });
  });

  it("#5421 round 2: a hold that names no window is no week's figure", () => {
    const held = servingAccounts({ rows: [], engine: "key", limits: [limit("key", { window: null, usedPercent: 100, blocked: true, held: true, resetsAt: Date.parse(SAT) })], now: NOW });
    expect(held).toMatchObject([{ weekly: null, fiveHour: null, blocked: true }]);
    expect(pill(held)).toMatchObject({ named: null, blocked: true, text: "back Sat 9 p.m." });
  });

  it("#5421 round 2: an older server's one row with no instance id answers to the serving engine's own limit", () => {
    const bare = row("claude-row", 12, 100, { instanceId: null, instanceIds: [] });
    const accounts = servingAccounts({ rows: [bare], engine: "claude", driver: "claude", limits: [blockedAt("claude", SAT)], now: NOW });
    expect(accounts).toMatchObject([{ id: "claude-row", serving: true, blocked: true, backAt: Date.parse(SAT) }]);
    // two such rows: which one serves is not known, none takes the engine's verdict
    const two = servingAccounts({ rows: [bare, { ...bare, id: "claude-row-2", name: "claude-row-2@acme.test" }], engine: "claude", driver: "claude", limits: [blockedAt("claude", SAT)], now: NOW });
    expect(two.map((account) => account.blocked)).toEqual([false, false]);
  });

  it("an API key row and a signed-out row are no account", () => {
    const noWindows = [row("key", null, null, { state: "no-windows", access: "api-key" }), row("out", null, null, { state: "signed-out" })];
    expect(allAccounts(noWindows, [], NOW)).toEqual([]);
  });
});

describe("the detail's rows (M-20261126-095)", () => {
  const account = (id: string, weekly: number, over: Partial<UsageAccount> = {}): UsageAccount => ({
    id, name: id, plan: null, fiveHour: 0, weekly, hours: 5, serving: false, blocked: weekly >= 100, backAt: null, driver: "claude", provider: "Claude", account: id, ...over,
  });

  const group = (layout: ReturnType<typeof usageDetailLayout>, provider: string) => ids(layout.groups.find((entry) => entry.provider === provider)!.accounts);

  it("groups by provider with no fold: the serving account's provider first, then the others by name", () => {
    const layout = usageDetailLayout([
      account("a", 60, { provider: "Codex", account: "a" }), account("b", 10, { provider: "Grok", account: "b" }),
      account("c", 41, { provider: "Claude", account: "c", serving: true }), account("d", 30, { provider: "Claude", account: "d" }),
      account("e", 5, { provider: "Claude", account: "e" }), account("f", 20, { provider: "Claude", account: "f" }),
    ]);
    expect(layout.groups.map((entry) => entry.provider)).toEqual(["Claude", "Codex", "Grok"]);
    expect(group(layout, "Claude")).toEqual(["c", "e", "f", "d"]);
    expect(layout.free).toBe(6);
  });

  it("puts the accounts at their limit after the free ones of the group, the first back first", () => {
    const layout = usageDetailLayout([account("x", 100, { backAt: 30 }), account("a", 20), account("y", 100, { backAt: 10 }), account("z", 100)]);
    expect(group(layout, "Claude")).toEqual(["a", "y", "x", "z"]);
    expect(layout.free).toBe(1);
  });

  it("an engine with no provider of its own is its own group; a driver's engine joins its provider's group", () => {
    const rows = servingAccounts({ rows: [], serves: ["local", "claude-2"], engine: "local", driver: "local", limits: [{ ...blockedAt("claude-2", SAT), driver: "claude", name: "Claude (work)" } as never], engineName: (engine) => (engine === "local" ? "Ollama" : engine), now: NOW });
    expect(rows.find((entry) => entry.id === "engine:local")).toMatchObject({ provider: "Ollama", account: "" });
    expect(rows.find((entry) => entry.id === "engine:claude-2")).toMatchObject({ provider: "Claude", account: "(work)" });
  });
});

// M-20261209-024: two accounts shown for one. The usage table reads the one
// identity rule (shared/account-identity.ts), as the model menu does.
describe("the usage table lists one line per account (D-20261208-033, M-20261209-024)", () => {
  const sameAddress = { of: (id: string) => ({ email: id.startsWith("home") ? "Ada@Acme.test" : id === "other" ? "sam@acme.test" : undefined }) };

  it("two sign-ins of one address with different figures are one line: the most recently refreshed reading", () => {
    const stale = row("home", 10, 30, { name: "Home", asOf: "2026-11-26T18:00:00Z", note: "Could not reach Claude: network error" });
    const fresh = row("home-2", 20, 62, { name: "Work laptop" });
    // either order: the fresh reading stays, the other's ids join the line
    for (const rows of [[stale, fresh], [fresh, stale]]) {
      const lines = accountDetails(rows, [], NOW, sameAddress);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ id: "home-2", weekly: 62, fiveHour: 20 });
      expect(lines[0]!.row?.instanceIds.sort()).toEqual(["home", "home-2"]);
    }
  });

  it("the composer pill lists two sign-ins of one address as one serving line [M-20261209-024]", () => {
    const lines = servingAccounts({ rows: [row("home", 1, 11), row("home-2", 2, 22), row("other", 3, 33)], engine: "home-2", driver: "claude", identity: sameAddress, now: NOW });
    expect(lines).toHaveLength(2);
    const merged = lines.filter((line) => line.serving);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.row?.instanceIds.sort()).toEqual(["home", "home-2"]);
    expect(lines.find((line) => !line.serving)?.id).toBe("other");
  });

  it("two readings that are both fresh keep the first listed; two stale ones keep the later refresh", () => {
    expect(ids(accountDetails([row("home", 1, 11), row("home-2", 2, 22)], [], NOW, sameAddress))).toEqual(["home"]);
    const early = row("home", 1, 11, { asOf: "2026-11-26T10:00:00Z" });
    const late = row("home-2", 2, 22, { asOf: "2026-11-26T12:00:00Z" });
    expect(ids(accountDetails([early, late], [], NOW, sameAddress))).toEqual(["home-2"]);
  });

  it("two addresses, or one address at two providers, stay two lines", () => {
    expect(ids(accountDetails([row("home", 1, 11), row("other", 2, 22)], [], NOW, sameAddress))).toEqual(["home", "other"]);
    expect(accountDetails([row("home", 1, 11), row("home-2", 2, 22, { driver: "codex" })], [], NOW, sameAddress)).toHaveLength(2);
  });

  it("on an organization server the shared sign-in decides, not the address", () => {
    const org = { orgMode: true, of: (id: string) => ({ email: "ada@acme.test", sharesSignInWith: id === "chatgpt" ? "codex" : id }) };
    const two = [row("codex", 1, 11, { name: "Codex" }), row("chatgpt", 2, 22, { name: "ChatGPT plan" })];
    expect(accountDetails(two, [], NOW, org)).toHaveLength(1);
    expect(accountDetails([row("a", 1, 11, { name: "A" }), row("b", 2, 22, { name: "B" })], [], NOW, org)).toHaveLength(2);
  });

  it("a signed-out account is not listed; one whose read failed is, with its reason", () => {
    const failed = row("w", null, null, { state: "error", message: "Could not reach Claude: network error" });
    const lines = accountDetails([row("a", 1, 11), failed, row("s", null, null, { state: "signed-out" })], [], NOW);
    expect(ids(lines)).toEqual(["a", "w"]);
    expect(lines[1]!.row?.message).toBe("Could not reach Claude: network error");
  });
});

it("keeps the fullest account's own window, hours and reset together (#11712)", () => {
  const rows = [row("a", 69, 9), row("b", null, 87), row("c", 94, 2, { fiveHour: { ...window(94), hours: 3 } })];
  const values = accountsUsage(rows, [], NOW);
  expect(values).toMatchObject({ week: 2, fiveHour: 94, named: { percent: 94, hours: 3, window: "five-hour" } });
  expect(values.detail).toContain("Claude · c@acme.test");
  expect(values.detail).toContain("3-hour session");
  expect(values.detail).toContain("Resets");
  expect(accountsUsage(rows.slice(0, 2), [], NOW).named?.percent).toBe(87);
});

it("lets the star win when two accounts show the same rounded figure (#11712)", () => {
  const rows = [row("a", 50.4, 1), row("b", 50.1, 1)];
  expect(accountsUsage(rows, [], NOW, "b").detail).toContain("b@acme.test");
  expect(accountsUsage(rows, [], NOW).detail).toContain("a@acme.test");
});
