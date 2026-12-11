// Connect apps in the reference's look [M-20261211-003]: the parts only this
// window has. A catalog row (a large rounded app tile, the name, one grey
// line cut with an ellipsis, its action at the right, a soft wash on hover)
// in two columns; the quiet "✓ Connected" tag and the green "Connected" tag;
// the stack of connected icons with "N connected ›"; the Team badge; a group
// of tool permissions that folds open; the inline row that adds an account.
// Cards, toggles, dropdown pills and pill buttons are the shared settings
// parts (SettingsPrimitives); nothing here draws a second set of them.
import { useId, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Users } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { SETTINGS_CARD_SURFACE } from "../SettingsPrimitives";
import type { PluginItem } from "@/lib/plugins-model";
import { PluginIcon } from "./PluginParts";

/** The catalog row, its grid and its tile: the window's one row (plugins-style). */
export { CARD_BOX as APP_ROW, CARD_GRID as APP_ROW_GRID, CARD_ICON as APP_TILE } from "./plugins-style";
/** The big tile of a page header. */
export const APP_TILE_LARGE = "size-14 rounded-[14px]";
/** A row's name and its grey line (one line each, cut with an ellipsis). */
export const APP_NAME = "block min-w-0 truncate text-[14px] leading-5 text-ink";
export const APP_SUB = "mt-px block min-w-0 truncate text-[13px] leading-[18px] text-ink-secondary";

/** "✓ Connected": the quiet tag of a row that is connected. */
export function ConnectedTag({ label, status = "connected" }: { label?: string; status?: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-ink/[0.05] px-2 text-[13px] leading-5 text-ink-secondary" data-plugin-status={status} data-connected-tag="quiet">
      <Check size={12} strokeWidth={2.25} aria-hidden="true" />
      {label ?? t("connectApps.status.connected")}
    </span>
  );
}

/** "Connected" in green, on the manage page's This Mac rows and in a page's
 * Accounts and Access cards. */
export function ConnectedPill({ label }: { label?: string }) {
  return (
    <span className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full bg-success/10 px-2.5 text-[13px] leading-5 text-success" data-plugin-status="connected" data-connected-tag="green">
      {label ?? t("connectApps.status.connected")}
    </span>
  );
}

/** The small "Team" badge after a name: what the person's organization gives them. */
export function TeamBadge() {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md bg-ink/[0.06] px-1.5 text-[12px] leading-4 text-ink-secondary" data-team-badge="">
      <Users size={12} aria-hidden="true" />
      {t("connectApps.team.badge")}
    </span>
  );
}

/** The title bar's stack of connected icons and "N connected ›": it opens
 * the manage page. */
export function ConnectedStack({ count, icons, onOpen }: { count: number; icons: readonly PluginItem[]; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-plugins-connected=""
      onClick={onOpen}
      aria-label={t("connectApps.manageAria", { count })}
      className="flex shrink-0 items-center gap-2 rounded-full py-1 pl-1.5 pr-1.5 text-[14px] leading-5 text-ink-secondary transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong motion-reduce:transition-none"
    >
      {icons.length > 0 && (
        <span className="flex -space-x-1.5" aria-hidden="true" data-connected-icons="">
          {icons.map((item) => (
            <span key={item.key} className="rounded-[7px] ring-2 ring-[var(--color-inset)]">
              <PluginIcon item={item} className="size-5 rounded-md" />
            </span>
          ))}
        </span>
      )}
      <span>{t("connectApps.connectedCount", { count })}</span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

/** A group of tool permissions ("Reads 7", "Writes 4"): the chevron folds it
 * open, the group's own choice at its right; open, one row per tool with its
 * own choice. */
export function PermissionGroup({ label, count, control, rows, defaultOpen = false, groupId }: {
  label: string;
  count: number;
  /** the group's dropdown (the shared PillSelect) */
  control: ReactNode;
  rows: ReadonlyArray<{ key: string; label: string; title?: string; control: ReactNode }>;
  defaultOpen?: boolean;
  groupId: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const listId = useId();
  return (
    // the Settings window's card surface (one card for both windows)
    <div className={cn(SETTINGS_CARD_SURFACE, "rounded-[var(--settings-card-radius)] py-0")} data-permission-group={groupId} data-permission-open={open ? "yes" : "no"}>
      <div className="flex min-h-[52px] items-center gap-2 px-3.5 py-2">
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((value) => !value)}
          className="-ml-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1 pl-1 pr-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          data-permission-toggle={groupId}>
          {open ? <ChevronDown size={15} className="shrink-0 text-ink-secondary" aria-hidden="true" /> : <ChevronRight size={15} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
          <span className="truncate text-[14px] leading-5 text-ink">{label}</span>
          <span className="text-[14px] leading-5 tabular-nums text-ink-tertiary">{count}</span>
        </button>
        <div className="shrink-0">{control}</div>
      </div>
      {open && (
        <ul id={listId} className="pb-2" data-permission-rows={groupId}>
          {rows.map((row) => (
            <li key={row.key} className="flex min-h-[44px] items-center gap-3 py-1 pl-10 pr-3.5" title={row.title} data-permission-tool={row.key}>
              <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-ink">{row.label}</span>
              <div className="shrink-0">{row.control}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "+ Add another account" turned into its inline row: the account's label,
 * then the way to connect it, then Cancel. Escape cancels. */
export function AddAccountRow({ value, onChange, onSubmit, onCancel, busy = false, placeholder, fieldLabel, submitLabel }: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  busy?: boolean;
  placeholder: string;
  fieldLabel: string;
  submitLabel: string;
}) {
  return (
    <form className="flex flex-wrap items-center gap-2 py-1.5" data-add-account-row=""
      onSubmit={(event) => { event.preventDefault(); if (value.trim()) onSubmit(); }}>
      <input
        autoFocus
        value={value}
        maxLength={60}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}
        placeholder={placeholder}
        aria-label={fieldLabel}
        className="h-8 min-w-0 flex-1 basis-48 rounded-lg border-[0.5px] border-ink/10 bg-ink/[0.03] px-2.5 text-[13px] leading-5 text-ink placeholder:text-ink-tertiary focus:border-border-strong focus:outline-none"
      />
      <button type="submit" disabled={busy || !value.trim()} data-add-account-submit=""
        className="inline-flex h-8 shrink-0 items-center rounded-full bg-ink/[0.06] px-3.5 text-[13px] text-ink transition-colors hover:bg-ink/10 disabled:opacity-40 motion-reduce:transition-none">
        {submitLabel}
      </button>
      <button type="button" onClick={onCancel} data-add-account-cancel=""
        className="inline-flex h-8 shrink-0 items-center rounded-full px-3 text-[13px] text-ink-secondary transition-colors hover:text-ink motion-reduce:transition-none">
        {t("common.cancel")}
      </button>
    </form>
  );
}

/** The grey note under a card ("Always allow skips your own Ask first
 * rules..."). */
export function CardNote({ children }: { children: ReactNode }) {
  return <p className="mt-2 px-0.5 text-[13px] leading-[18px] text-ink-secondary" data-card-note="">{children}</p>;
}

/** The rows the arrow keys move through, in a list of rows. */
const ARROW_ROWS = "[data-plugin-row], [data-mac-app-row], [data-installed-entry]";

/** The control a row takes the focus on: its own button when it opens a
 * page, else its first enabled control (Connect, Open settings). */
function rowTarget(row: Element): HTMLElement | null {
  return row.querySelector<HTMLElement>("button:not([disabled]), a[href], [role='switch']:not([disabled])");
}

/** Arrows across the two columns of rows ([M-20261211-003]): Left and Right
 * to the row beside, Up and Down to the row above or below in the same
 * column (the nearest one by position), Home and End to the first and last
 * row. A key typed in a field, a menu or a switch keeps its own meaning. */
export function onGridArrows(event: React.KeyboardEvent<HTMLElement>): void {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, select, [role='menu'], [role='listbox'], [role='switch'], [role='toolbar']")) return;
  const current = target.closest(ARROW_ROWS);
  if (!current || !event.currentTarget.contains(current)) return;
  // a row inside another row (an entry's own server) is not a stop of its own
  const rows = [...event.currentTarget.querySelectorAll(ARROW_ROWS)].filter((row) => rowTarget(row) && !row.parentElement?.closest(ARROW_ROWS));
  const index = rows.indexOf(current);
  if (index < 0) return;
  let next: Element | undefined;
  if (event.key === "Home") next = rows[0];
  else if (event.key === "End") next = rows.at(-1);
  else if (event.key === "ArrowLeft") next = rows[index - 1];
  else if (event.key === "ArrowRight") next = rows[index + 1];
  else {
    const box = current.getBoundingClientRect();
    const down = event.key === "ArrowDown";
    const candidates = rows.filter((row) => {
      if (row === current) return false;
      const other = row.getBoundingClientRect();
      return down ? other.top >= box.bottom - 2 : other.bottom <= box.top + 2;
    });
    const edge = down ? Math.min(...candidates.map((row) => row.getBoundingClientRect().top)) : Math.max(...candidates.map((row) => row.getBoundingClientRect().bottom));
    next = candidates
      .filter((row) => Math.abs((down ? row.getBoundingClientRect().top : row.getBoundingClientRect().bottom) - edge) < 4)
      .sort((a, b) => Math.abs(a.getBoundingClientRect().left - box.left) - Math.abs(b.getBoundingClientRect().left - box.left))[0];
  }
  const focus = next ? rowTarget(next) : null;
  if (!focus) return;
  event.preventDefault();
  focus.focus();
  focus.scrollIntoView?.({ block: "nearest" });
}
