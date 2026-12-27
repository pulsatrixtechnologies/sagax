// Settings > Usage serves only the signed-in person.
import { useEffect, useState } from "react";
import { api, ApiError } from "@/state/store";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { t, activeLocale } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { canViewUsage } from "@/lib/viewer";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { useAccountIdentity } from "@/lib/use-account-identity";
import { accountLimitRows } from "@/lib/plan-usage";
import type { LocaleKey } from "@/locales";
import {
  costOf,
  costTrend,
  formatCost,
  parseCapInput,
  personalUsagePeriods,
  previousCyclePeriod,
  usageLocale,
  usageQuery,
  type PersonalSpendCap,
  type PersonalUsageGroup,
  type PersonalUsageSummary,
} from "@/lib/usage-personal";
import { LimitCell, LimitMeter, LimitRow, PlanUsageView, RenewalFoot, usePlanUsage } from "./PlanUsage";
import { PlanUsageHistoryView, usePlanHistory } from "./PlanUsageHistory";
import { SettingsSubPageRow } from "./SettingsSubPage";
import { ConfirmPill, FIELD, FoldRow, PILL, PRIMARY_PILL, SettingsGroup } from "./SettingsPrimitives";
import { SettingsChoiceBlocks } from "./settings/SettingsChoiceBlocks";
import { PageSegment } from "./content-page";
import { formatTileShare, seriesColor, UsageChartCard } from "./usage-chart/UsageChartCard";
import { readableError } from "@/lib/plain-error";
import { engineLabel } from "@/lib/human-label";
import { KNOWN_ACCOUNT } from "./bot-settings/BotUsageBreakdown";

export interface PersonalUsage {
  month: PersonalUsageSummary;
  previous: PersonalUsageSummary;
  days30: PersonalUsageSummary;
  byBot: PersonalUsageSummary;
  byModel: PersonalUsageSummary;
}

/** One billing cycle's totals and breakdowns: the current month (already
 * loaded, plus the by-provider list) or the whole previous month. */
export interface CycleDetail {
  total: PersonalUsageSummary;
  byBot: PersonalUsageSummary;
  byModel: PersonalUsageSummary;
  /** null where the server does not group by engine (an older one). */
  byEngine: PersonalUsageSummary | null;
  /** null (or absent) where the server does not group by project (an older one). */
  byProject?: PersonalUsageSummary | null;
}

export type UsageCycle = "current" | "previous";

const optional = async <T,>(read: Promise<T>): Promise<T | null> => read.catch(() => null);

/** "Cycle précédent": last month in full, by bot, by model and by provider.
 * The current cycle's own by-provider list rides along on the same call shape. */
export async function loadCycleDetail(cycle: UsageCycle, usage: PersonalUsage, now = new Date(), get: <T>(path: string) => Promise<T> = api): Promise<CycleDetail> {
  if (cycle === "current") {
    const range = personalUsagePeriods(now).month;
    const [byEngine, byProject] = await Promise.all([
      optional(get<PersonalUsageSummary>(usageQuery(range, "engine"))),
      optional(get<PersonalUsageSummary>(usageQuery(range, "project"))),
    ]);
    return { total: usage.month, byBot: usage.byBot, byModel: usage.byModel, byEngine, byProject };
  }
  const range = previousCyclePeriod(now);
  const [total, byBot, byModel, byEngine, byProject] = await Promise.all([
    get<PersonalUsageSummary>(usageQuery(range, "day")),
    get<PersonalUsageSummary>(usageQuery(range, "bot")),
    get<PersonalUsageSummary>(usageQuery(range, "model")),
    optional(get<PersonalUsageSummary>(usageQuery(range, "engine"))),
    optional(get<PersonalUsageSummary>(usageQuery(range, "project"))),
  ]);
  return { total, byBot, byModel, byEngine, byProject };
}

/** The Cost card's error: "failed" for a read that failed, "unavailable"
 * when the server answers neither route (older than per-person cost). */
export type PersonalUsageError = "failed" | "unavailable";

/** No per-person cost on this server: it knows neither GET /api/me/usage nor
 * lets this person read GET /api/usage?mine=1. */
export class PersonalUsageUnavailable extends Error {
  constructor() {
    super("personal usage unavailable");
    this.name = "PersonalUsageUnavailable";
  }
}

/** A server older than 0.5.4 does not know GET /api/me/usage: an admin
 * session meets a 404, a member's session the admin scope every unknown
 * route requires (403). 0.5.4 opens the route to every member, so that
 * refusal never comes from a server that has it. */
function olderServer(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 404) return true;
  // #4471: the gate's code `admin_route`; an older server says "lacks the admin scope".
  return error.status === 403 && (error.body?.code === "admin_route" || (typeof error.body?.error === "string" && /lacks the admin scope/.test(error.body.error)));
}

async function readPersonalUsage(now: Date, get: <T>(path: string) => Promise<T>, legacy: boolean): Promise<PersonalUsage> {
  const periods = personalUsagePeriods(now);
  // the month first: an older server answers it with a refusal before any other read
  const month = await get<PersonalUsageSummary>(usageQuery(periods.month, "day", legacy));
  const [previous, days30, byBot, byModel] = await Promise.all([
    get<PersonalUsageSummary>(usageQuery(periods.previous, "day", legacy)),
    get<PersonalUsageSummary>(usageQuery(periods.days30, "day", legacy)),
    get<PersonalUsageSummary>(usageQuery(periods.month, "bot", legacy)),
    get<PersonalUsageSummary>(usageQuery(periods.month, "model", legacy)),
  ]);
  return { month, previous, days30, byBot, byModel };
}

/** GET /api/me/usage once; on a server older than 0.5.4, the same person's
 * turns from GET /api/usage?mine=1 (as iOS, #535). When that is refused too,
 * PersonalUsageUnavailable. */
export async function loadPersonalUsage(now = new Date(), get: <T>(path: string) => Promise<T> = api): Promise<PersonalUsage> {
  try {
    return await readPersonalUsage(now, get, false);
  } catch (error) {
    if (!olderServer(error)) throw error;
  }
  try {
    return await readPersonalUsage(now, get, true);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) throw new PersonalUsageUnavailable();
    throw error;
  }
}

/** Plan windows come from GET /api/plan-usage: a person's own on an
 * organization server, an admin read on a solo server (a paired device
 * without the admin scope would only meet a 403 there). The Plan card is
 * drawn either way (2026-10-16); false only spares the request and says the
 * plan is unavailable for this account. */
export function planUsageShown(input: { organization: boolean; viewUsage: boolean }): boolean {
  return input.organization || input.viewUsage;
}

// M-20261208-067: hide the spending limit on the Usage page.
const SHOW_SPENDING_LIMIT = false;
const readSpendCap = () => api<PersonalSpendCap>("/api/me/spend-cap");
const writeSpendCap = (monthlyUsd: number | null) => api<PersonalSpendCap>("/api/me/spend-cap", { method: "PUT", body: JSON.stringify({ monthlyUsd }) });

/** An engine's name as the engine picker shows it: its default instance, else the first of that driver. */
function engineDisplayName(instances: ReadonlyArray<{ instanceId: string; driverKind: string; displayName: string }>, driver: string): string | null {
  const ofDriver = instances.filter((instance) => instance.driverKind === driver);
  return (ofDriver.find((instance) => instance.instanceId === driver) ?? ofDriver[0])?.displayName ?? null;
}

/** Every member sees this page (2026-10-15): it shows their own usage only. */
export function UsageSection() {
  const state = useStoreSelector((current) => ({ config: current.config, instances: current.instances }), shallowEqual);
  const dispatch = useStoreDispatch();
  const org = usePerspicaxOrg();
  const [reload, setReload] = useState(0);
  const [usage, setUsage] = useState<PersonalUsage | null>(null);
  const [error, setError] = useState<PersonalUsageError | null>(null);
  useEffect(() => {
    let alive = true;
    setError(null);
    loadPersonalUsage().then(
      (next) => { if (alive) setUsage(next); },
      (failure) => { if (alive) setError(failure instanceof PersonalUsageUnavailable ? "unavailable" : "failed"); },
    );
    return () => { alive = false; };
  }, [reload]);
  const [cap, setCap] = useState<PersonalSpendCap | null>(null);
  useEffect(() => {
    let alive = true;
    if (!SHOW_SPENDING_LIMIT) return;
    readSpendCap().then((next) => { if (alive) setCap(next); }, () => { /* an older server: no limit row */ });
    return () => { alive = false; };
  }, [reload]);
  const [cycle, setCycle] = useState<UsageCycle>("current");
  const [detail, setDetail] = useState<{ cycle: UsageCycle; data: CycleDetail } | null>(null);
  useEffect(() => {
    if (!usage) return;
    let alive = true;
    loadCycleDetail(cycle, usage).then(
      (data) => { if (alive) setDetail({ cycle, data }); },
      () => { if (alive) setDetail(null); },
    );
    return () => { alive = false; };
  }, [cycle, usage]);
  const planShown = planUsageShown({ organization: org !== null, viewUsage: canViewUsage(state.config) });
  const plan = usePlanUsage(planShown);
  // #2757: the history follows each reading of the windows above.
  const planHistory = usePlanHistory(planShown, plan.report?.fetchedAt ? Date.parse(plan.report.fetchedAt) || 0 : 0);
  const identity = useAccountIdentity();
  const hasPlan = !plan.unavailable && accountLimitRows(plan.report, identity).length > 0;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <UsagePlan
        usage={usage}
        error={error}
        hasPlan={hasPlan}
        planLoading={plan.loading}
        onRetry={() => { setReload((count) => count + 1); plan.onRefresh(); }}
      />
      <PlanUsageView {...plan} leading={SHOW_SPENDING_LIMIT && cap?.supported ? <SpendCapRow data={cap} onChange={setCap} now={plan.now} /> : null} />
      {usage && <UsageBreakdown usage={usage} engineName={(driver) => engineDisplayName(state.instances, driver)} cycle={cycle} onCycle={setCycle} detail={detail?.cycle === cycle ? detail.data : null} />}
      <UsageDetail
        planHistory={planShown && !plan.unavailable ? <PlanUsageHistoryView history={planHistory.history} failed={planHistory.failed} now={plan.now} /> : null}
        onOpenTraces={() => dispatch({ type: "toggleAppSettings", open: true, section: "usage", subPage: "usage.traces" })}
      />
    </div>
  );
}

/** "Dec 1", "1er déc.": the day the monthly cost and the limit renew. */
export function renewalDay(now = new Date()): string {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  try {
    const parts = new Intl.DateTimeFormat(usageLocale(), { day: "numeric", month: "short", timeZone: "UTC" }).formatToParts(at);
    const french = activeLocale().startsWith("fr");
    return parts.map((part) => (french && part.type === "day" && part.value === "1" ? "1er" : part.value)).join("").replace(/ /g, " ");
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

function barTone(percent: number, warn: boolean, exceeded: boolean): string {
  if (exceeded || percent >= 100) return "bg-danger";
  if (warn || percent >= 80) return "bg-warning";
  return "bg-accent";
}

/** #4445: the "My plan" card that held only the month's renewal is gone
 * (the renewal is said on the spending limit's row). With neither a cost nor
 * a plan window the page still says so once, with Try again, instead of a
 * card per missing figure; otherwise nothing. */
export function UsagePlan({ error, hasPlan = false, planLoading = false, onRetry }: {
  usage: PersonalUsage | null;
  error: PersonalUsageError | null;
  /** An engine reports its plan windows (the limits group then speaks for the page). */
  hasPlan?: boolean;
  planLoading?: boolean;
  onRetry?: () => void;
}) {
  if (error === null || hasPlan || planLoading) return null;
  return (
    <div data-settings-card="usage.headline" className="contents">
      <SettingsGroup groupId="usage-unavailable">
        <div role="status" className="flex flex-wrap items-center gap-3 px-3.5 py-2.5" data-usage-unavailable={error}>
          <p className="min-w-0 flex-1 text-[13px] text-ink-secondary">{t("usage.headline.unavailable")}</p>
          {onRetry && <button type="button" className={PILL} onClick={onRetry} data-usage-retry>{t("planUsage.tryAgain")}</button>}
        </div>
      </SettingsGroup>
    </div>
  );
}

/** Limite de dépenses: the person's own monthly limit, the first row of
 * Usage limits. #4445: one slim row of the same block as the accounts (its
 * label and monthly amount, then in the first column the percent, the bar,
 * the amount spent and the month's renewal, in the second Edit). A reached
 * limit stops new turns (the server answers 409 spend_cap) until it is raised
 * here; near or at the limit, one coloured line says so under the row. Edit
 * opens the field in place. */
export function SpendCapRow({ data, write = writeSpendCap, onChange, defaultEditing = false, now = Date.now() }: {
  data: PersonalSpendCap;
  write?: (monthlyUsd: number | null) => Promise<PersonalSpendCap>;
  onChange?: (next: PersonalSpendCap) => void;
  defaultEditing?: boolean;
  /** When the month's renewal is read from. */
  now?: number;
}) {
  const [editing, setEditing] = useState(defaultEditing);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data.supported) return null;
  const parsed = parseCapInput(text, data.minUsd);
  const save = async (value: number | null) => {
    setBusy(true);
    setFailed(null);
    try {
      onChange?.(await write(value));
      setText("");
      setEditing(false);
    } catch (error) {
      setFailed(readableError(error));
    } finally {
      setBusy(false);
    }
  };
  const cap = data.cap;
  const status = cap && (cap.exceeded || cap.warn) ? (
    <p className={cn("px-3.5 pb-1.5 text-[12px] leading-4", cap.exceeded ? "text-danger" : "text-warning")} data-cap-status={cap.exceeded ? "reached" : "near"}>
      {cap.exceeded ? t("usage.cap.reached") : t("usage.cap.nearing")}
    </p>
  ) : cap ? <span className="sr-only" data-cap-status="within">{t("usage.cap.within")}</span> : null;
  return (
    <div role="group" aria-label={t("usage.cap.title")} data-settings-row="cap-state">
      <LimitRow name={t("usage.cap.title")} detail={cap ? t("usage.cap.perMonth", { cap: formatCost(cap.monthlyUsd) }) : t("usage.cap.noneShort")}>
        {cap && (
          <LimitCell col={1}>
            <LimitMeter
              data-usage-bar="cap"
              label={<span data-cap-spent="">{formatCost(cap.spentUsd)}</span>}
              percent={cap.percent}
              tone={barTone(cap.percent, cap.warn, cap.exceeded)}
              ariaLabel={t("usage.cap.title")}
              foot={<RenewalFoot date={renewalDay(new Date(now))} />}
              footTitle={t("usage.cap.spent", { spent: formatCost(cap.spentUsd), cap: formatCost(cap.monthlyUsd), percent: cap.percent })}
            />
          </LimitCell>
        )}
        {!editing && (
          <LimitCell col={2} className="flex justify-end">
            <button type="button" className={PILL} onClick={() => setEditing(true)} data-cap-edit>{t("usage.cap.edit")}</button>
          </LimitCell>
        )}
      </LimitRow>
      {status}
      {editing && (
        <div className="flex flex-col gap-2 px-3.5 pb-2.5 pt-1" data-settings-row="cap-edit">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              inputMode="decimal"
              className={cn(FIELD, "w-40")}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={cap ? t("usage.cap.raisePlaceholder") : t("usage.cap.placeholder")}
              aria-label={t("usage.cap.monthly")}
              aria-invalid={text !== "" && parsed === null}
              data-cap-input
            />
            <button type="button" className={PRIMARY_PILL} disabled={busy || parsed === null} onClick={() => parsed !== null && void save(parsed)} data-cap-save>
              {cap ? t("usage.cap.raise") : t("usage.cap.set")}
            </button>
            {cap && <ConfirmPill label={t("usage.cap.remove")} confirmLabel={t("usage.cap.removeConfirm")} onConfirm={() => void save(null)} disabled={busy} />}
            <button type="button" className={PILL} onClick={() => { setEditing(false); setText(""); setFailed(null); }} data-cap-cancel>{t("common.cancel")}</button>
          </div>
          {text !== "" && parsed === null && <p role="alert" className="text-[12px] text-danger">{t("usage.cap.invalid", { min: formatCost(data.minUsd) })}</p>}
          {failed && <p role="alert" className="text-[12px] text-danger">{failed}</p>}
          <p className="text-[12px] leading-4 text-ink-secondary">{t("usage.cap.hint")}</p>
        </div>
      )}
    </div>
  );
}

export type UsageSegment = "provider" | "bot" | "model" | "project";

const SEGMENT_LABEL: Record<UsageSegment, LocaleKey> = {
  provider: "usage.breakdown.byProvider",
  bot: "usage.personal.byBot",
  model: "usage.personal.byModel",
  project: "usage.breakdown.byProject",
};

/** "Nov 12", "12 nov.": a day of the chart, the same in any zone. */
function chartDay(key: string, withYear = false): string {
  try {
    return new Intl.DateTimeFormat(usageLocale(), { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));
  } catch {
    return key;
  }
}

function rangeDays(range: { from: string; to: string }): string[] {
  const days: string[] = [];
  for (let at = Date.parse(`${range.from}T00:00:00Z`); at <= Date.parse(`${range.to}T00:00:00Z`); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

/** The engine a by-provider group stands for: the name the app gives it (the
 * instance's display name, as the engine picker shows it), the known fixed
 * ones, else a readable word; never the raw driver id. */
export function engineGroupLabel(group: PersonalUsageGroup, engineName?: (driverKind: string) => string | null): string {
  const driver = group.key.replace(/^engine:/, "") || group.label;
  if (driver === "openai-compat") return t("providerKeys.openaiCompat");
  const named = KNOWN_ACCOUNT[driver] ?? engineName?.(driver) ?? null;
  return engineLabel(named, named ? driver : plainWords(group.label || driver));
}

/** "kimiAgent" -> "Kimi", "some-engine" -> "Some engine"; a label that already has spaces is kept. */
function plainWords(raw: string): string {
  if (/\s/.test(raw)) return raw;
  const words = raw.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_-]+/).filter(Boolean);
  if (words.length > 1 && words[words.length - 1]!.toLowerCase() === "agent") words.pop();
  const text = words.join(" ");
  return text ? text[0]!.toUpperCase() + text.slice(1) : raw;
}

// M-20261208-097: keep the comparison available while hiding its row.
const SHOW_MONTH_COMPARISON = false;

export function UsageBreakdown({ usage, cycle = "current", onCycle, detail = null, initialSegment = "provider", engineName }: {
  /** The name the app gives an engine (its driver kind in): the instance's display name. */
  engineName?: (driverKind: string) => string | null;
  usage: PersonalUsage;
  cycle?: UsageCycle;
  onCycle?: (next: UsageCycle) => void;
  /** The shown cycle's breakdowns once loaded; the previous cycle's totals come from here. */
  detail?: CycleDetail | null;
  initialSegment?: UsageSegment;
}) {
  const [segment, setSegment] = useState<UsageSegment>(initialSegment);
  const previousCycle = cycle === "previous";
  const shownTotal = previousCycle ? detail?.total : usage.month;
  const groupCost = (group: PersonalUsageGroup | undefined) => {
    const amount = group?.apiCostUsd;
    return typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? amount : 0;
  };
  const current = groupCost(shownTotal?.total);
  const trend = SHOW_MONTH_COMPARISON && !previousCycle ? costTrend(costOf(shownTotal), costOf(usage.previous)) : null;
  // M-20261208-069: provider is the engine, not the origin of a turn.
  const providers = detail?.byEngine?.groups ?? null;
  const waiting = previousCycle && !detail;
  const lists: Record<UsageSegment, PersonalUsageGroup[] | null> = {
    bot: (previousCycle ? detail?.byBot : usage.byBot)?.groups ?? [],
    model: (previousCycle ? detail?.byModel : usage.byModel)?.groups ?? [],
    provider: providers,
    // GAP-7a (#9260): the project groups ride on the cycle detail; null where
    // the server does not group by project, so the segment stays hidden.
    project: detail?.byProject?.groups ?? null,
  };
  const offered = (["provider", "bot", "model", "project"] as const).filter((id) => lists[id] !== null);
  const active: UsageSegment = lists[segment] ? segment : "bot";
  // the most turns first: the card counts turns (M-20261208-071)
  // #10224: the server's "unassigned" bucket key carries its label in the
  // reader's language, like the engine groups above
  const groups = [...(lists[active] ?? [])].sort((x, y) => y.turns - x.turns).map((group) => active === "provider" ? { ...group, label: engineGroupLabel(group, engineName) } : active === "project" && group.key === "unassigned" ? { ...group, label: t("usage.project.unassigned") } : group);
  const range = previousCycle ? previousCyclePeriod() : personalUsagePeriods().days30;
  const days = rangeDays(range);
  // One period for the headline and the chart (#6016): the days the chart plots.
  const rangeLabel = days.length > 0 ? t("botProfile.usage.chart.rangeTo", { from: chartDay(days[0]!), to: chartDay(days[days.length - 1]!, true) }) : "";
  // M-20261208-071: an account on a subscription has no price per turn, so an amount there means nothing. The
  // card counts turns; an amount shows only for what a key billed per use really cost.
  const sum = groups.reduce((total, group) => total + group.turns, 0);
  const turnsNow = shownTotal?.total.turns ?? 0;
  const dailyTurns = (() => {
    const byDay = new Map(((previousCycle ? detail?.total : usage.days30)?.groups ?? []).map((group) => [group.key.replace(/^day:/, "").slice(0, 10), group.turns]));
    return days.map((key) => byDay.get(key) ?? 0);
  })();
  const color = (index: number) => seriesColor(index);
  // M-20261208-068: fifty bots, models or sources must not draw fifty tiles. The five largest keep a tile and
  // a colour; the others are one grey « Others » tile, and the whole ranked list opens on demand.
  const TOP = 5;
  const [showAll, setShowAll] = useState(false);
  const rest = groups.length > TOP + 1 ? groups.slice(TOP) : [];
  const others: PersonalUsageGroup | null = rest.length > 0
    ? { key: "__others", label: t("usage.breakdown.others", { count: rest.length }), turns: rest.reduce((n, g) => n + g.turns, 0), costUsd: null, apiCostUsd: rest.reduce((sum, group) => sum + groupCost(group), 0) }
    : null;
  const tiles = others ? [...groups.slice(0, TOP), others] : groups;
  const tileColor = (group: PersonalUsageGroup, index: number) => (group.key === "__others" ? "color-mix(in srgb, var(--color-ink) 28%, transparent)" : color(index));
  return (
    <div data-settings-card="usage.breakdown" className="contents">
      <SettingsGroup title={t("usage.group.breakdown")} groupId="usage-breakdown">
        <div className="usage-chart @container flex min-w-0 flex-col gap-5 px-3.5 pb-3 pt-3" data-usage-breakdown={active}>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 [&>[data-ui-movable-block]]:min-w-0 [&>[data-ui-movable-block]]:basis-full" data-settings-row="month">
            <div className="flex min-w-0 flex-col">
              <span className="text-[26px] font-medium leading-8 tabular-nums text-ink" data-usage-cycle-turns="">{shownTotal ? t("usage.personal.turns", { turns: turnsNow }) : t("planUsage.loading")}</span>
              <span className="mt-0.5 text-[13px] leading-[18px] text-ink-secondary" data-usage-period="">
                {previousCycle ? previousCycleLabel() : t("usage.personal.breakdownSummary")}
                {rangeLabel && <> · {rangeLabel}</>}
              </span>
              {/* M-20261208-097: the comparison with last month is hidden; the billed amount stays. */}
              {current > 0 && (
                <span className="mt-2 text-[13px] leading-[18px] text-ink" data-usage-rest="">
                  <span data-usage-cycle-cost="">{t("usage.breakdown.billed", { amount: formatCost(current) })}</span>
                </span>
              )}
              {trend !== null && (
                <span data-usage-trend={trend} className={cn(trend > 0 ? "text-warning" : "text-success")}>
                  {t(trend > 0 ? "usage.personal.trendUp" : trend < 0 ? "usage.personal.trendDown" : "usage.personal.trendSame", { percent: Math.abs(trend) })}
                </span>
              )}
            </div>
            <SettingsChoiceBlocks zoneId="usageBreakdown" items={{
              segments: <div data-usage-segments={active} className={cn(
                "shrink-0 max-w-full touch:my-2.5",
                "[&>div]:h-auto [&>div]:flex-wrap [&>div]:gap-y-1 [&>div]:rounded-xl",
                // Keep each 20px pill, with 12px of transparent hit area above and below.
                "touch:[&>div]:gap-y-6 touch:[&_button]:relative touch:[&_button]:after:absolute touch:[&_button]:after:inset-x-0 touch:[&_button]:after:-inset-y-3",
                "touch:@max-[350px]:[&>div]:bg-transparent touch:@max-[350px]:[&_button]:flex-[1_0_45%] touch:@max-[350px]:[&_button[aria-pressed=false]]:bg-ink/[0.06]",
              )}>
                <PageSegment<UsageSegment>
                  compact
                  label={t("usage.breakdown.segmentAria")}
                  value={active}
                  options={offered.map((id) => ({ value: id, label: t(SEGMENT_LABEL[id]) }))}
                  onChange={setSegment}
                />
              </div>,
              figures: waiting ? <p role="status" className="mt-2 basis-full text-[13px] text-ink-secondary">{t("planUsage.loading")}</p> : (
                <div className="@container mt-2 flex min-w-0 basis-full flex-col gap-4">
                  <div aria-hidden="true" data-usage-share-bar="" className="flex h-1.5 min-w-0 gap-0.5 overflow-clip rounded-full bg-inset">
                    {tiles.map((group, index) => group.turns > 0 && (
                      <span key={group.key} className="block h-full min-w-[2px]" style={{ flexGrow: group.turns, flexBasis: 0, backgroundColor: tileColor(group, index) }} />
                    ))}
                  </div>
                  {groups.length === 0 ? (
                    <p className="text-[13px] text-ink-secondary">{t("usage.personal.none")}</p>
                  ) : (
                    <ul data-usage-list={active} className="m-0 grid list-none grid-cols-1 @[280px]:grid-cols-2 gap-x-3 gap-y-4 p-0 @[320px]:gap-x-6 @[520px]:grid-cols-3">
                      {tiles.map((group, index) => (
                        <li key={group.key} className="flex min-w-0 flex-col gap-0.5" data-usage-group={group.key}>
                          <span className="flex min-w-0 items-center gap-2">
                            <span aria-hidden="true" data-usage-swatch="" className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: tileColor(group, index) }} />
                            <span className="min-w-0 truncate text-[13px] leading-[18px] text-ink-secondary" title={group.label}>{group.label}</span>
                          </span>
                          <span className="flex min-w-0 flex-wrap gap-x-1 pl-4 text-[13px] leading-[18px] tabular-nums text-ink">
                            <span className="whitespace-nowrap">
                              {t("usage.personal.turns", { turns: group.turns })}
                              {sum > 0 && <> · {formatTileShare(group.turns / sum)}</>}
                            </span>
                            {groupCost(group) > 0 && <span className="whitespace-nowrap text-ink-secondary"> · {formatCost(groupCost(group))}</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {rest.length > 0 && (
                    <div data-usage-all={showAll ? "open" : "closed"}>
                      <button type="button" aria-expanded={showAll} onClick={() => setShowAll((open) => !open)}
                        className="rounded-md text-[13px] leading-[18px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70">
                        {t(showAll ? "usage.breakdown.showTop" : "usage.breakdown.showAll", { count: groups.length })}
                      </button>
                      {showAll && (
                        <ul className="m-0 mt-2 max-h-[264px] list-none overflow-y-auto rounded-xl border-[0.5px] border-border p-0" data-usage-all-list="">
                          {groups.map((group, index) => (
                            <li key={group.key} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 px-3 py-1.5 text-[13px] leading-[18px] tabular-nums @[400px]:flex [&+li]:border-t-[0.5px] [&+li]:border-border">
                              <span className="w-5 shrink-0 text-right text-ink-tertiary">{index + 1}</span>
                              <span className="min-w-0 flex-1 truncate text-ink" title={group.label}>{group.label}</span>
                              <span className="col-span-2 flex flex-wrap items-center justify-end gap-x-3 @[400px]:contents">
                                <span className="shrink-0 text-ink">{t("usage.personal.turns", { turns: group.turns })}</span>
                                <span className="@[400px]:w-12 shrink-0 text-right text-ink-secondary">{sum > 0 ? formatTileShare(group.turns / sum) : ""}</span>
                                <span className="@[400px]:w-20 shrink-0 text-right text-ink-secondary">{groupCost(group) > 0 ? formatCost(groupCost(group)) : ""}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              ),
            }} />
          </div>
          {!waiting && (
            <UsageChartCard
              className="rounded-none bg-transparent px-0 pb-0 pt-0"
              rangeLabel={previousCycle ? previousCycleLabel() : rangeLabel}
              onPrev={onCycle && !previousCycle ? () => onCycle("previous") : undefined}
              onNext={onCycle && previousCycle ? () => onCycle("current") : undefined}
              days={days.map((key) => ({ key, label: chartDay(key) }))}
              series={[{ id: "turns", label: t("usage.breakdown.turnsSeries"), share: 1, values: dailyTurns, color: color(0) }]}
              formatValue={(value) => t("usage.personal.turns", { turns: Math.round(value) })}
              formatAxis={(value) => String(Math.round(value))}
              legend="none"
              shape="area"
              chartLabel={t("usage.breakdown.chartAria")}
              empty={t("usage.personal.none")}
            />
          )}
        </div>
      </SettingsGroup>
    </div>
  );
}

/** Detail: the plan windows' history and the per-job traces on their own sub-page. */
export function UsageDetail({ planHistory = null, onOpenTraces }: {
  /** #2757: past plan windows, "% of limit used" per period. */
  planHistory?: React.ReactNode;
  onOpenTraces?: () => void;
}) {
  return (
    <div data-settings-card="usage.detail" className="contents">
      <SettingsGroup title={t("usage.detail.title")} groupId="detail">
        {planHistory && (
          <FoldRow cardId="usage.planHistory" label={t("planHistory.title")} description={t("planHistory.summary")}>
            {planHistory}
          </FoldRow>
        )}
        {onOpenTraces && (
          <SettingsSubPageRow
            bare
            cardId="usage.traces"
            title={t("usage.trace.title")}
            summary={t("usage.traces.summary")}
            actionLabel={t("usage.traces.open")}
            onOpen={onOpenTraces}
          />
        )}
      </SettingsGroup>
    </div>
  );
}

/** "septembre 2026": the month a previous-cycle figure is for. */
function previousCycleLabel(now = new Date()): string {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  try {
    return new Intl.DateTimeFormat(usageLocale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(at);
  } catch {
    return at.toISOString().slice(0, 7);
  }
}
