// The Inbox tray's History tab: every card answered in the last 30 days,
// what was decided, when and by whom, searchable, grouped by day. It is the
// audit trail the decision log keeps (server/decision-log.ts), read through
// GET /api/approvals?history=1; the full export stays in Settings > Activity.
import { Check, MessageSquareText, Phone, Search, Undo2, X } from "lucide-react";
import { useEffect, useMemo } from "react";

import { searchInboxHistory, type InboxHistoryEntry } from "../../../shared/approvals-inbox";
import { approvalAction } from "@/lib/approval-describe";
import { withoutIds } from "@/lib/approvals-inbox";
import { whoLabel } from "@/lib/activity";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { TRAY_CARD, TRAY_PILL } from "./InboxTrayCard";
import { TRAY_GROUP, TRAY_GROUP_PICK, TRAY_GROUP_PICKED, TRAY_GROUP_ROW, TrayLabel } from "./InboxTrayRows";

function decisionView(row: Pick<InboxHistoryEntry, "decision" | "question">): { label: string; tone: "success" | "danger" | "neutral"; Icon: typeof Check } {
  if (row.question && row.decision === "user-approved") return { label: t("approvals.history.answered"), tone: "success", Icon: MessageSquareText };
  if (row.decision === "user-approved") return { label: t("approvals.history.allowed"), tone: "success", Icon: Check };
  if (row.decision === "user-denied") return { label: t("approvals.history.denied"), tone: "danger", Icon: X };
  if (row.decision === "user-undone") return { label: t("approvals.history.undone"), tone: "neutral", Icon: Undo2 };
  return { label: t("approvals.history.closed"), tone: "neutral", Icon: X };
}

const TONE = { success: "text-success", danger: "text-danger", neutral: "text-ink-tertiary" } as const;

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The day a row belongs to, in words: Today, Yesterday, else its date. */
function dayLabel(at: Date, today: Date): string {
  if (sameDay(at, today)) return t("chat.day.today");
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(at, yesterday)) return t("chat.day.yesterday");
  return at.toLocaleDateString(activeLocale(), { day: "numeric", month: "long" });
}

/** The tray's search field: one line, the menu surface's field fill. */
export function TraySearch({ value, onChange, label }: { value: string; onChange: (q: string) => void; label: string }) {
  return (
    <label className="flex h-8 min-h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-inset px-3 focus-within:ring-2 focus-within:ring-accent/60">
      <Search size={14} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-ink outline-none placeholder:text-ink-tertiary"
      />
    </label>
  );
}

/** On the full page (#11389) a row opens beside the list. */
export interface PagePick<Row> {
  current: string | null;
  open: (key: string) => void;
  /** the rows on screen, in order: the page opens the first when none is picked */
  onShown: (rows: readonly Row[]) => void;
}

export const historyKey = (row: InboxHistoryEntry): string => `${row.at}:${row.requestId ?? row.threadId}`;

const sentence = (words: string) => words.charAt(0).toLocaleUpperCase() + words.slice(1);
const historyTitle = (row: InboxHistoryEntry, label: string) => (row.tool ? withoutIds(approvalAction(row.tool, undefined)) : row.summary ? withoutIds(row.summary) : label);

/** An answered request whole, beside the full page's list. */
export function HistoryDetail({ row, onOpenChat }: { row: InboxHistoryEntry; onOpenChat: (() => void) | null }) {
  const view = decisionView(row);
  const at = new Date(row.at);
  return (
    <article data-inbox-page-detail="history" className="flex flex-col gap-3">
      <div>
        <p className="flex items-center gap-1.5 text-[13px] leading-[18px] text-ink-secondary">
          <view.Icon size={14} strokeWidth={2.2} aria-hidden="true" className={cn("shrink-0", TONE[view.tone])} />
          <span>{view.label} · <time dateTime={at.toISOString()}>{at.toLocaleString(activeLocale(), { dateStyle: "medium", timeStyle: "short" })}</time></span>
        </p>
        <h2 className="mt-1 text-[20px] font-semibold leading-7 text-ink [overflow-wrap:anywhere]">{sentence(historyTitle(row, view.label))}</h2>
      </div>
      <div className={cn(TRAY_CARD, "flex flex-col gap-1 p-4 text-[14px] leading-5 text-ink")}>
        {row.botName && <span className="font-medium">{withoutIds(row.botName)}</span>}
        <span className="text-ink-secondary">{t("approvals.history.by", { name: whoLabel(row.who) })}{row.via === "call" && <> · {t("approvals.history.viaCall")}</>}</span>
        {row.tool && row.summary && <p className="whitespace-pre-wrap font-mono text-[12.5px] text-ink-secondary [overflow-wrap:anywhere]">{withoutIds(row.summary)}</p>}
      </div>
      {onOpenChat && <button type="button" data-inbox-history-chat="" onClick={onOpenChat} className={cn(TRAY_PILL, "self-start")}>{t("pinned.seeInConversation")}</button>}
    </article>
  );
}

export function ApprovalsHistory({ rows, query, onQuery, loading, page }: {
  rows: readonly InboxHistoryEntry[];
  query: string;
  onQuery: (q: string) => void;
  loading: boolean;
  page?: PagePick<InboxHistoryEntry>;
}) {
  const shown = useMemo(() => searchInboxHistory(rows, query), [rows, query]);
  const onShown = page?.onShown;
  useEffect(() => { onShown?.(shown); }, [onShown, shown]);
  const today = new Date();
  const days: Array<{ label: string; rows: InboxHistoryEntry[] }> = [];
  for (const row of shown) {
    const label = dayLabel(new Date(row.at), today);
    const last = days[days.length - 1];
    if (last?.label === label) last.rows.push(row);
    else days.push({ label, rows: [row] });
  }
  return (
    <div className="flex flex-col gap-1.5" data-approvals-history="">
      <TraySearch value={query} onChange={onQuery} label={t("approvals.history.search")} />
      {shown.length === 0 ? (
        <div className="px-6 py-10 text-center text-[13px] leading-5 text-ink-secondary">
          {loading ? t("approvals.loading") : query.trim() ? t("approvals.history.noMatch") : t("approvals.history.empty")}
        </div>
      ) : days.map((day) => (
        <div key={day.label} className="contents">
          <TrayLabel>{day.label}</TrayLabel>
          <ol className={TRAY_GROUP}>
            {day.rows.map((row, index) => {
              const view = decisionView(row);
              const at = new Date(row.at);
              const title = historyTitle(row, view.label);
              const key = historyKey(row);
              const Line = page ? "button" : "div";
              return (
                <li key={`${row.at}:${index}`} data-history-decision={row.decision}>
                  <Line {...(page ? { type: "button" as const, "data-inbox-page-row": "", "aria-current": page.current === key ? "true" as const : undefined, onClick: () => page.open(key) } : {})}
                    className={cn(TRAY_GROUP_ROW, page && TRAY_GROUP_PICK, page?.current === key && TRAY_GROUP_PICKED)}>
                  <view.Icon size={15} strokeWidth={2.2} aria-hidden="true" className={cn("shrink-0", TONE[view.tone])} />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5 text-[14px] leading-5 text-ink">
                      <span className="min-w-0 truncate">
                        {view.label}
                        <span className="text-ink-secondary">
                          {row.botName && <> · {withoutIds(row.botName)}</>} · {t("approvals.history.by", { name: whoLabel(row.who) })}
                        </span>
                      </span>
                      {row.via === "call" && <Phone size={11} aria-label={t("approvals.history.viaCall")} className="shrink-0 text-ink-secondary" />}
                    </div>
                    <div className="truncate text-[12px] leading-4 text-ink-secondary">
                      {sentence(title)}
                      {row.summary && row.tool && <> · <span className="font-mono text-[11.5px]">{withoutIds(row.summary)}</span></>}
                    </div>
                  </div>
                  <time dateTime={at.toISOString()} title={at.toLocaleString(activeLocale())} className="shrink-0 text-[12px] tabular-nums text-ink-tertiary">
                    {at.toLocaleTimeString(activeLocale(), { hour: "2-digit", minute: "2-digit" })}
                  </time>
                  </Line>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}
