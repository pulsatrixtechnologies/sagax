// The accounts that can serve a bot and what they add up to (owner 2026-11-26,
// M-20261126-096, M-20261126-099, #5406). Pure rules, read by the message
// bar's plan ring (src/lib/composer-meter.ts, #10385), the account menu's
// Usage, the tray and their detail (src/components/UsageAccountsDetail.tsx).
//
// The sum never reads the serving account alone: it takes every account that
// can serve the bot, so one full account says nothing alarming while others
// take the turns over. It renders no verdict of its own (#5421 review): who
// can serve is the server's usage-limit takeover (`serves` of GET
// /api/bots/<id>/auto-model, limitServingPool, which follows the takeover's
// switch), whether an account refuses work is the server's limit report (GET
// /api/limit-resets, `blocked`: a full window with Claude's Extra Usage still
// free is not blocked, a refusal's hold is), and the plan report gives each
// account's windows (GET /api/plan-usage). The pill only adds them up.
//
// The sum, per window (the week, the short session): the mean of the
// percentages of the accounts that have that window. An account the limit
// report blocks brings no room: it counts as 100% in every window it has. An
// account with no such window (Codex has no 5-hour limit) is out of that
// window's sum. An engine with no window at all (a local model, a key) is in
// no sum. The plan's size is not weighed: the plan report names no size (a
// Claude plan reads "max", never "Max 5x" or "Max 20x").
// The pill names the fuller of the windows some free account still has
// ("wk 44%", "5h 20%"), says "back <day> <hour>" only when every account
// refuses work, and names the free engine when the only room left is one with
// no window ("wk 100% · Ollama free"). Until the server has said who can
// serve, nothing is called blocked.
import { t } from "@/lib/i18n";
import { clockLocale } from "@/lib/limit-failover";
import { accountRowName, accountRowParts, oneRowPerAccount, type PlanRow, type PlanWindow, type RowIdentity } from "@/lib/plan-usage";
import { resetClockText } from "../../shared/limit-failover";
import { nearLimit, type EngineLimit } from "../../shared/limit-reset";

/** A reading that has no answer to show: still under way, or failed. Neither
 * says anything of a limit, and no figure stands in for it. */
export type ReadState = "pending" | "failed";

/** One account (or engine) that can serve the bot: listed whatever is known
 * of it. A figure that was not read is absent (null), never a zero. */
export interface UsageAccount {
  id: string;
  /** "Claude · ada@acme.example": the provider, then the account's own name. */
  name: string;
  plan: string | null;
  /** The provider's name (the group heading) and the account's own label with
   * no provider prefix ("" when it names nothing beyond its provider). */
  provider: string;
  account: string;
  /** The share used, 0 to 100; null when the account has no such window. */
  fiveHour: number | null;
  weekly: number | null;
  /** A limit report without a named period uses the weekly slot in the aggregate. */
  otherWindow?: boolean;
  /** Upcoming renewals (epoch ms) of the two reported windows, only when the
   * provider confirmed them: each meter's "Renews <date>" tip (D-20261202-011). */
  fiveHourResetsAt?: number;
  weeklyResetsAt?: number;
  /** The short window's length in hours, as the vendor sets it. */
  hours: number;
  /** It runs this conversation's turns now. */
  serving: boolean;
  /** The server's limit report says it refuses work now; never a window's figure alone. */
  blocked: boolean;
  /** A provider refusal is holding the account. */
  held?: boolean;
  /** When it serves again (epoch ms), as the limit report says; null when not blocked or not known. */
  backAt: number | null;
  driver: string;
  /** An engine with no window the plan report reads as such (an API key): it has no limit. */
  unlimited?: boolean;
  /** Its figures are absent because their reading has not answered, or failed. */
  reading?: ReadState;
  /** The plan row behind it (its star, its note), when it has one. */
  row?: PlanRow;
}

const clamp = (percent: number) => Math.min(100, Math.max(0, percent));

function usedOf(window: PlanWindow): number | null {
  if (!window.available) return null;
  const used = window.usedPercent ?? (window.remainingPercent === null ? null : 100 - window.remainingPercent);
  return used === null || !Number.isFinite(used) ? null : clamp(used);
}

function upcomingReset(at: number | null | undefined, now: number): number | undefined {
  return at != null && Number.isFinite(at) && at > now ? at : undefined;
}

const idsOf = (row: PlanRow) => (row.instanceIds?.length ? row.instanceIds : row.instanceId ? [row.instanceId] : []);

/** The latest of the times given, null with none. */
const latest = (times: Array<number | null>) => times.reduce<number | null>((max, at) => (at !== null && (max === null || at > max) ? at : max), null);

/** `fallback`: the ids a row the plan report names no instance for answers
 * to (an older server: the serving provider's row is the serving engine's). */
function accountOfRow(row: PlanRow, engine: string | undefined, limits: readonly EngineLimit[], now: number, fallback: readonly string[] = []): UsageAccount {
  const ids = idsOf(row).length ? idsOf(row) : fallback;
  const fiveHour = row.state === "windows" ? usedOf(row.fiveHour) : null;
  const weekly = row.state === "windows" ? usedOf(row.weekly) : null;
  // the limit report's verdict for this login (#5421 review H1): a window at
  // 100% with Extra Usage left, or one a turn just worked past, is not blocked
  const held = limits.filter((limit) => limit.blocked && ids.includes(limit.engine));
  const blocked = held.length > 0;
  const back = latest(held.map((limit) => limit.resetsAt));
  return {
    id: row.id,
    name: accountRowName(row),
    ...accountRowParts(row),
    plan: row.plan,
    fiveHour,
    weekly,
    fiveHourResetsAt: upcomingReset(Date.parse(row.fiveHour.resetsAt ?? ""), now),
    weeklyResetsAt: upcomingReset(Date.parse(row.weekly.resetsAt ?? ""), now),
    hours: row.fiveHour.hours ?? 5,
    serving: Boolean(engine) && ids.includes(engine!),
    blocked,
    held: held.some((limit) => limit.held),
    backAt: blocked && back !== null && back > now ? back : null,
    driver: row.driver,
    row,
    ...(row.state === "no-windows" && row.access === "api-key" ? { unlimited: true } : {}),
    ...(row.state === "error" ? { reading: "failed" as const } : {}),
  };
}

const hasFigure = (account: Pick<UsageAccount, "fiveHour" | "weekly">) => account.fiveHour !== null || account.weekly !== null;

/** What the limit report itself says of an engine, for an account the plan
 * report gives no figure of: near its limit or at it, its own share, as the
 * limit dot showed it (#5372 review); a refusal with no share reported stays
 * without one. */
function figuresOfLimit(limit: EngineLimit | undefined, now: number): Pick<UsageAccount, "fiveHour" | "weekly" | "fiveHourResetsAt" | "weeklyResetsAt" | "otherWindow"> {
  // On a blocked engine the clock reports when work can resume, which a
  // refusal can override even when it still names a plan window.
  const windowReset = limit?.blocked ? undefined : upcomingReset(limit?.resetsAt, now);
  const used = limit && nearLimit(limit) && limit.usedPercent !== null && Number.isFinite(limit.usedPercent) ? clamp(limit.usedPercent) : null;
  return {
    // a hold that names no window (a key's refusal) is no week's figure (#5421 round 2)
    fiveHour: limit?.window === "5-hour" ? used : null,
    weekly: limit?.window === "weekly" || limit?.window === "other" ? used : null,
    fiveHourResetsAt: limit?.window === "5-hour" ? windowReset : undefined,
    ...(used !== null && limit?.window === "other" ? { otherWindow: true } : {}),
    weeklyResetsAt: limit?.window === "weekly" || limit?.window === "other" ? windowReset : undefined,
  };
}

/** An engine the plan report has no row for (a local model, a key the person
 * chose as a backup), or was not read for: it can serve, and is listed. */
function accountOfEngine(engine: string, name: string, serving: boolean, limit: EngineLimit | undefined, now: number, over: Pick<UsageAccount, "unlimited" | "reading">): UsageAccount {
  const blocked = Boolean(limit?.blocked);
  const figures = figuresOfLimit(limit, now);
  return {
    id: `engine:${engine}`,
    name,
    ...accountRowParts({ driver: limit?.driver ?? "", name }),
    plan: null,
    ...figures,
    hours: 5,
    serving,
    blocked,
    held: limit?.held,
    backAt: blocked && limit?.resetsAt != null && limit.resetsAt > now ? limit.resetsAt : null,
    driver: limit?.driver ?? "",
    ...(over.unlimited ? { unlimited: true } : {}),
    ...(over.reading && !hasFigure(figures) ? { reading: over.reading } : {}),
  };
}

/** The accounts that can serve a bot's conversation. `serves`: the engines
 * the server's takeover may move a turn to; absent (an older server), the
 * accounts of the serving engine's provider answer, the rotation the takeover
 * tries first. `engine`: the one the conversation runs on now, always in the
 * list. */
export function servingAccounts(input: {
  rows: readonly PlanRow[];
  serves?: readonly string[];
  engine?: string;
  /** The serving engine's provider, for a report with no instance ids. */
  driver?: string;
  limits?: readonly EngineLimit[];
  engineName?: (engine: string) => string;
  now?: number;
  /** What the person's sign-ins say, so two of one address are one line [M-20261209-024]. */
  identity?: RowIdentity;
  /** The plan report has not answered yet, or could not be read. */
  reading?: ReadState;
}): UsageAccount[] {
  const now = input.now ?? Date.now();
  const limits = input.limits ?? [];
  // one line per account, as the account menu's table: the merged row keeps every instance id.
  // A subscription whose figures are not there (its read failed, its provider gave none) is an account all the same.
  const listed = oneRowPerAccount(input.rows.filter((row) => row.state === "windows" || (row.access === "subscription" && row.state !== "signed-out")), input.identity);
  const own = listed.filter((row) => {
    const ids = idsOf(row);
    return ids.length ? Boolean(input.engine) && ids.includes(input.engine!) : Boolean(input.driver) && row.driver === input.driver;
  });
  const unavailable = own.some((row) => row.state === "no-windows");
  const pool = input.serves?.length ? [...new Set([...(input.engine ? [input.engine] : []), ...input.serves])] : null;
  let rows: PlanRow[];
  if (pool) rows = listed.filter((row) => own.includes(row) || idsOf(row).some((id) => pool.includes(id)));
  else if (unavailable) rows = own;
  else {
    const drivers = new Set([...own.map((row) => row.driver), ...(input.driver ? [input.driver] : [])]);
    rows = listed.filter((row) => own.includes(row) || drivers.has(row.driver));
  }
  // an older server names no instance on its rows: the serving provider's one
  // row answers to the serving engine's own limit, as the meter read it before
  const lone = input.engine && own.length === 1 && !idsOf(own[0]!).length ? own[0] : undefined;
  const accounts = rows.map((row): UsageAccount => {
    const ids = idsOf(row).length || row !== lone ? idsOf(row) : [input.engine!];
    const account = accountOfRow(row, input.engine, limits, now, ids);
    if (hasFigure(account)) return account;
    const figures = figuresOfLimit(limits.find((limit) => ids.includes(limit.engine)), now);
    return hasFigure(figures) ? { ...account, ...figures, reading: undefined } : account;
  });
  const covered = new Set(rows.flatMap(idsOf));
  // a key's row: the plan report says it has no window, so it has no limit
  const keys = new Set(input.rows.filter((row) => row.state === "no-windows" && row.access === "api-key").flatMap(idsOf));
  const unmetered = (engine: string) => {
    const limit = limits.find((candidate) => candidate.engine === engine);
    return accountOfEngine(engine, limit?.name ?? input.engineName?.(engine) ?? engine, engine === input.engine, limit, now, { unlimited: keys.has(engine), reading: input.reading });
  };
  if (pool) {
    for (const engine of pool) if (!covered.has(engine)) accounts.push(unmetered(engine));
  } else if (input.engine && !own.length) {
    // the pool is not known and the plan report has no row for the serving
    // engine: its own limit answers once it is near (no data, no account)
    const account = unmetered(input.engine);
    if (account.reading || account.blocked || hasFigure(account)) accounts.push(account);
  }
  return accounts;
}

/** The listed account behind the engine the server says takes over, by its
 * name; the engine's own when no line is its. Undefined when the server sends
 * none, or when that line serves now or refuses work: nothing is guessed. */
export function takingOver(accounts: readonly UsageAccount[], takeover: { instanceId: string; engineLabel?: string } | undefined): string | undefined {
  if (!takeover) return undefined;
  const id = takeover.instanceId;
  const account = accounts.find((entry) => entry.id === `engine:${id}` || (entry.row && idsOf(entry.row).includes(id)));
  if (!account) return takeover.engineLabel;
  return account.serving || account.blocked ? undefined : account.name;
}

/** Every signed-in account with a window, for a place that names no bot (the
 * account menu's Usage). */
export function allAccounts(rows: readonly PlanRow[], limits: readonly EngineLimit[] = [], now = Date.now()): UsageAccount[] {
  return rows.filter((row) => row.state === "windows").map((row) => accountOfRow(row, undefined, limits, now));
}

/** The usage table's lines: one per account, by the one identity rule
 * (oneRowPerAccount), a signed-out one never, one whose read has no figures
 * or failed kept with its reason. */
export function accountDetails(rows: readonly PlanRow[], limits: readonly EngineLimit[] = [], now = Date.now(), identity: RowIdentity = {}): UsageAccount[] {
  return oneRowPerAccount(rows.filter((row) => row.state !== "signed-out"), identity).map((row) => accountOfRow(row, undefined, limits, now));
}

export interface UsageWindowSum {
  /** The share used, every account with this window together, 0 to 100. */
  used: number;
  /** A free account has this window: the sum bounds the room still offered. */
  live: boolean;
}

export interface UsageCumul {
  /** Null: no account has that window. */
  weekly: UsageWindowSum | null;
  fiveHour: UsageWindowSum | null;
}

/** The share used of what every account together offers, per window: the
 * mean of the accounts that have it, a blocked one counted as full (#5421
 * review M1: a blocked account brings no room in any window). */
export function usageCumul(accounts: readonly UsageAccount[]): UsageCumul {
  const sum = (read: (account: UsageAccount) => number | null): UsageWindowSum | null => {
    const part = accounts.filter((account) => read(account) !== null);
    if (!part.length) return null;
    const used = part.reduce((total, account) => total + (account.blocked ? 100 : read(account)!), 0) / part.length;
    return { used: clamp(used), live: part.some((account) => !account.blocked) };
  };
  return { weekly: sum((account) => account.weekly), fiveHour: sum((account) => account.fiveHour) };
}

export type UsageWindowName = "weekly" | "five-hour";
export type MeasureTone = "quiet" | "warning" | "danger";

export const WARNING_FROM = 75;

/** A usage measure's colour: danger only when what it measures refuses work
 * (the server's verdict, `blocked`), never on a figure alone; else warning
 * from 75%, quiet below. */
export function measureTone(percent: number | null, blocked = false): MeasureTone {
  if (blocked) return "danger";
  if (percent === null) return "quiet";
  return percent >= WARNING_FROM ? "warning" : "quiet";
}

/** The sum's measures, its verdict and its text: what a place that names no
 * bot draws (the menu bar draws it as an image), and what the message bar's
 * plan ring takes as the verdict on the whole list. */
export interface UsagePillValues {
  /** The week, every account together, 0 to 100; null: not read. */
  week: number | null;
  /** The short session, every account together. */
  fiveHour: number | null;
  /** The named figure: the fuller of the windows a free account still has. */
  named: { window: UsageWindowName; percent: number; hours: number } | null;
  /** Every account that can serve refuses work now, as the server says. */
  blocked: boolean;
  /** When the first account serves again; null when not blocked or not known. */
  backAt: number | null;
  /** The serving account refuses work and another that can serve is free.
   * Which one takes over is the server's pick (`takingOver`, #10414). */
  relay: boolean;
  /** Accounts free to serve, of all that can. */
  free: number;
  total: number;
  /** The only room left is an engine with no window: its name; else null. */
  freeEngine: string | null;
  tone: MeasureTone;
  /** "back Sat 9 PM", only when every account is blocked and a return is known; else empty. */
  back: string;
  /** "wk 44%", "5h 20%", "wk 100% · back Sat 9 PM", "wk 100% · Ollama free"; empty with no figure. */
  text: string;
}

/** A limit's reset as the usage menu says it (D-20261208-033): the hour alone
 * when it falls today ("2:20 PM"), otherwise the day and the hour ("Sat 9 PM").
 * Minutes only when there are some, the same rule as `backText`. */
export function resetClock(at: number, now = Date.now(), locale = clockLocale(), timeZone?: string): string {
  return resetClockText(at, locale, timeZone, now, { omitZeroMinutes: true });
}

/** A return time as the pill says it: the day, then the hour ("Sat 9 PM",
 * "sam. 21 h"), the minutes only when there are some. */
export function backText(at: number, locale = clockLocale(), timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {};
  try {
    const day = new Intl.DateTimeFormat(locale, { weekday: "short", ...zone }).format(at);
    const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", ...zone }).format(at);
    // "21 h 00" reads "21 h", "9:00 PM" reads "9 PM"; other minutes stay
    return `${day} ${clock.replace(/[:\s]00(?!\d)/, "")}`;
  } catch {
    return `${new Date(at).toISOString().slice(11, 16)} UTC`;
  }
}

/** "wk 44%", "5h 20%": a window's figure with its short name. */
export function windowFigure(window: UsageWindowName, percent: number, hours = 5): string {
  return window === "weekly" ? t("usagePill.week", { percent }) : t("usagePill.session", { hours, percent });
}

/** A sum as the pill writes it: 100 only when it is full; a rounding of a
 * sum under 100 never says 100. */
const shown = (sum: UsageWindowSum | null) => (sum === null ? null : sum.used >= 100 ? 100 : Math.min(99, Math.round(sum.used)));

/** The pure function of the sum: the two values and the text. `poolKnown` false: the server has not said yet who can serve the
 * bot, so nothing is called blocked (#5421 review H2). */
export function usagePill(input: { accounts: readonly UsageAccount[]; now?: number; locale?: string; timeZone?: string; poolKnown?: boolean }): UsagePillValues {
  const { accounts } = input;
  const cumul = usageCumul(accounts);
  const total = accounts.length;
  const free = accounts.filter((account) => !account.blocked).length;
  const blocked = input.poolKnown !== false && total > 0 && free === 0;
  const week = shown(cumul.weekly);
  const fiveHour = shown(cumul.fiveHour);
  const hours = accounts.find((account) => account.fiveHour !== null)?.hours ?? 5;
  const windows = [
    ...(cumul.weekly ? [{ window: "weekly" as const, percent: week!, hours, live: cumul.weekly.live }] : []),
    ...(cumul.fiveHour ? [{ window: "five-hour" as const, percent: fiveHour!, hours, live: cumul.fiveHour.live }] : []),
  ];
  // the fuller of the windows a free account still has (the week on a tie);
  // with none, the fuller of all
  const live = windows.filter((entry) => entry.live);
  const fullest = (live.length ? live : windows).reduce<(typeof windows)[number] | null>((best, entry) => (best === null || entry.percent > best.percent ? entry : best), null);
  const named = fullest ? { window: fullest.window, percent: fullest.percent, hours: fullest.hours } : null;
  // #5421 review M2: every account with a window is blocked, yet an engine
  // with none is free (a local model, a key chosen as a backup): no figure is
  // made up for it, the pill names it
  const freeAccount = windows.length && !live.length && free > 0
    ? accounts.find((account) => !account.blocked && account.serving) ?? accounts.find((account) => !account.blocked)
    : undefined;
  const freeEngine = freeAccount?.name ?? null;
  const backs = accounts.map((account) => account.backAt).filter((at): at is number => at !== null);
  const backAt = blocked && backs.length ? Math.min(...backs) : null;
  const back = backAt !== null ? t("usagePill.back", { time: backText(backAt, input.locale, input.timeZone) }) : "";
  const figure = named ? windowFigure(named.window, named.percent, named.hours) : "";
  const freeText = freeEngine ? t("usagePill.freeEngine", { name: freeEngine }) : "";
  return {
    week, fiveHour, named, blocked, backAt, free, total, freeEngine,
    relay: input.poolKnown !== false && free > 0 && accounts.some((account) => account.serving && account.blocked),
    tone: blocked ? "danger" : freeEngine ? "warning" : measureTone(named?.percent ?? null),
    back,
    text: [figure, back || freeText].filter(Boolean).join(" · "),
  };
}

/** An account's state in words, for every list that draws it (the message
 * bar's panel, the account menu's table): what stops it or what its read
 * said, and, with no figure, why there is none. */
export function accountWords(account: UsageAccount): { alert: string | null; none: string | null } {
  const said = account.row?.note ?? account.row?.message ?? null;
  const none = hasFigure(account) ? null
    : account.unlimited ? t("usageDetail.noLimit")
      : account.reading === "pending" ? t("usageDetail.reading")
        : account.reading === "failed" && !said ? t("usageDetail.unread") : t("usageDetail.noFigure");
  return { alert: said ?? (account.blocked ? t(account.held ? "usageDetail.limiting" : "usageDetail.limitReached") : null), none };
}

/** Global surfaces show one account's actual readings. A pool's remaining
 * capacity and failover verdict belong to the conversation only. */
export function accountsUsage(rows: readonly PlanRow[], limits: readonly EngineLimit[] = [], now = Date.now(), favorite: string | null = null) {
  // Only the global summary substitutes a live block for an older reading.
  // Leave the account breakdown and the conversation's capacity untouched.
  const accounts = allAccounts(rows, limits, now).map(account => {
    if (!account.blocked || !account.row) return account;
    const ids = idsOf(account.row);
    const limit = limits.find(item => item.blocked && ids.includes(item.engine) && item.resetsAt === account.backAt);
    if (limit?.window === "weekly") return { ...account, weekly: 100, weeklyResetsAt: account.backAt ?? undefined };
    if (limit?.window === "5-hour") return { ...account, fiveHour: 100, fiveHourResetsAt: account.backAt ?? undefined };
    return { ...account, otherWindow: true };
  }).filter(account => account.blocked || hasFigure(account));
  const rank = (entry: UsageAccount) => entry.blocked ? 100 : Math.round(fuller(entry));
  const account = accounts.reduce<UsageAccount | null>((best, next) =>
    !best || rank(next) > rank(best) || (rank(next) === rank(best) && next.id === favorite) ? next : best, null);
  const percentOf = (used: number | null) => used === null ? null : shown({ used, live: true });
  const week = percentOf(account?.weekly ?? null);
  const fiveHour = percentOf(account?.fiveHour ?? null);
  const weekly = (account?.weekly ?? -1) >= (account?.fiveHour ?? -1);
  const percent = account?.blocked ? 100 : weekly ? week : fiveHour;
  const hours = account?.hours ?? 5;
  const window: UsageWindowName = weekly ? "weekly" : "five-hour";
  const named = percent === null ? null : { window, percent, hours };
  const reset = account?.blocked ? account.backAt : weekly ? account?.weeklyResetsAt : account?.fiveHourResetsAt;
  const period = account?.otherWindow ? t("usageDetail.limitReached") : weekly ? t("usageDetail.week") : t("usage.limits.session", { hours });
  const detail = account ? [account.name, period, reset && t("usageDetail.resets", { time: resetClock(reset, now) })].filter(Boolean).join(" · ") : "";
  return { week, fiveHour, named, account, detail };
}

export interface UsageProviderGroup {
  /** The provider's name, the group's heading. */
  provider: string;
  /** Every account of the provider: the free ones first (the serving one, then
   * the most room), then the ones at their limit (the first back first). */
  accounts: UsageAccount[];
}

export interface UsageDetailLayout {
  groups: UsageProviderGroup[];
  /** How many accounts are free, across the groups. */
  free: number;
}

const fuller = (account: UsageAccount) => Math.max(account.weekly ?? 0, account.fiveHour ?? 0);

/** The detail's rows (M-20261204-029, M-20261204-030): one group per
 * provider, the serving account's provider first then the others by name;
 * inside a group the free accounts first, the accounts at their limit below.
 * Nothing folds. */
export function usageDetailLayout(accounts: readonly UsageAccount[]): UsageDetailLayout {
  const order = accounts.map((account, index) => ({ account, index }));
  const rank = (a: { account: UsageAccount; index: number }, b: { account: UsageAccount; index: number }) =>
    Number(a.account.blocked) - Number(b.account.blocked)
    || Number(b.account.serving) - Number(a.account.serving)
    || (a.account.blocked ? (a.account.backAt ?? Infinity) - (b.account.backAt ?? Infinity) : fuller(a.account) - fuller(b.account))
    || a.index - b.index;
  const byProvider = new Map<string, typeof order>();
  for (const entry of order) {
    const key = entry.account.provider;
    byProvider.set(key, [...(byProvider.get(key) ?? []), entry]);
  }
  const groups = [...byProvider].map(([provider, entries]) => ({
    provider,
    serving: entries.some((entry) => entry.account.serving),
    accounts: [...entries].sort(rank).map((entry) => entry.account),
  }));
  groups.sort((a, b) => Number(b.serving) - Number(a.serving) || a.provider.localeCompare(b.provider));
  return { groups: groups.map(({ provider, accounts: list }) => ({ provider, accounts: list })), free: accounts.filter((account) => !account.blocked).length };
}
