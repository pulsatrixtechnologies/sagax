// The usage detail (owner 2026-11-26, M-20261126-095, M-20261126-096, #5406;
// regrouped 2026-12-04, M-20261204-029, M-20261204-030, #6320): what a click on
// the usage pill opens, and what the account menu's Usage draws. One group per
// provider: its name once as the heading, then every account of that provider
// as a row (the account only, no provider prefix): the short session and the
// week as columns (a slim meter and its figure), the return time once, only
// for a limit that is hit. The serving account is marked; inside a group the
// free accounts come first, the accounts at their limit below. Nothing folds:
// the panel scrolls inside when the rows pass its height. No sentence repeats
// what the bars say. An account is at its limit only when the server's limit
// report says so (#5421): a week at 100% that Extra Usage still serves stays
// among the free ones, in warning. The groups' order is `usageDetailLayout`
// (src/lib/usage-pill.ts); this component holds no store and no fetch.
import { useEffect, useId, useRef, useState } from "react";
import { Play } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { backText, measureTone, usageDetailLayout, type MeasureTone, type UsageAccount } from "@/lib/usage-pill";
import { FavoriteStar, limitFigure, renewalDate, type PlanUsageViewProps } from "./PlanUsage";
import { TipBubble, TipHost } from "./TipBubble";

const FILL: Record<MeasureTone, string> = { quiet: "bg-ink-secondary", warning: "bg-warning", danger: "bg-danger" };
const CELL = "h-8 whitespace-nowrap px-1.5 py-0 align-middle";
const MUTED = "text-[12px] leading-4 text-ink-tertiary";

function Meter({ percent, label, blocked, resetsAt }: { percent: number; label: string; blocked: boolean; resetsAt?: number }) {
  const tipId = useId();
  const date = renewalDate(resetsAt ?? null);
  const shown = Math.round(Math.min(100, Math.max(0, percent)));
  return (
    <TipHost>
      <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}
        aria-describedby={date ? tipId : undefined} tabIndex={date ? 0 : undefined}
        className="inline-flex items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-accent">
        <span className="relative inline-block h-[5px] w-10 overflow-hidden rounded-full bg-ink-secondary/25">
          <span className={cn("absolute inset-y-0 left-0 rounded-full", FILL[measureTone(shown, blocked)])} style={{ width: `${shown}%` }} />
        </span>
        <span className="min-w-[4ch] text-ink">{limitFigure(shown)}</span>
      </span>
      {date && <TipBubble id={tipId}>{t("usage.headline.renews", { date })}</TipBubble>}
    </TipHost>
  );
}

function AccountRow({ account, favorite }: { account: UsageAccount; favorite?: PlanUsageViewProps["favorite"] }) {
  const session = t("usageDetail.session", { hours: account.hours });
  const week = t("usageDetail.week");
  const label = account.account || t("usageDetail.sole");
  const name = account.plan ? `${label} · ${account.plan}` : label;
  const note = account.row?.note ?? null;
  const unmetered = account.fiveHour === null && account.weekly === null;
  // an engine with no window: a key has no limit; one the plan report does
  // not know (a local model, a plan that could not be read) has no figure
  const none = account.unlimited ? t("usageDetail.noLimit") : t("usageDetail.noFigure");
  return (
    <tr data-usage-account={account.id} data-serving={account.serving ? "" : undefined} data-blocked={account.blocked ? "" : undefined} className="group/plan">
      <th scope="row" className={cn(CELL, "w-full max-w-0 text-left font-normal")}>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="flex w-2.5 shrink-0 justify-center text-accent">
            {account.serving && <Play size={8} fill="currentColor" aria-label={t("usageDetail.serving")} role="img" />}
          </span>
          <span data-usage-account-name="" title={note ? `${name} · ${note}` : name} className="min-w-0 truncate text-ink">{name}</span>
          {favorite && account.row && <FavoriteStar provider={account.row} favorite={favorite} />}
        </span>
      </th>
      <td data-usage-col="session" className={CELL}>
        {account.fiveHour !== null
          ? <Meter resetsAt={account.fiveHourResetsAt} percent={account.fiveHour} label={`${account.name} · ${session}`} blocked={account.blocked} />
          : <span className={MUTED}>{unmetered ? none : t("usageDetail.noSession", { hours: account.hours })}</span>}
      </td>
      <td data-usage-col="week" className={CELL}>
        {account.weekly !== null && <Meter resetsAt={account.weeklyResetsAt} percent={account.weekly} label={`${account.name} · ${week}`} blocked={account.blocked} />}
      </td>
      <td data-usage-col="back" className={cn(CELL, "text-danger")}>
        {account.blocked && account.backAt !== null ? backText(account.backAt) : null}
      </td>
    </tr>
  );
}

export interface UsageAccountsDetailProps {
  accounts: readonly UsageAccount[];
  /** The accounts' star (the plan the account menu's Usage row shows). */
  favorite?: PlanUsageViewProps["favorite"];
  className?: string;
}

/** The accounts' table, grouped by provider. Nothing with no account. */
export function UsageAccountsDetail({ accounts, favorite, className }: UsageAccountsDetailProps) {
  const scroller = useRef<HTMLDivElement>(null);
  // the scrollbar is invisible at rest: the fold cuts through a row and that
  // part fades while more rows wait below (the same rule as Usage ›, #4157)
  const [more, setMore] = useState(false);
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const read = () => setMore(node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    read();
    node.addEventListener("scroll", read, { passive: true });
    return () => node.removeEventListener("scroll", read);
  }, [accounts]);
  if (!accounts.length) return null;
  const layout = usageDetailLayout(accounts);
  const hours = accounts.find((account) => account.fiveHour !== null)?.hours ?? 5;
  const showBack = accounts.some((account) => account.blocked);
  return (
    <div ref={scroller} data-usage-detail="" data-more={more ? "below" : undefined} className={cn("menu-scroll max-h-[204px] min-w-0 overflow-y-auto overscroll-contain text-[13px] leading-[18px] tabular-nums", className)}>
      <table aria-label={t("usageDetail.aria")} className="w-full border-collapse">
        {/* the header stays in sight while the rows scroll */}
        <thead className="sticky top-0 z-[1] bg-[var(--menu-fill)]">
          <tr className="text-[12px] leading-4 text-ink-secondary">
            {/* the count says who can still serve, never a plan (#5433): the
                title says what "available" means */}
            <th scope="col" data-usage-free="" title={t("usageDetail.freeTip")} className="h-7 whitespace-nowrap px-1.5 text-left font-normal">{t("usageDetail.free", { free: layout.free, total: accounts.length })}</th>
            <th scope="col" className="h-7 whitespace-nowrap px-1.5 text-left font-normal">{t("usageDetail.session", { hours })}</th>
            <th scope="col" className="h-7 whitespace-nowrap px-1.5 text-left font-normal">{t("usageDetail.week")}</th>
            <th scope="col" className="h-7 whitespace-nowrap px-1.5 text-left font-normal">{showBack ? t("usageDetail.back") : null}</th>
          </tr>
        </thead>
        {layout.groups.map((group) => (
          <tbody key={group.provider} data-usage-provider={group.provider}>
            <tr>
              <th scope="rowgroup" colSpan={4} className="h-6 px-1.5 pt-1 text-left text-[12px] font-medium leading-4 text-ink-secondary">{group.provider}</th>
            </tr>
            {group.accounts.map((account) => <AccountRow key={account.id} account={account} favorite={favorite} />)}
          </tbody>
        ))}
      </table>
    </div>
  );
}
