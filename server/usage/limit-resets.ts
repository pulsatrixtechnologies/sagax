// When each engine's usage limit resets, from its plan usage and from the refusals its turns meet, so a limit-reset
// automation knows when to run and the app can warn before a limit is reached.
import { readFileSync } from "node:fs";

import { writeFileAtomic } from "../atomic.ts";

import { NEAR_LIMIT_PERCENT, type EngineLimit, type EngineLimitsReport, type LimitWindowName } from "../../shared/limit-reset.ts";
import { reportBackgroundError } from "../background-error.ts";
import { claudeHasExtraUsageRoom, loadPlanUsage, type PlanAccount, type PlanProviderRow, type PlanUsageReport, type PlanWindow } from "./plan-usage.ts";

/** How often a waiting limit-reset automation checks usage again, and how fresh a shown limit must be. */
export const LIMIT_POLL_MS = 5 * 60_000;
/** Check again, and a turn that would wait out a remembered limit, read usage at most this often. */
export const LIMIT_RECHECK_MS = 30_000;
/** A refusal's reset is kept a little past its time, so a run due right then still finds it. */
const REFUSAL_GRACE_MS = 10 * 60_000;
const SOON_AFTER_REFUSAL_MS = 5_000;

type Driver = EngineLimit["driver"];

function windowLine(name: LimitWindowName, window: PlanWindow): { window: LimitWindowName; used: number; resetsAt: number | null } | null {
  if (!window.available || window.usedPercent === null) return null;
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  return { window: name, used: window.usedPercent, resetsAt: Number.isFinite(resetsAt) ? resetsAt : null };
}

/** An engine's limit from its plan-usage row. The windows at their limit decide, and all must reset, so the latest of
 * their resets counts; with none at the limit, the fullest window counts. Null when the row has no usage. */
export function engineLimitFromUsage(row: PlanProviderRow): EngineLimit | null {
  if (!row.ok || (row.driver !== "claude" && row.driver !== "codex" && row.driver !== "grok")) return null;
  const base = { engine: row.id, name: row.name, driver: row.driver as Driver };
  const windows = [windowLine("5-hour", row.fiveHour), windowLine("weekly", row.weekly)].filter((line) => line !== null);
  if (!windows.length) return { ...base, window: null, usedPercent: null, resetsAt: null, blocked: false };
  const full = windows.filter((line) => line.used >= 100);
  if (full.length) {
    const latest = full.reduce((left, right) => (right.resetsAt ?? 0) > (left.resetsAt ?? 0) ? right : left);
    // Claude goes on past a full window on its paid extra usage while that has room; its own refusal still holds it.
    return { ...base, window: latest.window, usedPercent: 100, resetsAt: full.some((line) => line.resetsAt === null) ? null : latest.resetsAt, blocked: !claudeHasExtraUsageRoom(row) };
  }
  const fullest = [...windows].sort((left, right) => right.used - left.used || (left.resetsAt ?? Infinity) - (right.resetsAt ?? Infinity))[0]!;
  return { ...base, window: fullest.window, usedPercent: fullest.used, resetsAt: fullest.resetsAt, blocked: false };
}

/** One limit per engine instance the row stands for (#0867): an instance folded on the same login (a second Claude
 * without its own config dir, the ChatGPT plan on the Codex login) reads that login's windows, so a bot on it sees the
 * same dot, the same "Continue at ..." and the same reset. */
export function engineLimitsFromUsage(row: PlanProviderRow): EngineLimit[] {
  const limit = engineLimitFromUsage(row);
  if (!limit) return [];
  const others = (row.instanceIds ?? []).filter((id, index, ids) => id && id !== row.id && ids.indexOf(id) === index);
  return [limit, ...others.map((engine) => ({ ...limit, engine }))];
}

/** How far apart a refusal's reset and its window's own reset can be: a refusal names its minute, usage the second. */
const SAME_RESET_MS = 5 * 60_000;

/** A refusal's hold that fresh usage shows is over (upstream #5199): no window at its limit, and none near its limit
 * that resets with this hold or names no reset. A window emptied early does not keep the hold, even when it still
 * names the old reset. Every new turn goes to another AI while the engine is held, so no turn could
 * end the hold. If the engine still refuses on a limit these windows do not show, that refusal holds it again. */
function holdGone(row: PlanProviderRow, limit: EngineLimit, held: number | undefined): boolean {
  if (held === undefined || limit.blocked || limit.usedPercent === null || limit.usedPercent >= 100) return false;
  const windows = [windowLine("5-hour", row.fiveHour), windowLine("weekly", row.weekly)];
  return windows.every((line) => line === null || line.used < NEAR_LIMIT_PERCENT || (line.resetsAt !== null && Math.abs(line.resetsAt - held) > SAME_RESET_MS));
}

const PRODUCT_NAMES: Record<string, string> = { claudeAgent: "Claude", codex: "Codex", grokAgent: "Grok" };

/** "Claude", "Codex", or the name the person gave that engine. */
export function engineLabel(engine: string, instance?: { displayName?: string; driverKind: string }): string {
  return instance?.displayName?.trim() || (instance ? PRODUCT_NAMES[instance.driverKind] ?? instance.driverKind : engine);
}

/** A line for the turn's text when its engine is nearly out of usage, so the bot can set up its own continuation. */
export function nearLimitNote(limit: EngineLimit | undefined, name: string, timeZone: string): string {
  if (!limit || limit.usedPercent === null || limit.usedPercent < NEAR_LIMIT_PERCENT) return "";
  let resets = "";
  if (limit.resetsAt !== null) {
    try { resets = `; it resets ${new Date(limit.resetsAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone })} (${timeZone})`; }
    catch { resets = `; it resets ${new Date(limit.resetsAt).toISOString()}`; }
  }
  return ` ${name}'s ${limit.window === "weekly" ? "weekly" : "usage"} limit is ${Math.round(limit.usedPercent)}% used${resets}.`;
}

export interface LimitClockOptions {
  /** The signed-in subscription engines whose usage can be read. */
  accounts: () => PlanAccount[];
  /** Plan usage for those engines; the default reads each engine's own sign-in, or SAGAX_TEST_PLAN_USAGE_FILE. */
  loadUsage?: (accounts: PlanAccount[], refresh: boolean) => Promise<PlanUsageReport>;
  /** An engine's name and family when no account names it (a refusal on a key, which has no plan usage). */
  describe?: (engine: string) => { name: string; driver: Driver } | undefined;
  /** Something is waiting on a reset time, so usage is checked again on its own. */
  waiting?: () => boolean;
  /** The known reset times changed. */
  onChange?: () => void;
  /** Usage was just read for these accounts (M-20261126-101: the same reading also refreshes the report's verdict). */
  onUsage?: (report: PlanUsageReport) => void;
  /** Fresh usage showed this engine's refusal is over before the reset it
   * named (`heldUntil`): a conversation waiting on that reset can go back
   * at its next turn instead. `scope` is the clock whose hold ended, so
   * another payer waiting on the same engine is left where it is. */
  onHoldReleased?: (engine: string, heldUntil: number, scope?: string) => void;
  now?: () => number;
  /** Where the refusals held now are kept, with the time each began, so a restart does not end a hold. Absent: memory only. */
  file?: string;
}

/** A test fixture's plan usage, read fresh each time so a test can move a reset. Never set outside tests. */
function fixtureUsage(path: string, now: number): PlanUsageReport {
  try {
    const report = JSON.parse(readFileSync(path, "utf8")) as PlanUsageReport;
    return { fetchedAt: new Date(now).toISOString(), providers: Array.isArray(report.providers) ? report.providers : [] };
  } catch {
    return { fetchedAt: new Date(now).toISOString(), providers: [] };
  }
}

export class LimitResetClock {
  private readonly options: LimitClockOptions;
  private readonly now: () => number;
  private usage = new Map<string, EngineLimit>();
  /** #0867: per instance, every instance folded on the same login, from the last usage read. */
  private siblings = new Map<string, string[]>();
  private readonly refusals = new Map<string, number>();
  /** When each refusal held now began; saved with it, so a restart keeps the hold and its start. */
  private readonly heldAt = new Map<string, number>();
  /** The reset of each hold a usage read ended. A later refusal of that same reset is a meter that missed the limit. */
  private readonly endedByUsage = new Map<string, number>();
  /** Refused again for the same reset after usage ended it: usage does not end that hold a second time. */
  private readonly usageMisses = new Set<string>();
  private checkedAt = 0;
  private loading: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private soon: ReturnType<typeof setTimeout> | null = null;

  constructor(options: LimitClockOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.loadHolds();
  }

  /** The reset a limit-reset automation for this engine waits for: a refusal's own time unless usage shows a later
   * window still at its limit; otherwise the usage's. It may have passed, which means the limit has reset. */
  resetAt(engine: string): number | null {
    const refused = this.refusal(engine);
    const usage = this.usage.get(engine);
    if (refused === null) return usage?.resetsAt ?? null;
    return usage?.blocked && usage.resetsAt !== null && usage.resetsAt > refused ? usage.resetsAt : refused;
  }

  /** Until when this engine refuses work, as far as is known; null when it should be working. */
  blockedUntil(engine: string): number | null {
    const now = this.now();
    const refused = this.refusal(engine);
    const usage = this.usage.get(engine);
    const until = Math.max(refused ?? 0, usage?.blocked && usage.resetsAt !== null ? usage.resetsAt : 0);
    return until > now ? until : null;
  }

  limit(engine: string): EngineLimit | undefined {
    return this.report().engines.find((candidate) => candidate.engine === engine);
  }

  report(): EngineLimitsReport {
    const engines = new Map(this.usage);
    for (const engine of this.refusals.keys()) {
      const until = this.blockedUntil(engine);
      const known = engines.get(engine);
      if (until === null) continue;
      const limit: EngineLimit = { ...(known ?? this.unnamed(engine)), blocked: true, usedPercent: 100, resetsAt: until };
      // Blocked only by the refusal's hold, which "Try again now" can end (upstream #5199).
      if (!known?.blocked) limit.held = true;
      engines.set(engine, limit);
    }
    return { checkedAt: this.checkedAt, engines: [...engines.values()] };
  }

  /** This engine and every instance folded on its login (#0867): they share one plan, so one refuses when the other does. */
  private sameLogin(engine: string): string[] {
    return [...new Set([engine, ...(this.siblings.get(engine) ?? [])])];
  }

  /** A turn on this engine was refused by its usage limit; `resetsAt` is when the engine said it resets. The instances
   * folded on the same login are refused with it. */
  noteRefusal(engine: string | undefined, resetsAt: number | undefined): void {
    if (!engine || resetsAt === undefined || !Number.isFinite(resetsAt) || resetsAt <= this.now()) return;
    let changed = false;
    const at = this.now();
    for (const id of this.sameLogin(engine)) {
      if (this.refusals.get(id) === resetsAt) continue;
      const ended = this.endedByUsage.get(id);
      this.endedByUsage.delete(id);
      if (ended !== undefined && Math.abs(ended - resetsAt) <= SAME_RESET_MS) this.usageMisses.add(id);
      else this.usageMisses.delete(id);
      this.refusals.set(id, resetsAt);
      this.heldAt.set(id, at);
      changed = true;
    }
    if (!changed) return;
    this.saveHolds();
    this.options.onChange?.();
    this.refreshSoon();
  }

  private refreshSoon(): void {
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => { this.soon = null; void this.refresh(true).catch(reportBackgroundError); }, SOON_AFTER_REFUSAL_MS);
    this.soon.unref?.();
  }

  /** A turn on this engine just succeeded on this clock's account, so that account is not refusing work now: a
   * refusal kept for it is over, and a usage reading at its limit is out of date until the next reading. The same holds
   * for every instance folded on that login (#0867). */
  noteSuccess(engine: string | undefined): void {
    if (!engine) return;
    let changed = false;
    const ended: Array<[string, number]> = [];
    for (const id of this.sameLogin(engine)) {
      const heldUntil = this.refusals.get(id);
      this.heldAt.delete(id);
      this.usageMisses.delete(id);
      if (heldUntil !== undefined && this.refusals.delete(id)) {
        changed = true;
        ended.push([id, heldUntil]);
      }
      const usage = this.usage.get(id);
      if (usage?.blocked === true) {
        this.usage.set(id, { ...usage, blocked: false });
        changed = true;
      }
    }
    if (ended.length) this.saveHolds();
    if (changed) this.options.onChange?.();
    for (const [id, heldUntil] of ended) this.options.onHoldReleased?.(id, heldUntil);
  }

  noteUsage(report: PlanUsageReport): void {
    const next = new Map<string, EngineLimit>();
    const siblings = new Map<string, string[]>();
    const parsed = Date.parse(report.fetchedAt);
    const fetchedAt = Number.isFinite(parsed) ? parsed : this.now();
    let released = false;
    for (const row of report.providers) {
      const limits = engineLimitsFromUsage(row);
      for (const limit of limits) {
        next.set(limit.engine, limit);
        // upstream #5199: a reading taken after the hold began that shows room ends it.
        if (fetchedAt >= (this.heldAt.get(limit.engine) ?? 0) && !this.usageMisses.has(limit.engine) && holdGone(row, limit, this.refusals.get(limit.engine))) {
          const heldUntil = this.refusals.get(limit.engine);
          this.refusals.delete(limit.engine);
          this.heldAt.delete(limit.engine);
          this.usageMisses.delete(limit.engine);
          if (heldUntil !== undefined) this.endedByUsage.set(limit.engine, heldUntil);
          released = true;
          if (heldUntil !== undefined) this.options.onHoldReleased?.(limit.engine, heldUntil);
        }
      }
      if (limits.length > 1) for (const limit of limits) siblings.set(limit.engine, limits.map((one) => one.engine));
    }
    this.usage = next;
    this.siblings = siblings;
    this.checkedAt = this.now();
    if (released) this.saveHolds();
    this.options.onChange?.();
  }

  /** The person's "Try again now" (upstream #5199): the engine's hold ends at once, with every instance folded on its
   * login, so the next turn goes to it and a conversation that moved off it can come back. A refusal holds it again. */
  release(engine: string): boolean {
    const ended: Array<[string, number]> = [];
    for (const id of this.sameLogin(engine)) {
      const heldUntil = this.refusals.get(id);
      this.heldAt.delete(id);
      this.usageMisses.delete(id);
      if (heldUntil !== undefined && this.refusals.delete(id)) ended.push([id, heldUntil]);
    }
    if (!ended.length) return false;
    this.saveHolds();
    this.options.onChange?.();
    for (const [id, heldUntil] of ended) this.options.onHoldReleased?.(id, heldUntil);
    return true;
  }

  /** Reads usage again when what is known is older than `maxAgeMs`; one read at a time. */
  async ensureFresh(maxAgeMs = LIMIT_POLL_MS): Promise<void> {
    const age = this.now() - this.checkedAt;
    // A clock set back past the last read: nothing measured from it holds, so
    // read now and start again from there (upstream #5958).
    if (age >= 0 && age < maxAgeMs) return;
    await this.refresh(false);
  }

  async refresh(force: boolean): Promise<void> {
    if (this.loading) return this.loading;
    const accounts = this.options.accounts();
    this.loading = (async () => {
      try {
        if (accounts.length) {
          const report = await this.load(accounts, force);
          this.noteUsage(report);
          this.options.onUsage?.(report);
        } else this.checkedAt = this.now();
      } catch {
        this.checkedAt = this.now();
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  start(): void {
    if (this.timer) return;
    // While an engine is held its usage is read every few minutes too, so a limit that reset early ends the hold (upstream #5199).
    // The same while a usage report keeps one of these accounts out of the modes' picks (`waiting`, M-20261126-101).
    this.timer = setInterval(() => { if (this.holding() || this.options.waiting?.()) void this.ensureFresh(LIMIT_POLL_MS - 1_000).catch(reportBackgroundError); }, 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    this.timer = this.soon = null;
  }

  private load(accounts: PlanAccount[], force: boolean): Promise<PlanUsageReport> {
    if (this.options.loadUsage) return this.options.loadUsage(accounts, force);
    const fixture = process.env.SAGAX_TEST_PLAN_USAGE_FILE;
    if (fixture) return Promise.resolve(fixtureUsage(fixture, this.now()));
    return loadPlanUsage({ accounts, refresh: force, background: true });
  }

  /** Whether any hold is still live; reading each one drops a hold that ran out, so polling stops with the last. */
  private holding(): boolean {
    return [...this.refusals.keys()].some((engine) => this.refusal(engine) !== null);
  }

  private refusal(engine: string): number | null {
    const at = this.refusals.get(engine);
    if (at === undefined) return null;
    if (at < this.now() - REFUSAL_GRACE_MS) {
      this.refusals.delete(engine);
      this.heldAt.delete(engine);
      this.usageMisses.delete(engine);
      this.saveHolds();
      return null;
    }
    return at;
  }

  /** The holds a previous run saved. A hold saved without its start (an earlier version's file) counts from this start. */
  private loadHolds(): void {
    if (!this.options.file) return;
    let saved: unknown;
    try { saved = JSON.parse(readFileSync(this.options.file, "utf8")); } catch { return; }
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
    for (const [engine, hold] of Object.entries(saved as Record<string, { until?: unknown; heldAt?: unknown } | null>)) {
      const until = hold?.until;
      if (typeof until !== "number" || !Number.isFinite(until) || until < this.now() - REFUSAL_GRACE_MS) continue;
      this.refusals.set(engine, until);
      const heldAt = hold?.heldAt;
      this.heldAt.set(engine, typeof heldAt === "number" && Number.isFinite(heldAt) ? heldAt : this.now());
    }
  }

  private saveHolds(): void {
    if (!this.options.file) return;
    const holds = Object.fromEntries([...this.refusals].map(([engine, until]) => [engine, { until, heldAt: this.heldAt.get(engine) ?? this.now() }]));
    try {
      writeFileAtomic(this.options.file, JSON.stringify(holds), { mode: 0o600 });
    } catch (error) {
      reportBackgroundError(error);
    }
  }

  private unnamed(engine: string): EngineLimit {
    const account = this.options.accounts().find((candidate) => candidate.id === engine);
    const described = account ? undefined : this.options.describe?.(engine);
    return { engine, name: account?.name ?? described?.name ?? engine, driver: account?.driver ?? described?.driver ?? "claude", window: null, usedPercent: null, resetsAt: null, blocked: false };
  }
}
