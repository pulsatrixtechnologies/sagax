// The Inbox tray's two menus [D-20261212-052], the app's menu family
// (menu-look): Filters (whose requests, which bot, which kind, the Ignored
// view; on the Journal, the outcome, the bot and the window) and More
// options (tick several for one answer, restore what was ignored, the keys).
// They hang under their button in the tray's head and leave through the
// shared menu motion.
import { Check, CheckCheck, Keyboard, RotateCcw, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import type { InboxApproval } from "../../../shared/approvals-inbox";
import { JOURNAL_DAYS, journalCounts, type JournalEntry, type JournalOutcome, type JournalOutcomeFilter } from "../../../shared/action-journal";
import { AnchoredMenu } from "@/components/AnchoredMenu";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE, MenuDivider, MenuGlyph } from "@/components/menu-look";
import type { MenuMotion } from "@/components/MenuMotion";
import { OUTCOME_LABEL } from "@/lib/action-journal";
import { withoutIds } from "@/lib/approvals-inbox";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { focusFirstMenuItem, moveMenuFocus, ownMenuItems } from "@/lib/menu-keys";
import { InboxAvatar } from "./ApprovalRow";
import type { InboxTrayList } from "./useInboxTrayList";

export type InboxTrayMenu = "filters" | "options" | "keys";

export const JOURNAL_OUTCOMES: readonly JournalOutcome[] = ["allowed", "asked", "denied", "failed", "expired"];

/** A menu under a head button of the tray. It takes the keyboard as it opens:
 * its first row, or the menu itself when it has none (the keys). Up, Down, Home
 * and End move in it; Escape gives the keyboard back (useInboxTrayKeys). */
export function TrayMenu({ anchor, menuRef, motion, label, name, children }: {
  anchor: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  motion: MenuMotion;
  label: string;
  name: InboxTrayMenu;
  children: ReactNode;
}) {
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    if (ownMenuItems(menu).length) focusFirstMenuItem(menu);
    else { menu.tabIndex = -1; menu.focus({ preventScroll: true }); }
  }, [menuRef, name]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (menuRef.current && moveMenuFocus(menuRef.current, event.key, document.activeElement)) event.preventDefault();
  };
  return (
    <AnchoredMenu anchor={anchor} menuRef={menuRef} align="end" role="menu" aria-label={label} data-item-menu={`inbox-${name}`}
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "max-h-[min(70dvh,560px)] overflow-y-auto outline-none!", motion.className)}>
      {/* a closing menu is only a picture of one (MenuMotion): nothing in it can be reached */}
      <div className="contents" onKeyDown={onKeyDown} {...motion.exitProps}>{children}</div>
    </AnchoredMenu>
  );
}

function Row({ checked, onPick, role = "menuitemradio", children, trailing, ...data }: {
  checked: boolean;
  onPick: () => void;
  role?: "menuitemradio" | "menuitemcheckbox";
  children: ReactNode;
  trailing?: ReactNode;
  [marker: `data-${string}`]: string | undefined;
}) {
  return (
    <button type="button" role={role} aria-checked={checked} {...data} onClick={onPick} className={MENU_ROW}>
      {children}
      <span className="ms-auto flex shrink-0 items-center gap-1.5 ps-3 text-[12px] tabular-nums text-ink-tertiary">
        {trailing}
        {checked && <Check size={15} aria-hidden="true" className="text-ink-secondary" />}
      </span>
    </button>
  );
}

function botCounts(entries: readonly InboxApproval[]): Array<[string, { name: string; n: number }]> {
  const out = new Map<string, { name: string; n: number }>();
  for (const entry of entries) {
    const row = out.get(entry.botId) ?? { name: entry.botName, n: 0 };
    row.n++;
    out.set(entry.botId, row);
  }
  return [...out.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
}

/** The Waiting tab's filters, combined; a choice keeps the menu open. `page`:
 * the full page picks the bot and the kind in its head (#11389), so its menu holds the rest. */
export function InboxFilterMenu({ list, page = false }: { list: InboxTrayList; page?: boolean }) {
  const { filters, patch, scopes, all } = list;
  const counts = useMemo(() => botCounts(all), [all]);
  // A filter that is on stays in the menu after Ignore removes the last request that offered it.
  // Membership alone is not a row: the Team chip needs a team request, or that filter already on.
  const org = scopes.org || filters.scope === "org";
  const team = filters.scope === "team" || all.some((entry) => entry.scope === "team");
  return (
    <>
      <Row data-chip="all" checked={filters.scope === "all"} onPick={() => patch({ scope: "all" })}>{t("approvals.filter.all")}</Row>
      <Row data-chip="mine" checked={filters.scope === "mine"} onPick={() => patch({ scope: filters.scope === "mine" ? "all" : "mine" })}>{t("approvals.filter.mine")}</Row>
      {org && <Row data-chip="org" checked={filters.scope === "org"} onPick={() => patch({ scope: filters.scope === "org" ? "all" : "org" })}>{t("approvals.filter.org")}</Row>}
      {team && <Row data-chip="team" checked={filters.scope === "team"} onPick={() => patch({ scope: filters.scope === "team" ? "all" : "team" })}>{t("approvals.filter.team")}</Row>}
      <Row data-chip="ignored" checked={list.viewingIgnored} trailing={list.ignored.length || undefined} onPick={() => patch({ scope: list.viewingIgnored ? "all" : "ignored", bot: "" })}>{t("approvals.filter.ignored")}</Row>
      <MenuDivider />
      {!page && <>
      <Row data-chip="bot" checked={!filters.bot} onPick={() => patch({ bot: "" })}>{t("approvals.filter.allBots")}</Row>
      {counts.map(([id, row]) => (
        <Row key={id} data-bot={id} checked={filters.bot === id} trailing={row.n} onPick={() => patch({ bot: filters.bot === id ? "" : id })}>
          <InboxAvatar bot={list.bots.get(id)} name={row.name} size={18} />
          <span className="min-w-0 truncate">{row.name}</span>
        </Row>
      ))}
      <MenuDivider />
      <Row data-chip="permission" role="menuitemcheckbox" checked={filters.kind === "permission"} onPick={() => patch({ kind: filters.kind === "permission" ? "" : "permission" })}>{t("approvals.filter.permissions")}</Row>
      <Row data-chip="question" role="menuitemcheckbox" checked={filters.kind === "question"} onPick={() => patch({ kind: filters.kind === "question" ? "" : "question" })}>{t("approvals.filter.questions")}</Row>
      </>}
      <Row data-chip="risky" role="menuitemcheckbox" checked={filters.risky} onPick={() => patch({ risky: !filters.risky })}>
        <MenuGlyph><ShieldAlert size={16} /></MenuGlyph>{t("approvals.filter.risky")}
      </Row>
      {list.filtered && (
        <>
          <MenuDivider />
          <button type="button" role="menuitem" data-chip="clear" className={MENU_ROW} onClick={list.clearFilters}>{t("approvals.filter.clear")}</button>
        </>
      )}
    </>
  );
}

export interface JournalFilter { outcome: JournalOutcomeFilter; bot: string }

/** The Journal's period: the whole menu on the full page, whose head picks the result and the bot. */
export function JournalPeriodMenu({ days, onDays }: { days: number; onDays: (days: number) => void }) {
  return (
    <div role="group" aria-label={t("approvals.journal.window")} className="contents">
      {JOURNAL_DAYS.map((value) => (
        <Row key={value} data-journal-days={String(value)} checked={days === value} onPick={() => onDays(value)}>{t("approvals.journal.days", { n: value })}</Row>
      ))}
    </div>
  );
}

/** The Journal's filters: what happened, whose bot, how far back. */
export function JournalFilterMenu({ entries, filter, onFilter, days, onDays }: {
  entries: readonly JournalEntry[];
  filter: JournalFilter;
  onFilter: (next: JournalFilter) => void;
  days: number;
  onDays: (days: number) => void;
}) {
  const counts = useMemo(() => journalCounts(entries), [entries]);
  const bots = useMemo(() => {
    const seen = new Map<string, string>();
    for (const entry of entries) if (!seen.has(entry.botId)) seen.set(entry.botId, entry.botName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [entries]);
  return (
    <div className="contents" data-journal-filters="">
      <Row checked={filter.outcome === ""} trailing={entries.length} onPick={() => onFilter({ ...filter, outcome: "" })}>{t("approvals.filter.all")}</Row>
      {JOURNAL_OUTCOMES.map((value) => (
        <Row key={value} data-journal-chip={value} checked={filter.outcome === value} trailing={counts[value]} onPick={() => onFilter({ ...filter, outcome: filter.outcome === value ? "" : value })}>
          {t(OUTCOME_LABEL[value])}
        </Row>
      ))}
      {bots.length > 1 && (
        <>
          <MenuDivider />
          <Row checked={!filter.bot} onPick={() => onFilter({ ...filter, bot: "" })}>{t("approvals.filter.allBots")}</Row>
          {bots.map((each) => (
            <Row key={each.id} data-bot={each.id} checked={filter.bot === each.id} onPick={() => onFilter({ ...filter, bot: filter.bot === each.id ? "" : each.id })}>
              <span className="min-w-0 truncate">{withoutIds(each.name)}</span>
            </Row>
          ))}
        </>
      )}
      <MenuDivider />
      <JournalPeriodMenu days={days} onDays={onDays} />
    </div>
  );
}

/** More options: tick several, restore what was ignored, the keys. */
export function InboxOptionsMenu({ list, onKeys, onClose }: { list: InboxTrayList; onKeys: () => void; onClose: () => void }) {
  const ignored = list.ignored.length;
  const waiting = list.filters.tab === "pending";
  return (
    <>
      {waiting && !list.viewingIgnored && (
        <button type="button" role="menuitem" data-inbox-select="" className={MENU_ROW} onClick={() => { if (list.bulk.selecting) list.bulk.stop(); else list.bulk.start(); onClose(); }}>
          <MenuGlyph><CheckCheck size={16} /></MenuGlyph>{t(list.bulk.selecting ? "inbox.tray.selectStop" : "inbox.tray.selectMany")}
        </button>
      )}
      {waiting && ignored > 0 && (
        <button type="button" role="menuitem" data-inbox-restore-all="" className={MENU_ROW} onClick={() => { void list.restoreAll(); onClose(); }}>
          <MenuGlyph><RotateCcw size={16} /></MenuGlyph>{t("inbox.tray.restoreAll", { count: ignored })}
        </button>
      )}
      {waiting && <MenuDivider />}
      <button type="button" role="menuitem" data-inbox-keys="" className={MENU_ROW} onClick={onKeys}>
        <MenuGlyph><Keyboard size={16} /></MenuGlyph>{t("sidebar.menu.shortcuts")}
      </button>
    </>
  );
}

const KEY = "inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-ink/[0.07] px-1 text-[11px] font-medium leading-none text-ink-secondary";

/** The tray's keys, said where the old screen kept one line of them. */
export function InboxKeysList() {
  const rows: Array<[readonly string[], string]> = [
    [["J", "K"], t("inbox.tray.key.move")],
    [["A", "B", "C"], t("inbox.tray.key.choose")],
    [["Y"], t("approval.action.allowOnce")],
    [["N"], t("approval.action.deny")],
    [["S"], t("waitingCard.skipAria")],
    [["X"], t("inbox.tray.key.tick")],
    [[t("desktopViewer.keyEscape")], t("common.close")],
  ];
  return (
    <div data-approvals-keys="" className="px-2 py-1">
      <div className="pb-1.5 text-[12px] leading-4 text-ink-tertiary">{t("sidebar.menu.shortcuts")}</div>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[13px] leading-5 text-ink-secondary">
        {rows.map(([keys, label]) => (
          <div key={label} className="contents">
            <dt className="flex items-center gap-1">{keys.map((key) => <kbd key={key} className={KEY}>{key}</kbd>)}</dt>
            <dd>{label}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
