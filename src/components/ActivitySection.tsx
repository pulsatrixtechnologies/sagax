import { useState } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/cn";
import { t, activeLocale } from "@/lib/i18n";
import { describeEntry, formatValue, whoLabel, type ActivityEntry } from "@/lib/activity";
/** One row: when, who, what happened; a changed setting opens to its values. */
export function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const [open, setOpen] = useState(false);
  const detail = entry.type === "admin" && (entry.changed?.length || entry.before || entry.after);
  return (
    <li className="border-b border-hairline/20 py-2 text-[13px]" data-activity-entry={entry.type}>
      <div className="grid grid-cols-[auto_1fr] items-start gap-x-3">
        <time className="whitespace-nowrap tabular-nums text-ink-secondary" dateTime={entry.at}>{new Date(entry.at).toLocaleString(activeLocale())}</time>
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-ink">{whoLabel(entry.who)}</span>
            <span className="min-w-0 break-words text-ink">{describeEntry(entry)}</span>
          </div>
          {entry.type === "approval" && entry.summary && <div className="mt-0.5 truncate text-[12px] text-ink-secondary">{entry.summary}</div>}
          {detail && (
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="cursor-pointer mt-0.5 flex items-center gap-1 text-[12px] text-ink-secondary hover:text-ink">
              <ChevronRight size={12} className={cn("transition-transform", open && "rotate-90")} />
              {t("activity.changed", { paths: (entry.changed ?? []).join(", ") || "—" })}
            </button>
          )}
          {detail && open && entry.type === "admin" && (
            <dl className="mt-1 grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-0.5 rounded-lg bg-inset p-2 text-[12px]">
              <dt />
              <dd className="text-ink-secondary">{t("activity.before")}</dd>
              <dd className="text-ink-secondary">{t("activity.after")}</dd>
              {(entry.changed ?? Object.keys({ ...entry.before, ...entry.after })).map((path) => (
                <div key={path} className="contents">
                  <dt className="font-mono text-ink-secondary">{path}</dt>
                  <dd className="min-w-0 break-all font-mono text-ink">{formatValue(entry.before?.[path])}</dd>
                  <dd className="min-w-0 break-all font-mono text-ink">{formatValue(entry.after?.[path])}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </li>
  );
}
