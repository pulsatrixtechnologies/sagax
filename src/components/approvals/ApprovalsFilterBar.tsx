// The Approvals screen's filter chips and bulk bar, moved out of
// ApprovalsPage.tsx unchanged so that ApprovalsPage stays under the
// function-size guard (#7050).
import { ChevronDown, ShieldAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

import { DEFAULT_INBOX_FILTERS, type InboxApproval, type InboxFilters } from "../../../shared/approvals-inbox";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_ACTIVE, MENU_SURFACE } from "@/components/menu-look";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { InboxAvatar } from "./ApprovalRow";

export function Chip({ active, onClick, children, testId, ariaPressed = true }: { active: boolean; onClick: () => void; children: ReactNode; testId?: string; ariaPressed?: boolean }) {
  return (
    <button
      type="button"
      data-chip={testId}
      aria-pressed={ariaPressed ? active : undefined}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[12.5px] transition-colors",
        active ? "border-accent/50 bg-accent/12 font-medium text-ink" : "border-hairline/50 text-ink-secondary hover:bg-control hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function BotFilter({ entries, bots, value, onChange }: { entries: readonly InboxApproval[]; bots: ReadonlyMap<string, Bot>; value: string; onChange: (bot: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const counts = useMemo(() => {
    const out = new Map<string, { name: string; n: number }>();
    for (const entry of entries) {
      const row = out.get(entry.botId) ?? { name: entry.botName, n: 0 };
      row.n++;
      out.set(entry.botId, row);
    }
    return [...out.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [entries]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); setOpen(false); } };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape, true); };
  }, [open]);
  const current = value ? counts.find(([id]) => id === value)?.[1].name ?? entries.find((entry) => entry.botId === value)?.botName : undefined;
  return (
    <div ref={ref} className="relative">
      <Chip active={Boolean(value)} onClick={() => setOpen((was) => !was)} testId="bot" ariaPressed={false}>
        {current ?? t("approvals.filter.byBot")}
        <ChevronDown size={12} aria-hidden="true" />
      </Chip>
      {open && (
        <div role="menu" className={cn(MENU_SURFACE, MENU_FIT_ROW, "absolute left-0 top-8 z-30 overflow-hidden")}>
          <button type="button" role="menuitemradio" aria-checked={!value} onClick={() => { onChange(""); setOpen(false); }} className={value ? MENU_ROW : MENU_ROW_ACTIVE}>
            {t("approvals.filter.allBots")}
          </button>
          {counts.map(([id, row]) => (
            <button key={id} type="button" role="menuitemradio" aria-checked={value === id} onClick={() => { onChange(id); setOpen(false); }} className={value === id ? MENU_ROW_ACTIVE : MENU_ROW}>
              <InboxAvatar bot={bots.get(id)} name={row.name} size={20} />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              <span className="text-[11.5px] tabular-nums text-ink-tertiary">{row.n}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ApprovalsFilterBar({ filters, patch, setFilters, scopes, all, bots, viewingIgnored, filtered }: {
  filters: InboxFilters;
  patch: (next: Partial<InboxFilters>) => void;
  setFilters: Dispatch<SetStateAction<InboxFilters>>;
  scopes: { org: boolean; team: boolean };
  all: readonly InboxApproval[];
  bots: ReadonlyMap<string, Bot>;
  viewingIgnored: boolean;
  filtered: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-6 py-3 max-sm:px-4" data-approvals-filters="">
      <Chip active={filters.scope === "all"} onClick={() => patch({ scope: "all" })} testId="all">{t("approvals.filter.all")}</Chip>
      <Chip active={filters.scope === "mine"} onClick={() => patch({ scope: filters.scope === "mine" ? "all" : "mine" })} testId="mine">{t("approvals.filter.mine")}</Chip>
      {scopes.org && <Chip active={filters.scope === "org"} onClick={() => patch({ scope: filters.scope === "org" ? "all" : "org" })} testId="org">{t("approvals.filter.org")}</Chip>}
      {(scopes.team || all.some((entry) => entry.scope === "team")) && <Chip active={filters.scope === "team"} onClick={() => patch({ scope: filters.scope === "team" ? "all" : "team" })} testId="team">{t("approvals.filter.team")}</Chip>}
      <Chip active={viewingIgnored} onClick={() => patch({ scope: viewingIgnored ? "all" : "ignored", bot: "" })} testId="ignored">{t("approvals.filter.ignored")}</Chip>
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-hairline/60" />
      <BotFilter entries={all} bots={bots} value={filters.bot} onChange={(bot) => patch({ bot })} />
      <Chip active={filters.kind === "permission"} onClick={() => patch({ kind: filters.kind === "permission" ? "" : "permission" })} testId="permission">{t("approvals.filter.permissions")}</Chip>
      <Chip active={filters.kind === "question"} onClick={() => patch({ kind: filters.kind === "question" ? "" : "question" })} testId="question">{t("approvals.filter.questions")}</Chip>
      <Chip active={filters.risky} onClick={() => patch({ risky: !filters.risky })} testId="risky">
        <ShieldAlert size={12} aria-hidden="true" />
        {t("approvals.filter.risky")}
      </Chip>
      {filtered && (
        <button type="button" onClick={() => setFilters((was) => ({ ...DEFAULT_INBOX_FILTERS, tab: was.tab }))} className="ml-1 inline-flex items-center gap-1 text-[12px] text-ink-secondary hover:text-ink">
          <X size={12} aria-hidden="true" />
          {t("approvals.filter.clear")}
        </button>
      )}
    </div>
  );
}

export function ApprovalsBulkBar({ checkedCount, decidable, allChecked, setChecked, setConfirm }: {
  checkedCount: number;
  decidable: readonly InboxApproval[];
  allChecked: boolean;
  setChecked: Dispatch<SetStateAction<Set<string>>>;
  setConfirm: Dispatch<SetStateAction<"allow" | "deny" | null>>;
}) {
  return checkedCount > 0 ? (
    <div className="flex items-center gap-2 border-b border-hairline/40 bg-accent/8 px-3 py-2" data-bulk-bar="">
      <span className="text-[12.5px] font-medium text-ink">{t("approvals.bulk.selected", { count: checkedCount })}</span>
      <span className="flex-1" />
      <button type="button" onClick={() => setConfirm("deny")} className="rounded-lg border border-danger/40 px-2.5 py-1 text-[12.5px] font-medium text-danger hover:bg-danger/10">{t("approvals.bulk.deny")}</button>
      <button type="button" onClick={() => setConfirm("allow")} className="rounded-lg bg-success px-2.5 py-1 text-[12.5px] font-semibold hover:brightness-110">{t("approvals.bulk.allow")}</button>
      <button type="button" onClick={() => setChecked(new Set())} aria-label={t("approvals.bulk.clear")} title={t("approvals.bulk.clear")} className="rounded-md p-1 text-ink-secondary hover:bg-control"><X size={14} aria-hidden="true" /></button>
    </div>
  ) : decidable.length > 1 ? (
    <div className="flex items-center gap-2 border-b border-hairline/30 px-3 py-1.5">
      <button type="button" onClick={() => setChecked(allChecked ? new Set() : new Set(decidable.map((entry) => entry.key)))} className="text-[12px] text-ink-secondary hover:text-ink">
        {t("approvals.bulk.selectAll", { count: decidable.length })}
      </button>
    </div>
  ) : null;
}
