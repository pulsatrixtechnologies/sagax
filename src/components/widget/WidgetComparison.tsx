import { Check, ChevronDown, CircleAlert, LoaderCircle, Square } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { formatMoney } from "@/lib/usage";
import { formatDuration } from "@/lib/usage-trace";
import {
  COMPARISON_PREFER_ACTION, COMPARISON_STOP_ACTION, comparisonColumns, comparisonPreferred, type ComparisonColumn,
} from "../../../shared/widget-comparison";
import { type WidgetRoot, type WidgetSettled, widgetString } from "../../../shared/widget";
import { ChatMarkdown } from "../ChatMarkdown";
import { useWidgetForm, WidgetButton } from "./WidgetControls";

/** Columns by how many answers there are, and how wide the card itself is (a container query, so a side
 * panel narrows it as much as a small window does). Narrow: stacked, in the same order. */
const GRID: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 @[36rem]:grid-cols-2",
  3: "grid-cols-1 @[36rem]:grid-cols-2 @[56rem]:grid-cols-3",
  4: "grid-cols-1 @[36rem]:grid-cols-2 @[72rem]:grid-cols-4",
};

/** What the server measured for one run, shown only when it was measured. */
function measures(column: ComparisonColumn): string[] {
  return [
    column.durationMs !== undefined ? formatDuration(column.durationMs) : "",
    column.costUsd !== undefined ? formatMoney(column.costUsd) : "",
  ].filter(Boolean);
}

function Heading({ column, preferred }: { column: ComparisonColumn; preferred: boolean }) {
  const figures = measures(column);
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p dir="auto" className="flex items-center gap-1.5 break-words text-[14px] font-medium leading-5 text-ink">
        {preferred && <Check size={14} aria-hidden="true" className="shrink-0 text-accent-text" />}
        <span className="min-w-0">{column.engine}</span>
      </p>
      <p className="flex flex-wrap gap-x-2 text-[12px] leading-4 text-ink-secondary">
        <span data-comparison-model className="break-all">{column.model}</span>
        {figures.map((figure) => <span key={figure} data-comparison-measure>{figure}</span>)}
      </p>
    </div>
  );
}

function Body({ column }: { column: ComparisonColumn }) {
  if (column.state === "running") {
    return (
      <p role="status" className="flex items-center gap-2 text-[13px] text-ink-secondary">
        <LoaderCircle size={14} aria-hidden="true" className="shrink-0 animate-spin" />
        {t("widget.comparison.running")}
      </p>
    );
  }
  if (column.state === "failed") {
    return (
      <p role="alert" className="flex items-start gap-2 break-words text-[13px] text-danger">
        <CircleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span className="min-w-0">{column.reason ? t("widget.comparison.failedWith", { reason: column.reason }) : t("widget.comparison.failed")}</span>
      </p>
    );
  }
  if (column.state === "stopped") {
    return (
      <p role="status" className="flex items-center gap-2 text-[13px] text-ink-secondary">
        <Square size={12} aria-hidden="true" className="shrink-0" />
        {t("widget.comparison.stopped")}
      </p>
    );
  }
  return (
    <div className="min-w-0 text-[14px] text-ink [&_.chat-md]:leading-[21px]!">
      <ChatMarkdown inert text={column.text ?? ""} />
      {column.truncated && <p className="mt-2 text-[12px] text-ink-secondary">{t("widget.comparison.truncated")}</p>}
    </div>
  );
}

export function WidgetComparison({ root, messageId, answer, settled, pending, problem, surface }: {
  root: WidgetRoot;
  messageId: string;
  /** The row's own text: once an answer is preferred, that answer whole (a column holds only its share of the card). */
  answer?: string;
  settled?: WidgetSettled;
  pending?: string;
  problem?: string;
  surface: string;
}) {
  const { actions } = useWidgetForm();
  const columns = comparisonColumns(root);
  const preferred = comparisonPreferred(root);
  const title = widgetString(root, "title");
  const prompt = widgetString(root, "prompt");
  const prefer = (id: string) => [...actions.values()].find((entry) =>
    entry.action.type === COMPARISON_PREFER_ACTION && (entry.action.payload as { column?: unknown } | undefined)?.column === id)?.ref;
  const stop = [...actions.values()].find((entry) => entry.action.type === COMPARISON_STOP_ACTION)?.ref;
  const running = columns.some((column) => column.state === "running");
  return (
    <section data-widget={messageId} data-comparison aria-label={title} aria-busy={running || pending !== undefined || undefined}
      className={cn(surface, "@container min-w-0 space-y-3 p-3.5")}>
      {(title || prompt) && (
        <header className="space-y-0.5">
          {title && <p dir="auto" className="break-words text-[14px] font-medium leading-5 text-ink">{title}</p>}
          {prompt && <p dir="auto" className="break-words text-[13px] leading-5 text-ink-secondary">{prompt}</p>}
        </header>
      )}
      <div className={cn("grid gap-3", GRID[Math.min(4, Math.max(1, columns.length))])}>
        {columns.map((column) => {
          const chosen = preferred === column.id;
          // Once one answer is kept, the others fold: readable, never removed.
          const folded = Boolean(preferred) && !chosen;
          const ref = prefer(column.id);
          const content = (
            <div className="min-w-0 space-y-2.5">
              <Body column={chosen && answer && answer.length > (column.text ?? "").length ? { ...column, text: answer, truncated: false } : column} />
              {column.state === "done" && !settled && ref && (
                <div className="flex">
                  <WidgetButton actionRef={ref} label={t("widget.comparison.prefer")} look="secondary" iconStart="check" />
                </div>
              )}
            </div>
          );
          return (
            <article key={column.id} data-comparison-column={column.id} data-state={column.state} data-preferred={chosen || undefined}
              className={cn("min-w-0 space-y-2.5 rounded-2xl bg-card p-3 inset-ring inset-ring-composer-ring", chosen && "inset-ring-2 inset-ring-accent")}>
              {folded ? (
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-2">
                    <Heading column={column} preferred={false} />
                    <ChevronDown size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-secondary transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="mt-2.5">{content}</div>
                </details>
              ) : (
                <>
                  <Heading column={column} preferred={chosen} />
                  {content}
                </>
              )}
            </article>
          );
        })}
      </div>
      {problem && <p role="alert" className="break-words text-[13px] text-danger">{problem}</p>}
      {(running && !settled && stop) || settled ? (
        <div className="flex flex-wrap items-center gap-2">
          {settled
            ? <p role="status" className="flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary"><Check size={14} aria-hidden="true" />{settled.label}</p>
            : stop && <WidgetButton actionRef={stop} label={t("widget.comparison.stop")} look="outline" iconStart="close" />}
        </div>
      ) : null}
    </section>
  );
}
