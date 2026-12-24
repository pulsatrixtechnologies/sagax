// Settings > Usage, every signed-in person: their OWN per-job usage traces
// (the `load` prop is fetchMyTraces -> GET /api/me/usage/traces, which keeps
// the caller's own turns only). Each job is one thread under one trigger (a
// routine run, a person's conversation, a bot-to-bot exchange); the row shows
// where it spent its time and its money, and expands to the per-turn trace.
// The whole-ledger variant (fetchTraces) is for an admin console, not here.
//
// Port of upstream rebuilt on OUR ledger: no Cloud, no credit, no
// team plumbing. Human labels throughout; the bot and thread ids ride a Copy
// button only, never shown as a UUID. Privacy: counters, time and
// cost only, never a prompt, a message or a secret.
import { useContext, useEffect, useState } from "react";
import { ChevronRight, Copy } from "lucide-react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { personalUsagePeriods, formatCost } from "@/lib/usage-personal";
import { formatTokens } from "@/lib/usage";
import {
  fetchTraces,
  formatDuration,
  isDefaultTraceSort,
  nextTraceSort,
  orderTraceJobs,
  TRACE_DEFAULT_PAGE_SIZE,
  type TracePaging,
  freshInput,
  triggerLabelOf,
  type UsageJobTrace,
  type UsageTraceList,
  type UsageTraceSort,
  type UsageTraceSortKey,
} from "@/lib/usage-trace";
import type { StepNameOf } from "@/lib/step-label";
import { useStoreOptional, type AppState } from "@/state/store";
import { useSourceSelector } from "@/state/store-selector";
import { StoreSourceContext, type StoreSource } from "@/state/store-source";
import { botNames } from "../ToolActivity";
import { SettingsGroup } from "../SettingsPrimitives";
import { SettingsPager } from "../SettingsPager";

function CopyId({ botId, threadId }: Pick<UsageJobTrace, "botId" | "threadId">) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="shrink-0 rounded-md p-1 text-ink-secondary hover:text-ink"
      title={`bot ${botId} · thread ${threadId}`}
      aria-label={t("usage.trace.copyId")}
      onClick={(event) => {
        event.stopPropagation();
        void copyText(`bot ${botId}\nthread ${threadId}`).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      <Copy className="size-3.5" aria-hidden />
      <span className="sr-only">{done ? t("usage.trace.copied") : t("usage.trace.copyId")}</span>
    </button>
  );
}

function CostLabel({ job }: { job: UsageJobTrace }) {
  if (job.costUsd === null) return <span className="text-ink-secondary">{t("usage.trace.unpriced", { count: String(job.unpriced) })}</span>;
  const estimated = job.estimatedUsd !== null && job.estimatedUsd > 0;
  return (
    <span className="tabular-nums" title={estimated ? t("usage.trace.estimated") : undefined}>
      {formatCost(job.costUsd)}
      {estimated ? ` ${t("usage.trace.estimatedMark")}` : ""}
    </span>
  );
}

const selectBots = (state: AppState) => state.bots;

/** The person's bots, read through the store's published source, so the
 * screen re-renders only when the bots change, never on every dispatch of
 * the store. Outside every store (the gallery page, a static render) there
 * are none, and each row keeps the name it was booked under. */
function useBotsIfAny(): AppState["bots"] | undefined {
  const source = useContext(StoreSourceContext);
  // A tree has a store or it does not for the life of the component, so the
  // hooks called below stay the same from one render to the next.
  if (source) return useSourceSelector(source as StoreSource<AppState, unknown>, selectBots);
  return useStoreOptional()?.state.bots;
}

/** Usage rows keep the name a bot had when they were booked; a bot that is
 * still the person's shows under its current name (the id-to-name reader of
 * the step labels, read once above and handed down). */
function JobRow({ job, nameOf }: { job: UsageJobTrace; nameOf?: StepNameOf }) {
  const [open, setOpen] = useState(false);
  const fresh = freshInput(job);
  return (
    <div className="flex flex-col border-b-[0.5px] border-border last:border-0">
      <div className="flex min-w-0 items-center gap-2 px-3 py-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight className={cn("size-3.5 shrink-0 text-ink-secondary transition-transform", open && "rotate-90")} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-ink">{nameOf?.(job.botId) ?? job.botName}</span>
            <span className="block truncate text-[11px] text-ink-secondary">
              {t(job.turns === 1 ? "usage.trace.turnsOne" : "usage.trace.turns", { count: String(job.turns) })}
            </span>
          </span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-ink-secondary">{triggerLabelOf(job)}</span>
        </button>
        <span className="w-20 shrink-0 text-right text-[12px] text-ink-secondary tabular-nums" title={t("usage.trace.time")}>
          {job.timedTurns > 0 ? formatDuration(job.durationMs) : "—"}
        </span>
        <span className="w-20 shrink-0 text-right text-[12px] text-ink">
          <CostLabel job={job} />
        </span>
        <CopyId botId={job.botId} threadId={job.threadId} />
      </div>
      {open && (
        <div className="flex flex-col gap-1 bg-inset px-3 py-2 text-[11px] text-ink-secondary">
          <div className="flex justify-between tabular-nums">
            <span>{t("usage.colNewTokens")}</span>
            <span>{formatTokens(fresh)} · {formatTokens(job.output)} {t("usage.trace.out")}</span>
          </div>
          {job.steps.map((step, index) => (
            <div key={`${step.at}-${index}`} className="flex items-center justify-between gap-2 tabular-nums">
              <span className="min-w-0 flex-1 truncate">
                {t("usage.trace.turn", { n: String(index + 1) })} · {step.model}
              </span>
              <span className="shrink-0">{step.durationMs !== null ? formatDuration(step.durationMs) : "—"}</span>
              <span className="w-16 shrink-0 text-right">
                {step.costUsd !== null ? formatCost(step.costUsd) : t("usage.trace.na")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PeriodTotal({ total }: { total: UsageTraceList["total"] }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2 text-[12px] text-ink-secondary" data-testid="usage-trace-total">
      <span>{t("usage.trace.periodTotal")}</span>
      <span title={t("usage.trace.time")}>
        <span className="tabular-nums text-ink">{total.turns > 0 && total.durationMs > 0 ? formatDuration(total.durationMs) : "—"}</span>
      </span>
      <span>
        {total.costUsd === null ? (
          <span>{t("usage.trace.unpriced", { count: String(total.unpriced) })}</span>
        ) : (
          <span className="tabular-nums text-ink">{formatCost(total.costUsd)}</span>
        )}
      </span>
      <span className="tabular-nums">{t("usage.trace.jobs", { count: String(total.jobs) })}</span>
    </div>
  );
}

function columnLabel(column: Exclude<UsageTraceSortKey, "recent">): string {
  switch (column) {
    case "bot": return t("usage.colBot");
    case "source": return t("usage.trace.colSource");
    case "duration": return t("usage.trace.time");
    case "cost": return t("usage.colCost");
  }
}

function ColumnHeader({ column, sort, onSort, className }: {
  column: Exclude<UsageTraceSortKey, "recent">;
  sort: UsageTraceSort;
  onSort: (column: Exclude<UsageTraceSortKey, "recent">) => void;
  className: string;
}) {
  const label = columnLabel(column);
  const active = sort.key === column;
  return (
    <button
      type="button"
      role="columnheader"
      className={cn("text-[11px] font-medium hover:text-ink", active ? "text-ink" : "text-ink-secondary", className)}
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      aria-label={t("table.sort", { column: label })}
      onClick={() => onSort(column)}
    >
      {label}
    </button>
  );
}

/** The per-job usage traces for the current month, ten jobs a page (10, 25
 * or 50), newest first until a column header is clicked. The server sorts
 * the capped period before it pages, so the costliest job is not hidden on
 * a later page. Changing the sort returns to the first page; changing the
 * page keeps the sort. In Settings > Usage the caller passes fetchMyTraces,
 * so a person sees their own jobs only. */
export function UsageTraces({ load = fetchTraces }: { load?: (range: { from: string; to: string }, paging?: TracePaging) => Promise<UsageTraceList> }) {
  const [list, setList] = useState<UsageTraceList | null>(null);
  const [failed, setFailed] = useState(false);
  const [pageSize, setPageSize] = useState<number>(TRACE_DEFAULT_PAGE_SIZE);
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<UsageTraceSort>({ key: "recent", dir: "desc" });
  // The person's bots, read once through a narrow selector (useBotsIfAny): a
  // row shows its bot under the bot's current name.
  const nameOf = botNames(useBotsIfAny());
  useEffect(() => { setOffset(0); }, [load, pageSize]);
  useEffect(() => {
    let alive = true;
    const range = personalUsagePeriods().month;
    const paging: TracePaging = { limit: pageSize, offset };
    if (!isDefaultTraceSort(sort)) {
      paging.sort = sort.key;
      paging.dir = sort.dir;
    }
    load(range, paging).then(
      (next) => { if (alive) { setList(next); setFailed(false); } },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [load, pageSize, offset, sort]);

  const chooseSort = (column: Exclude<UsageTraceSortKey, "recent">) => {
    setSort((current) => nextTraceSort(current, column));
    setOffset(0);
  };

  const all = Array.isArray(list?.jobs) ? list.jobs : [];
  // An older server answers everything at once: sort the full list, then
  // slice the page. A paging server already sorted the period and sent this page.
  const serverPaged = list?.page !== undefined;
  const ordered = orderTraceJobs(all, sort, serverPaged);
  const jobs = serverPaged ? ordered : ordered.slice(offset, offset + pageSize);
  const totalJobs = list?.total?.jobs ?? all.length;
  return (
    <SettingsGroup groupId="usage-traces" plain>
      <p className="px-1 text-[12px] leading-[17px] text-ink-secondary">{t("usage.trace.caption")}</p>
      <div className="flex flex-col rounded-xl border-[0.5px] border-border bg-elevated">
        {failed ? (
          <p className="px-3 py-3 text-[12px] text-ink-secondary">{t("usage.trace.failed")}</p>
        ) : !list ? (
          <p className="px-3 py-3 text-[12px] text-ink-secondary">{t("usage.trace.loading")}</p>
        ) : totalJobs === 0 && all.length === 0 ? (
          <p className="px-3 py-3 text-[12px] text-ink-secondary">{t("usage.trace.empty")}</p>
        ) : (
          <>
            {list.total && <PeriodTotal total={list.total} />}
            <div className="flex items-center gap-2 border-t-[0.5px] border-border px-3 py-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="size-3.5 shrink-0" aria-hidden />
                <ColumnHeader column="bot" sort={sort} onSort={chooseSort} className="min-w-0 flex-1 text-left" />
                <ColumnHeader column="source" sort={sort} onSort={chooseSort} className="min-w-0 flex-1 text-left" />
              </div>
              <ColumnHeader column="duration" sort={sort} onSort={chooseSort} className="w-20 shrink-0 text-right" />
              <ColumnHeader column="cost" sort={sort} onSort={chooseSort} className="w-20 shrink-0 text-right" />
              <span className="w-6 shrink-0" aria-hidden />
            </div>
            <div>
              {jobs.map((job) => <JobRow key={job.jobId} job={job} nameOf={nameOf} />)}
            </div>
            {list.truncated && (
              <p className="px-3 py-2 text-[11px] text-ink-secondary">{t("usage.trace.truncated", { count: String(totalJobs) })}</p>
            )}
            <SettingsPager offset={offset} count={jobs.length} total={totalJobs} pageSize={pageSize} onPage={setOffset} onPageSize={setPageSize} />
          </>
        )}
      </div>
    </SettingsGroup>
  );
}
