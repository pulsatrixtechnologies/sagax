// Shared by the account menu, composer and tray (D-20261208-033).
import { useEffect, useId, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { accountWords, backText, measureTone, resetClock, usageDetailLayout, type MeasureTone, type UsageAccount } from "@/lib/usage-pill";
import { FavoriteStar, limitFigure, renewalDate, type PlanUsageViewProps } from "./PlanUsage";
import { TipBubble, TipHost } from "./TipBubble";

const FILL: Record<MeasureTone, string> = { quiet: "bg-ink-secondary", warning: "bg-warning", danger: "bg-danger" };
const CELL = "px-1 py-1.5 text-right align-middle";

interface UsageColumn {
  id: string;
  label: string;
  /** The session's length, for a session column. */
  hours?: number;
  measure: (account: UsageAccount) => { percent: number | null; resetsAt?: number };
}

function usageColumns(accounts: readonly UsageAccount[]): UsageColumn[] {
  const hours = [...new Set(accounts.filter((account) => account.fiveHour !== null).map((account) => account.hours))].sort((a, b) => a - b);
  const columns = hours.map((length): UsageColumn => ({
    id: "session-" + length,
    hours: length,
    label: t("usageDetail.session", { hours: length }),
    measure: (account) => ({ percent: account.hours === length ? account.fiveHour : null, resetsAt: account.fiveHourResetsAt }),
  }));
  const hasOther = accounts.some((account) => account.otherWindow);
  // Keep the common columns visible when figures have not loaded for any account.
  if (!columns.length) columns.push({ id: "session-5", hours: 5, label: t("usageDetail.session", { hours: 5 }), measure: () => ({ percent: null }) });
  columns.push({
    id: "week",
    label: t("usageDetail.week"),
    measure: (account) => ({ percent: account.otherWindow ? null : account.weekly, resetsAt: account.weeklyResetsAt }),
  });
  if (hasOther) columns.push({
    id: "other",
    label: t("usageDetail.other"),
    measure: (account) => ({ percent: account.otherWindow ? account.weekly : null, resetsAt: account.weeklyResetsAt }),
  });
  return columns;
}

function Meter({ label, percent, blocked, resetsAt }: { label: string; percent: number; blocked: boolean; resetsAt?: number }) {
  const tipId = useId();
  const date = renewalDate(resetsAt ?? null);
  const shown = Math.round(Math.min(100, Math.max(0, percent)));
  return (
    <TipHost className="block">
      <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}
        aria-describedby={date ? tipId : undefined} tabIndex={date ? 0 : undefined}
        className="flex flex-col gap-0.5 rounded-sm font-semibold focus-visible:outline-2 focus-visible:outline-accent">
        <span data-usage-percent="" className="whitespace-nowrap text-ink">{limitFigure(shown)}</span>
        <span aria-hidden="true" className="block h-0.5 w-full overflow-hidden rounded-full bg-ink-secondary/25">
          <span className={cn("block h-full rounded-full", FILL[measureTone(shown, blocked)])} style={{ width: `${shown}%` }} />
        </span>
      </span>
      {date && <TipBubble id={tipId}>{t("usage.headline.renews", { date })}</TipBubble>}
    </TipHost>
  );
}

/** An empty cell is a dash for the eye; the sentence it stands for ("no 5h
 * limit") is its accessible text and its hover. Said only where the account
 * has a figure elsewhere: with none, the line under its name says so once. */
function NoFigure({ label }: { label: string | null }) {
  return label
    ? <span role="img" aria-label={label} title={label} className="text-ink-tertiary">-</span>
    : <span aria-hidden="true" className="text-ink-tertiary">-</span>;
}

/** What is wrong with an account is a small mark beside its name; the sentence
 * is the mark's accessible text and its tooltip, never a red paragraph in the
 * row (owner's rule, 2027-01-02). */
function AlertMark({ text }: { text: string }) {
  const tipId = useId();
  return (
    <TipHost className="inline-flex shrink-0">
      <span data-usage-col="back" role="img" aria-label={text} aria-describedby={tipId} tabIndex={0}
        className="inline-flex size-4 items-center justify-center rounded-sm text-danger focus-visible:outline-2 focus-visible:outline-accent">
        <TriangleAlert size={13} aria-hidden="true" />
        <TipBubble id={tipId} wide className="right-auto left-0 font-normal">{text}</TipBubble>
      </span>
    </TipHost>
  );
}

function AccountRow({ account, columns, favorite }: { account: UsageAccount; columns: UsageColumn[]; favorite?: PlanUsageViewProps["favorite"] }) {
  const measures = columns.map((column) => column.measure(account));
  const fullest = measures.reduce<(typeof measures)[number] | null>((best, measure) =>
    measure.percent !== null && (best?.percent == null || measure.percent >= best.percent) ? measure : best, null);
  const reset = fullest?.resetsAt != null ? t("usageDetail.resets", { time: resetClock(fullest.resetsAt).replace(/\s/g, "\u00a0") }) : null;
  const { alert: status, none } = accountWords(account);
  const alert = status !== null || account.row?.state === "error";
  const back = account.backAt === null ? null : t("usagePill.back", { time: backText(account.backAt) });
  return (
    <tr data-usage-account={account.id} data-usage-provider={account.provider || undefined} data-serving={account.serving ? "" : undefined}
      data-blocked={account.blocked ? "" : undefined} className={cn("group/plan [&>*]:border-t [&>*]:border-[var(--menu-hairline)]", account.serving && "bg-menu-active")}>
      <th scope="row" className="px-2 py-1.5 text-left align-middle font-normal">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <span role={account.serving ? "img" : undefined} aria-label={account.serving ? t("usageDetail.serving") : undefined}
            aria-hidden={account.serving ? undefined : true} className={cn("size-1.5 shrink-0 rounded-full", account.serving ? "bg-accent" : "bg-ink-tertiary")} />
          <span data-usage-account-name="" className="min-w-0 wrap-anywhere font-semibold text-ink">{account.provider || account.name}</span>
          {account.plan && <span className="min-w-0 rounded-sm bg-menu-hover px-1 wrap-anywhere text-xs text-ink-secondary">{account.plan}</span>}
          {favorite && account.row && <FavoriteStar provider={account.row} favorite={favorite} />}
          {alert && <AlertMark text={[status, back, none].filter(Boolean).join(" · ")} />}
        </div>
        <div className="wrap-anywhere text-xs leading-relaxed text-ink-secondary">
          {account.account || t("usageDetail.sole")}
          {!alert && none && <span data-usage-state="none"> · {none}</span>}
          {!alert && reset && <span data-usage-reset=""> · {reset}</span>}
        </div>
      </th>
      {columns.map((column, index) => {
        const { percent, resetsAt } = measures[index]!;
        return <td key={column.id} data-usage-col={column.id} className={CELL}>
          {percent === null
            ? <NoFigure label={column.hours !== undefined && fullest !== null ? t("usageDetail.noSession", { hours: column.hours }) : null} />
            : <Meter label={`${account.name} · ${column.label}`} percent={percent} blocked={account.blocked} resetsAt={resetsAt} />}
        </td>;
      })}
    </tr>
  );
}

export interface UsageAccountsDetailProps {
  accounts: readonly UsageAccount[];
  /** The accounts' star (the plan the account menu's Usage row shows). */
  favorite?: PlanUsageViewProps["favorite"];
  className?: string;
}

export function UsageAccountsDetail({ accounts, favorite, className }: UsageAccountsDetailProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const read = () => setMore(node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    read();
    node.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    return () => {
      node.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, [accounts]);
  if (!accounts.length) return null;
  const { groups, free } = usageDetailLayout(accounts);
  const columns = usageColumns(accounts);
  const figures = { free, total: accounts.length };
  return (
    <div data-usage-detail="" className={cn("flex max-h-[min(28rem,calc(100dvh-6rem))] min-h-0 min-w-0 flex-col text-sm tabular-nums", className)}>
      <div data-usage-free="" role="group" title={t("usageDetail.freeTip")} aria-label={t("usageDetail.free", figures)} className="flex shrink-0 items-baseline justify-between gap-2 px-2 py-1 font-semibold text-ink">
        <span>{t("usageDetail.freeLabel")}</span>
        <span className="shrink-0 font-normal text-ink-secondary">{t("usageDetail.freeCount", figures)}</span>
      </div>
      <div ref={scroller} data-usage-scroll="" data-more={more ? "below" : undefined} className="menu-scroll min-h-0 overflow-y-auto overscroll-contain">
        <table aria-label={t("usageDetail.aria")} className="w-full table-fixed border-separate border-spacing-0" style={columns.length > 4 ? { minWidth: `${8 + 3 * columns.length}rem` } : undefined}>
          <colgroup>
            <col />
            {columns.map((column) => <col key={column.id} className={columns.length > 3 ? "w-12" : "w-14"} />)}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-[var(--menu-fill)] text-xs text-ink-secondary">
            <tr>
              <td />
              {columns.map((column) => <th key={column.id} scope="col" className={cn(CELL, "wrap-anywhere font-normal")}>{column.label}</th>)}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.provider}>
              {group.accounts.map((account) => <AccountRow key={account.id} account={account} columns={columns} favorite={favorite} />)}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
