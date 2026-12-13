// The Inbox tray's Journal tab (2026-10-26, chantier « Confiance »):
// every action of the person's own bots over the last 7 or 30 days,
// allowed, asked, refused, failed or expired, with what decided it (their
// rule in their words, an Always allow, the approval level, Full access, a
// tool access grant, an organization rule, their own answer, a timeout, an
// error). Its filters (outcome, bot, window) are the tray head's Filters
// menu (InboxTrayMenus.tsx); words are searched here; a row opens its details
// and its conversation. "Tester une règle" replays a rule on the last 7 days
// before it is saved.
// Data: GET /api/approvals/journal (server/action-journal.ts).
import { AlertTriangle, Ban, Check, ChevronDown, Clock, Hand } from "lucide-react";
import { useMemo, useState } from "react";

import { filterJournal, type JournalEntry, type JournalOutcome, type JournalPayload } from "../../../shared/action-journal";
import { deciderLine, guardLine, journalTitle, OUTCOME_LABEL, OUTCOME_TONE } from "@/lib/action-journal";
import { withoutIds } from "@/lib/approvals-inbox";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { TraySearch } from "./ApprovalsHistory";
import { TRAY_PILL } from "./InboxTrayCard";
import type { JournalFilter } from "./InboxTrayMenus";
import { TRAY_GROUP } from "./InboxTrayRows";
import { RuleTestPanel } from "./RuleTest";

const TONE = { success: "text-success", warning: "text-warning", danger: "text-danger", neutral: "text-ink-tertiary" } as const;

const ICON: Record<JournalOutcome, typeof Check> = {
  allowed: Check,
  asked: Hand,
  denied: Ban,
  failed: AlertTriangle,
  expired: Clock,
};

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function stamp(at: Date, today: Date): string {
  const time = at.toLocaleTimeString(activeLocale(), { hour: "2-digit", minute: "2-digit" });
  return sameDay(at, today) ? time : `${at.toLocaleDateString(activeLocale(), { day: "numeric", month: "short" })} ${time}`;
}

function JournalRow({ entry, open, onToggle, onOpenThread }: { entry: JournalEntry; open: boolean; onToggle: () => void; onOpenThread?: (entry: JournalEntry) => void }) {
  const Icon = ICON[entry.outcome];
  const at = new Date(entry.at);
  const guard = guardLine(entry);
  const asked = entry.askedBy && entry.askedBy !== entry.decider ? deciderLine({ decider: entry.askedBy, source: entry.askedSource }) : null;
  return (
    <li data-journal-outcome={entry.outcome} data-journal-decider={entry.decider} {...(entry.ruleId ? { "data-journal-has-rule": "" } : {})}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-2.5 px-3 py-[7px] text-start transition-colors hover:bg-ink/[0.05]">
        <Icon size={15} strokeWidth={2.2} aria-label={t(OUTCOME_LABEL[entry.outcome])} className={cn("mt-0.5 shrink-0", TONE[OUTCOME_TONE[entry.outcome]])} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] leading-5 text-ink">{journalTitle(entry)}</div>
          <div className="flex min-w-0 items-center gap-x-1.5 text-[12px] leading-4 text-ink-secondary">
            <span className="shrink-0">{t(OUTCOME_LABEL[entry.outcome])}</span>
            <span aria-hidden="true">·</span>
            <span className="min-w-0 truncate font-medium">{withoutIds(entry.botName)}</span>
            {entry.unattended && <span className="shrink-0 text-ink-tertiary">· {t("approvals.journal.unattended")}</span>}
          </div>
          <div className="truncate text-[12px] leading-4 text-ink-secondary" data-journal-decided="">{deciderLine(entry)}</div>
          {guard && <div className={cn("mt-0.5 text-[11.5px]", entry.guard?.allow ? "text-ink-tertiary" : "text-warning")} data-journal-guard="">{guard}</div>}
        </div>
        <time dateTime={at.toISOString()} title={at.toLocaleString(activeLocale())} className="shrink-0 pt-0.5 text-[12px] tabular-nums text-ink-tertiary">{stamp(at, new Date())}</time>
        <ChevronDown size={14} aria-hidden="true" className={cn("mt-1 shrink-0 text-ink-tertiary transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="flex flex-col gap-1 pb-2.5 pe-3 ps-[37px] text-[12px] leading-4 text-ink-secondary" data-journal-detail="">
          {entry.summary && <div className="break-words font-mono text-[11.5px] text-ink-tertiary">{withoutIds(entry.summary)}</div>}
          {entry.ruleText && (
            <div data-journal-rule="">{t("approvals.journal.matchedRule", { rule: withoutIds(entry.ruleText) })}</div>
          )}
          {asked && <div>{t("approvals.journal.askedBecause", { why: asked })}</div>}
          {entry.ran === "failed" && entry.outcome === "failed" && entry.decider !== "error" && <div className="text-danger">{t("approvals.journal.ranFailed")}</div>}
          {entry.reason && <div>{t("approvals.journal.reason", { reason: withoutIds(entry.reason) })}</div>}
          {entry.threadId && onOpenThread && (
            <div>
              <button type="button" onClick={() => onOpenThread(entry)} className="text-accent hover:underline" data-journal-open="">{t("approvals.journal.openChat", { bot: withoutIds(entry.botName) })}</button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

const NO_FILTER: JournalFilter = { outcome: "", bot: "" };

export function ApprovalsJournal({ data, loading, days, query, onQuery, onOpenThread, filter = NO_FILTER }: {
  data: JournalPayload | null;
  loading: boolean;
  days: number;
  query: string;
  onQuery: (q: string) => void;
  onOpenThread?: (entry: JournalEntry) => void;
  /** the outcome and the bot picked in the tray head's Filters menu */
  filter?: JournalFilter;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const entries = data?.entries ?? [];
  const bots = useMemo(() => {
    const seen = new Map<string, string>();
    for (const entry of entries) if (!seen.has(entry.botId)) seen.set(entry.botId, entry.botName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [entries]);
  const shown = useMemo(() => filterJournal(entries, { outcome: filter.outcome, bot: filter.bot, q: query }), [entries, filter, query]);

  return (
    <div className="flex flex-col gap-1.5" data-approvals-journal="">
      <div className="flex items-center gap-2">
        <TraySearch value={query} onChange={onQuery} label={t("approvals.journal.search")} />
        <button type="button" onClick={() => setTesting((was) => !was)} aria-expanded={testing} className={TRAY_PILL} data-journal-test-toggle="">
          {t("approvals.journal.test.title")}
        </button>
      </div>
      {testing && <RuleTestPanel bots={bots} />}
      {shown.length === 0 ? (
        <div className="px-6 py-10 text-center text-[13px] leading-5 text-ink-secondary">
          {loading ? t("approvals.loading") : query.trim() || filter.outcome || filter.bot ? t("approvals.history.noMatch") : t("approvals.journal.empty", { days })}
        </div>
      ) : (
        <>
          <ol className={TRAY_GROUP}>
            {shown.map((entry) => (
              <JournalRow key={entry.key} entry={entry} open={open === entry.key} onToggle={() => setOpen(open === entry.key ? null : entry.key)} {...(onOpenThread ? { onOpenThread } : {})} />
            ))}
          </ol>
          {data?.truncated && <p className="text-center text-[12px] text-ink-tertiary">{t("approvals.journal.truncated", { n: entries.length })}</p>}
        </>
      )}
    </div>
  );
}
