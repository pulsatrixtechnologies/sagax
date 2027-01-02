// Settings > Usage: each signed-in account's subscription limits. This is not
// the token ledger below it: each provider reports its own short (rolling
// hours) and weekly windows.
//
// #4418 (owner, 2026-11-15): "la seule autre chose de pertinent est un
// simple façon de voir le % used x h et weekly de chaque compte". One line
// per account the person is signed in to, under the name they gave it: the
// short window's percent used (with the vendor's hours) and the week's, each
// with its renewal. Nothing else: connecting, keys and providers with no
// signed-in account live in Providers. A window the vendor does not report is
// absent. An account whose read failed stays with its reason
// (#1774). The group is always drawn (2026-10-16): with no account it says so
// in one line. It is the page's "My plans" group (#4095). #4445: one
// slim row per account (LimitRow), its two windows as slim meters
// (LimitMeter), the favourite first then the account closest to a limit.
// #5987: the two windows are two fixed columns shared by every row.
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, RotateCw, Star } from "lucide-react";
import { usePlanUsageReader } from "./usePlanUsageReader";
import { useStoreDispatch } from "@/state/store-selector";
import { openModelKeysSettings } from "@/lib/settings-link";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useAccountIdentity } from "@/lib/use-account-identity";
import { accountLimitRows, accountRowName, keepLastFigures, planRows, type KnownRow, type PlanRow, type PlanUsageReport } from "@/lib/plan-usage";
import { usageLocale } from "@/lib/usage-personal";
import { toggleUsageFavorite, useUsageFavorite } from "@/lib/usage-favorite";
import { SettingsChoiceBlocks } from "./settings/SettingsChoiceBlocks";
import { SettingsGroup } from "./SettingsPrimitives";

function dueResetDeadlines(report: PlanUsageReport, now: number, seen: Set<string>): string[] {
  const due: string[] = [];
  for (const provider of planRows(report)) {
    if (provider.state !== "windows") continue;
    const stamps = [
      provider.fiveHour.available ? provider.fiveHour.resetsAt : null,
      provider.weekly.available ? provider.weekly.resetsAt : null,
      ...provider.extra.map((extra) => extra.resetsAt),
      ...provider.models.flatMap((model) => model.windows.map((entry) => entry.resetsAt)),
    ];
    for (const resetsAt of stamps) {
      if (!resetsAt || seen.has(resetsAt) || due.includes(resetsAt)) continue;
      const at = Date.parse(resetsAt);
      if (Number.isFinite(at) && at <= now) due.push(resetsAt);
    }
  }
  return due;
}

const RETRY_FLOOR_MS = 60_000;

/** Milliseconds until the next automatic read, when a row is rate limited. */
export function rateLimitDelay(report: PlanUsageReport): number | null {
  let wait: number | null = null;
  for (const provider of report.providers) {
    const failure = provider.failure;
    if (!failure || failure.kind !== "http" || failure.status !== 429) continue;
    if (provider.state === "windows" && !provider.staleSince) continue;
    const asked = (failure.retryAfterSeconds ?? 0) * 1000;
    wait = Math.max(wait ?? 0, asked, RETRY_FLOOR_MS);
  }
  return wait;
}

// The last good figures of a row whose read failed: one rule, shared with the
// usage pill of the message bar (#8292), in src/lib/plan-usage.ts.
export { keepLastFigures, type KnownRow };

function usageTone(used: number): string {
  if (used >= 90) return "bg-danger";
  if (used >= 70) return "bg-warning";
  return "bg-accent";
}

export interface PlanUsageViewProps {
  report: PlanUsageReport | null;
  loading: boolean;
  now: number;
  onRefresh: () => void;
  /** The last read failed and no earlier report is kept. */
  failed?: boolean;
  /** This account cannot read plan windows here (a solo server's windows
   * are an admin read): the card says so instead of asking. */
  unavailable?: boolean;
  /** The starred plan (its percent is the one the account menu's Usage row
   * shows) and how a star is toggled; absent: no stars. */
  favorite?: { id: string | null; onToggle: (planId: string) => void };
  /** What opens the card before the accounts (#4095: the spending limit). */
  leading?: React.ReactNode;
}

/** A plan's star: on hover or focus, and always while it is on. Offered on
 * a plan that reports windows (the ones the menu can show), and on the
 * starred one whatever its state, so it can be cleared. `always`: drawn at
 * rest too, in its line's ink (the message bar's limits, which have no
 * hovered row). */
export function FavoriteStar({ provider, favorite, always = false }: { provider: PlanRow; favorite: NonNullable<PlanUsageViewProps["favorite"]>; always?: boolean }) {
  const on = favorite.id !== null && (provider.aliasIds ?? [provider.id]).includes(favorite.id);
  if (!on && provider.state !== "windows") return null;
  const account = accountRowName(provider);
  const name = provider.plan ? `${account} ${provider.plan}` : account;
  const label = t(on ? "usage.favorite.remove" : "usage.favorite.add", { name });
  return (
    <button
      type="button"
      data-usage-favorite={on ? "on" : "off"}
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={() => favorite.onToggle(provider.id)}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent/70",
        always ? cn("meter-hit", on ? "text-ink" : "text-ink-secondary hover:text-ink") : on ? "text-accent" : "text-ink-tertiary opacity-0 hover:text-ink group-hover/plan:opacity-100 focus-visible:opacity-100 touch:opacity-100",
      )}
    >
      <Star size={13} aria-hidden="true" fill={on ? "currentColor" : "none"} />
    </button>
  );
}

/** One window of an account, as the card draws it. */
export interface PlanMeter {
  kind: "fiveHour" | "weekly" | "monthly";
  label: string;
  usedPercent: number;
  resetsAt: string | null;
}

/** The windows an account's line shows (#4418): the short window, named
 * with the vendor's own hours ("5-hour session", "Session de 5 h"), then the
 * week, then the month when the account reports one as an extra (#9350). A
 * window the vendor does not report is left out, never a zero. */
export function planMeters(provider: PlanRow): PlanMeter[] {
  const meters: PlanMeter[] = [];
  if (provider.fiveHour.available && provider.fiveHour.usedPercent != null) {
    meters.push({ kind: "fiveHour", label: t("usage.limits.session", { hours: provider.fiveHour.hours ?? 5 }), usedPercent: provider.fiveHour.usedPercent, resetsAt: provider.fiveHour.resetsAt });
  }
  if (provider.weekly.available && provider.weekly.usedPercent != null) {
    meters.push({ kind: "weekly", label: t("usage.plan.windowWeek"), usedPercent: provider.weekly.usedPercent, resetsAt: provider.weekly.resetsAt });
  }
  const monthly = provider.extra.find((entry) => entry.monthly);
  if (monthly) {
    meters.push({ kind: "monthly", label: t("usage.plan.windowMonth"), usedPercent: monthly.usedPercent, resetsAt: monthly.resetsAt });
  }
  return meters;
}

const NBSP = "\u00a0";

/** The renewal as a short date and time ("mer. 21 oct., 19 h 59", "Wed, Oct
 * 21, 7:59 PM"). Every space but the one after a comma is non-breaking, so
 * a narrow card never parts the day from its month or "19 h" from "59". */
export function renewalDate(resetsAt: string | number | null, locale = usageLocale(), timeZone?: string): string | null {
  if (!resetsAt) return null;
  const at = typeof resetsAt === "number" ? resetsAt : Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;
  try {
    const parts = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }).formatToParts(at);
    return parts.map((part) => part.type === "literal" && part.value.includes(",") ? part.value : part.value.replace(/ /g, NBSP)).join("");
  } catch {
    return null;
  }
}

/** "34%", "34 %": a limit's share in the reader's way of writing it. */
export function limitFigure(percent: number): string {
  return t("usage.limits.figure", { percent: Math.round(Math.min(100, Math.max(0, percent))) });
}

/** One row of Usage limits (#4445, #5987): a three-column grid, the name
 * (and its grey line) then the two fixed columns every row shares, the short
 * window and the week. The columns have the same width in every row, so the
 * meters line up from row to row; a window an account does not report leaves
 * its column empty in place, and every row has the same height. Each account
 * and the spending limit go through it. In a narrow card (a phone, a menu)
 * the name takes its own line and the two columns stay side by side under it. */
export function LimitRow({ name, detail, accessory, children, ...data }: {
  name: React.ReactNode;
  detail?: React.ReactNode;
  /** After the name (an account's star). */
  accessory?: React.ReactNode;
  /** The grid's cells (LimitCell). */
  children?: React.ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  return (
    <div className="@container min-w-0">
      <div {...data} data-plan-line="" className="group/plan grid min-w-0 grid-cols-2 grid-rows-[auto_minmax(46px,auto)] items-center gap-x-6 gap-y-1.5 px-3.5 py-2 @[520px]:min-h-[62px] @[520px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)] @[520px]:grid-rows-1">
        <div className="col-span-2 flex min-w-0 flex-col @[520px]:col-span-1">
          <div className="flex min-h-5 min-w-0 items-center gap-1">
            <span className="truncate text-[13px] leading-[18px] text-ink" data-plan-name="">{name}</span>
            {accessory}
          </div>
          {detail && <div className="min-w-0 text-[12px] leading-4 text-ink-secondary" data-plan-detail="">{detail}</div>}
        </div>
        <div data-plan-meters="" className="contents">{children}</div>
      </div>
    </div>
  );
}

/** A cell of a LimitRow's grid: column 1 the short window, column 2 the
 * week (a missing short window leaves its cell empty, the week keeps its
 * column). */
export function LimitCell({ col, className, children }: { col: 1 | 2; className?: string; children: React.ReactNode }) {
  return <div data-plan-col={String(col)} className={cn("row-start-2 min-w-0 @[520px]:row-start-1", col === 2 ? "col-start-2 @[520px]:col-start-3" : "col-start-1 @[520px]:col-start-2", className)}>{children}</div>;
}

/** One limit as a slim meter (#4445; the reference's meter, its label and
 * percent on one line): the label at the left, "34% used" at the right, a
 * 4 px bar, then one short grey line (the renewal or the amount). */
export function LimitMeter({ label, percent, tone, ariaLabel, foot, footTitle, ...data }: {
  label?: React.ReactNode;
  percent: number;
  tone: string;
  ariaLabel: string;
  foot?: React.ReactNode;
  /** The whole foot on hover, when the line shows it short. */
  footTitle?: string;
} & { [key: `data-${string}`]: string | undefined }) {
  const shown = Math.round(Math.min(100, Math.max(0, percent)));
  return (
    <div {...data} data-limit-meter="" className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-baseline justify-between gap-2 text-[12px] leading-4" data-limit-figure="">
        <span className="min-w-0 truncate text-ink-secondary">{label}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">
          <span className="text-ink">{limitFigure(shown)}</span>{" "}<span className="text-ink-tertiary">{t("usage.limits.used")}</span>
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-inset" role="meter" aria-label={ariaLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}>
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${shown}%` }} />
      </div>
      {foot && <div className="min-w-0 truncate text-[12px] leading-4 tabular-nums text-ink-tertiary" title={footTitle} data-limit-footer="">{foot}</div>}
    </div>
  );
}

/** A renewal as a meter's foot: the date with a small renew mark, the
 * whole sentence ("Renews Wed, Oct 21, 7:59 PM") read aloud and on hover. */
export function RenewalFoot({ date }: { date: string }) {
  const sentence = t("usage.headline.renews", { date });
  return (
    <span data-plan-window="" title={sentence} className="inline-flex min-w-0 max-w-full items-center gap-1">
      <RotateCw size={10} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">{sentence}</span>
      <span aria-hidden="true" className="truncate">{date}</span>
    </span>
  );
}

/** One window of an account in the slim meter form, with its renewal. */
function Meter({ provider, meter }: { provider: PlanRow; meter: PlanMeter }) {
  const used = Math.round(Math.min(100, Math.max(0, meter.usedPercent)));
  const renews = renewalDate(meter.resetsAt);
  return (
    <LimitMeter
      data-plan-window-kind={meter.kind}
      label={meter.label}
      percent={used}
      tone={usageTone(used)}
      ariaLabel={`${accountRowName(provider)} · ${meter.label}`}
      foot={renews ? <RenewalFoot date={renews} /> : null}
    />
  );
}

/** The highest percent an account reports (null: none). */
function closestToLimit(provider: PlanRow): number | null {
  const meters = provider.state === "error" ? [] : planMeters(provider);
  return meters.length ? Math.max(...meters.map((meter) => meter.usedPercent)) : null;
}

/** The accounts' order (#4445): the favourite first, then the account
 * closest to a limit; an account with no figure (a failed read, no window)
 * after them, each group in the report's order. */
export function orderAccountRows(rows: PlanRow[], favoriteId: string | null = null): PlanRow[] {
  return rows
    .map((row, index) => ({ row, index, top: closestToLimit(row) }))
    .sort((a, b) => {
      const fa = a.row.id === favoriteId ? 1 : 0;
      const fb = b.row.id === favoriteId ? 1 : 0;
      if (fa !== fb) return fb - fa;
      if (a.top === null || b.top === null) return a.top === b.top ? a.index - b.index : a.top === null ? 1 : -1;
      return b.top - a.top || a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** "as of 3:42 PM": when the shown figures were read. */
function asOfText(asOf: string | null): string | null {
  if (!asOf) return null;
  const at = Date.parse(asOf);
  if (!Number.isFinite(at)) return null;
  try {
    return t("planUsage.asOf", { time: new Intl.DateTimeFormat(usageLocale(), { hour: "numeric", minute: "2-digit" }).format(at) });
  } catch {
    return null;
  }
}

/** Retry control next to a failed or stale read's reason (#6016). */
function PlanRetry({ loading, onRefresh }: { loading?: boolean; onRefresh?: () => void }) {
  if (!onRefresh) return null;
  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={loading}
      aria-label={t("planUsage.tryAgain")}
      title={t("planUsage.tryAgain")}
      data-plan-retry=""
      className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-50"
    >
      <RotateCw size={11} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
    </button>
  );
}

/** An account's row (#4418, #4445, #5987, #6016): its name and plan at the left,
 * then the short window and the week in the two columns every row shares. A
 * failed read with no meters puts its full reason in those empty columns, on
 * as many lines as it needs (readable without hover). When older figures are
 * kept, the reason stays under the name and "as of <time>" stays visible. The
 * account menu's Usage and the chat bar's usage detail draw the same row
 * (M-20261125-084): one row per account, never one per window. */
export function AccountLimits({ provider, name, favorite, loading, onRefresh }: {
  provider: PlanRow;
  /** The row's name where the provider is not said around it (the account
   * menu's Usage, the chat bar's usage detail: "Claude · ada@acme.example"). */
  name?: string;
} & Partial<Pick<PlanUsageViewProps, "favorite" | "loading" | "onRefresh">>) {
  const meters = provider.state === "error" ? [] : planMeters(provider);
  // The two fixed window columns stay fixed (#5987): the month (#9350) is not
  // a third column, it is said under the name, beside the plan.
  const cells = meters.filter((meter) => meter.kind !== "monthly");
  const monthly = meters.find((meter) => meter.kind === "monthly");
  const line = provider.state === "error" ? provider.message : provider.note;
  const asOf = asOfText(provider.asOf ?? null);
  const reasonInMeters = cells.length === 0 && !!line;
  const reasonText = line ? (
    <>
      <span className="break-words">{line}</span>
      {provider.reconnect && <PlanReconnect />}
      {asOf && <span className="whitespace-nowrap"> · {asOf}</span>}
    </>
  ) : null;
  const monthlyRenewal = monthly ? renewalDate(monthly.resetsAt) : null;
  const monthlyText = monthly && !reasonInMeters
    ? [monthly.label, `${limitFigure(monthly.usedPercent)} ${t("usage.limits.used")}`, monthlyRenewal].filter(Boolean).join(" · ")
    : null;
  // Plan alone, or plan + stale note under the name when meters stay.
  const detail = provider.plan || monthlyText || (line && !reasonInMeters) ? (
    <div className="flex min-w-0 items-start gap-1.5">
      {provider.plan && <span className={cn(line && !reasonInMeters ? "shrink-0" : "truncate")}>{provider.plan}</span>}
      {monthlyText && (provider.plan || (line && !reasonInMeters)) && <span aria-hidden="true" className="shrink-0 text-ink-tertiary">·</span>}
      {monthlyText && <span data-plan-monthly="" className="min-w-0 truncate">{monthlyText}</span>}
      {line && !reasonInMeters && (
        <span data-plan-state="stale" className="flex min-w-0 flex-1 items-start gap-1.5">
          {provider.plan && <span aria-hidden="true" className="shrink-0 text-ink-tertiary">·</span>}
          <span data-plan-reason="" className="min-w-0 flex-1 text-ink-tertiary">{reasonText}</span>
          <PlanRetry loading={loading} onRefresh={onRefresh} />
        </span>
      )}
    </div>
  ) : null;
  return (
    <LimitRow
      data-plan-row={provider.id}
      name={name ?? accountRowName(provider)}
      detail={detail}
      accessory={favorite ? <FavoriteStar provider={provider} favorite={favorite} /> : null}
    >
      {reasonInMeters ? (
        <div
          data-plan-col="reason"
          data-plan-state="error"
          className="col-span-2 row-start-2 flex min-w-0 items-start gap-1.5 self-center @[520px]:col-span-2 @[520px]:col-start-2 @[520px]:row-start-1"
        >
          <span data-plan-reason="" className="min-w-0 flex-1 text-[12px] leading-4 text-ink-tertiary">{reasonText}</span>
          <PlanRetry loading={loading} onRefresh={onRefresh} />
        </div>
      ) : (
        cells.map((meter) => (
          <LimitCell key={meter.kind} col={meter.kind === "weekly" ? 2 : 1}>
            <Meter provider={provider} meter={meter} />
          </LimitCell>
        ))
      )}
    </LimitRow>
  );
}

/** « Resets in 3 days », « Resets in 5 hours »: how far the renewal is, as the reference says it. */
function resetsIn(resetsAt: string | number | null, now = Date.now()): string | null {
  if (resetsAt === null) return null;
  const at = typeof resetsAt === "number" ? resetsAt : Date.parse(resetsAt);
  if (!Number.isFinite(at) || at <= now) return null;
  const hours = (at - now) / 3_600_000;
  if (hours >= 36) {
    const days = Math.round(hours / 24);
    return t(days === 1 ? "usage.limits.resetsInDaysOne" : "usage.limits.resetsInDays", { count: days });
  }
  if (hours >= 1.5) return t("usage.limits.resetsInHours", { count: Math.round(hours) });
  return t("usage.limits.resetsInMinutes", { count: Math.max(1, Math.round(hours * 60)) });
}

/** An account's windows side by side (M-20261208-088): the week always in the first column, the short window
 * in the second when the account has one, the month (#9350) on its own line below them when the account
 * reports one. Each window has its own figure and its own bar, in the colour of its
 * level (calm, near the limit, at the limit), so a figure and its bar never disagree and nothing has to be
 * read as two shares of one bar. A window at its limit says so on its own foot line. */
function CombinedMeter({ provider, meters, now }: { provider: PlanRow; meters: PlanMeter[]; now: number }) {
  const shown = meters.map((meter) => ({ meter, used: Math.round(Math.min(100, Math.max(0, meter.usedPercent))), week: meter.kind === "weekly" }))
    .sort((a, b) => Number(b.week) - Number(a.week));
  return (
    <div className="mt-3 grid min-w-0 grid-cols-2 gap-x-8 gap-y-3" data-plan-meters="">
      {shown.map(({ meter, used }) => {
        const renewal = renewalDate(meter.resetsAt);
        const soon = resetsIn(meter.resetsAt, now) ?? (renewal ? t("usage.headline.renews", { date: renewal }) : null);
        return (
          <div key={meter.kind} data-limit-meter="" data-plan-window-kind={meter.kind} data-plan-col={meter.kind === "weekly" ? 1 : meter.kind === "fiveHour" ? 2 : 3} className={cn("flex min-w-0 flex-col", meter.kind === "fiveHour" && "col-start-2")}>
            <div className="truncate text-[13px] leading-[18px] text-ink-secondary">{meter.label}</div>
            <div className="mt-1 flex items-baseline gap-1.5" data-limit-figure="">
              <span className="text-[22px] font-medium leading-7 tabular-nums tracking-[-0.01em] text-ink">{limitFigure(used)}</span>{" "}
              <span className="text-[12px] leading-4 text-ink-secondary">{t("usage.limits.used")}</span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-inset" role="meter" aria-label={`${accountRowName(provider)} · ${meter.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={used}>
              <div className={cn("h-full rounded-full", usageTone(used))} style={{ width: `${used}%` }} />
            </div>
            <div className="mt-1.5 truncate text-[12px] leading-4 tabular-nums text-ink-secondary" data-limit-footer="">
              {used >= 100 ? [t("usage.limits.reachedShort"), soon].filter(Boolean).join(" · ") : soon}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** An account on the Settings page: its name and plan, then its limits side by side in the reference's form.
 * An account with no figure to draw keeps the slim row, which says why. */
function PlanReconnect() {
  const dispatch = useStoreDispatch();
  return <button type="button" className="ml-1 text-accent underline" onClick={() => openModelKeysSettings(dispatch)}>{t("providers.do.signInAgain")}</button>;
}

function AccountLimitsBlock({ provider, favorite, now }: { provider: PlanRow; now: number } & Partial<Pick<PlanUsageViewProps, "favorite">>) {
  const meters = provider.state === "error" ? [] : planMeters(provider);
  const credits = provider.creditBalance == null ? null : (
    <p data-plan-credits="" className="mt-2 break-words text-[12px] tabular-nums text-ink-secondary">
      {t("usage.limits.creditsLine", { amount: provider.creditBalance.toLocaleString(usageLocale(), { maximumSignificantDigits: 21 }) })}
    </p>
  );
  if (meters.length === 0 && !credits) return <AccountLimits provider={provider} favorite={favorite} />;
  const asOf = asOfText(provider.asOf ?? null);
  return (
    <div data-plan-row={provider.id} data-plan-line="" className="px-3.5 py-3.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-[13px] font-medium leading-[18px] text-ink" data-plan-name="">{accountRowName(provider)}</span>
        {provider.plan && <span className="shrink-0 rounded-md bg-ink/[0.07] px-1.5 text-[11px] leading-[18px] text-ink-secondary" data-plan-detail="">{provider.plan}</span>}
        {favorite ? <FavoriteStar provider={provider} favorite={favorite} /> : null}
      </div>
      {provider.note && (
        <p data-plan-state="stale" data-plan-reason="" className="mt-1 break-words text-[12px] leading-4 text-ink-tertiary">
          {provider.note}
          {provider.reconnect && <PlanReconnect />}
          {asOf && <span className="whitespace-nowrap"> · {asOf}</span>}
        </p>
      )}
      {/* M-20261208-072: one form for every account, the week always in the first column, so an account with
          the week alone and one with both windows line up */}
      <SettingsChoiceBlocks zoneId="planFigures" items={{
        windows: meters.length ? <CombinedMeter provider={provider} meters={meters} now={now} /> : null,
        credits,
      }} />
    </div>
  );
}

/** What the card says when it has no account to draw. */
function planStatus({ report, loading, failed, unavailable }: Pick<PlanUsageViewProps, "report" | "loading" | "failed" | "unavailable">): { kind: string; text: string } {
  if (unavailable) return { kind: "unavailable", text: t("usage.plan.unavailable") };
  if (!report) {
    if (failed && !loading) return { kind: "unavailable", text: t("usage.plan.unavailable") };
    return { kind: "loading", text: t("planUsage.loading") };
  }
  return { kind: "none", text: t("usage.plan.none") };
}

/** My plans: the favorite or nearest-to-limit account, with the full list
 * available beneath it. When no account can be shown, the card says why. */
export function PlanUsageView({ report, loading, now, failed = false, unavailable = false, favorite, leading }: PlanUsageViewProps) {
  const identity = useAccountIdentity();
  const rows = unavailable ? [] : orderAccountRows(accountLimitRows(report, identity), favorite?.id ?? null);
  const status = rows.length === 0 ? planStatus({ report, loading, failed, unavailable }) : null;
  const [showAll, setShowAll] = useState(false);
  // M-20261208-090: My plans uses the shared settings heading.
  // M-20261208-091: no refresh button; the figures refresh by themselves (usePlanUsage).
  return (
    <div data-settings-card="usage.plan" className="contents">
      <SettingsGroup title={t("usage.limits.title")} groupId="usage-limits">
        {leading}
        {status && (
          <div className="px-3.5 py-2.5" data-plan-status={status.kind} role="status">
            <p className="text-[13px] text-ink-secondary">{status.text}</p>
          </div>
        )}
        {/* M-20261208-063: the first account (the starred one, else the closest to a limit) alone;
            the others unfold under one line. */}
        {rows.slice(0, 1).map((provider) => <AccountLimitsBlock key={provider.id} provider={provider} favorite={favorite} now={now} />)}
        {rows.length > 1 && (
          <div data-plan-more={showAll ? "open" : "closed"}>
            <button type="button" aria-expanded={showAll} onClick={() => setShowAll((open) => !open)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[13px] leading-[18px] text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70 motion-reduce:transition-none">
              <span>{t(showAll ? "usage.limits.showFirst" : "usage.limits.showAll", { count: rows.length })}</span>
              <ChevronDown size={14} aria-hidden="true" className={cn("shrink-0 transition-transform motion-reduce:transition-none", showAll && "rotate-180")} />
            </button>
            {showAll && rows.slice(1).map((provider) => <AccountLimitsBlock key={provider.id} provider={provider} favorite={favorite} now={now} />)}
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}

/** The plan windows' state and loader of Settings > Usage. */
export function usePlanUsage(enabled = true): PlanUsageViewProps {
  const readPlans = usePlanUsageReader();
  const [report, setReport] = useState<PlanUsageReport | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const refreshedDeadlines = useRef(new Set<string>());
  const reading = useRef(false);
  const retryAt = useRef(0);
  const lastGood = useRef(new Map<string, KnownRow>());
  const favorite = useUsageFavorite();

  const load = useCallback(async (refresh = false) => {
    if (reading.current || Date.now() < retryAt.current) return;
    reading.current = true;
    setLoading(true);
    try {
      const data = await readPlans(refresh);
      const next = keepLastFigures(data, lastGood.current);
      retryAt.current = Date.now() + (rateLimitDelay(next) ?? 0);
      setReport(next);
      setFailed(false);
      setNow(Date.now());
    } catch {
      // The card keeps the last rows it had; with none it says the plan is
      // unavailable for this account (2026-10-16: it used to vanish).
      setReport(previous => previous && ({
        ...previous, providers: previous.providers.map(provider => ({ ...provider, creditBalance: null })),
      }));
      setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, [readPlans]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    // M-20261208-091: open with fresh data, then poll in the visible page.
    void load(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void load(true);
    }, 120_000);
    // #9735: coming back to the page reads at once, one read, and never waits
    // for the next cycle of the timer above.
    const shown = () => {
      if (document.visibilityState !== "hidden") void load(true);
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState !== "hidden") setNow(Date.now());
    };
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled]);

  // A rate limit retries by itself: after the delay the provider gives, never
  // sooner than a minute.
  const waitMs = report ? rateLimitDelay(report) : null;
  useEffect(() => {
    if (!enabled || waitMs === null) return;
    const timer = window.setTimeout(() => void load(true), waitMs);
    return () => window.clearTimeout(timer);
  }, [enabled, report, waitMs, load]);

  useEffect(() => {
    if (!enabled || !report || reading.current || now < retryAt.current) return;
    const due = dueResetDeadlines(report, now, refreshedDeadlines.current);
    if (due.length === 0) return;
    for (const deadline of due) refreshedDeadlines.current.add(deadline);
    void load(true);
  }, [enabled, report, now, load]);

  return {
    report,
    loading,
    now,
    onRefresh: () => { if (enabled) void load(true); },
    failed,
    unavailable: !enabled,
    favorite: { id: favorite, onToggle: toggleUsageFavorite },
  };
}

/** `enabled` false: this account cannot read plan windows here, so the card
 * says so without asking the server. */
export function PlanUsage({ enabled = true }: { enabled?: boolean }) {
  return <PlanUsageView {...usePlanUsage(enabled)} />;
}
