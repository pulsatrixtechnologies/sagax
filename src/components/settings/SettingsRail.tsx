import { SettingsDot } from "./SettingsNews";
// The Settings window's left column (M-20261211-002, D-20261211-004,
// D-20261211-005): the search (Sagax's, M-20261208-042), then the reference
// app's six pages as icon and label rows, the open one a soft filled pill;
// at the bottom the link to the organization's console and the full-width
// "Invite teammates" pill. Arrow keys, Home and End move between the pages
// and open the one they land on. Escape is the window's: the search clears
// first, then the window closes and focus returns to what opened it.
import { useRef, type KeyboardEvent } from "react";
import { ArrowUpRight, FileText, Search, UsersRound } from "lucide-react";
import type { AppSettingsSection } from "@/state/store";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import type { SettingsSection } from "./settings-nav";

const NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

/** The page a rail key lands on, from the page that has the focus. */
export function railKeyTarget(ids: readonly string[], current: string, key: string): string | null {
  if (!NAV_KEYS.has(key) || ids.length === 0) return null;
  const index = Math.max(0, ids.indexOf(current));
  if (key === "Home") return ids[0]!;
  if (key === "End") return ids[ids.length - 1]!;
  return ids[(index + (key === "ArrowDown" ? 1 : ids.length - 1)) % ids.length]!;
}

export function SettingsRail({
  query, onQuery, changedOnly = false, onChangedOnly, sections, section, onSelect, searchLabels, onSearchLabel, pagesHit, onPagesHit, consoleUrl, inviteUrl,
}: {
  query: string;
  onQuery: (next: string) => void;
  /** Only the rows this bot has changed. Off keeps the search as it was. */
  changedOnly?: boolean;
  onChangedOnly?: () => void;
  sections: readonly SettingsSection[];
  section: AppSettingsSection;
  onSelect: (id: AppSettingsSection) => void;
  searchLabels: readonly string[];
  onSearchLabel: (label: string) => void;
  pagesHit: boolean;
  onPagesHit: () => void;
  /** #4457: the organization's console, where its settings are managed. */
  consoleUrl?: string;
  /** D-20261211-005: where this person invites teammates; none hides the pill. */
  inviteUrl?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const q = query.trim();
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Escape belongs to the window (search clears first). Never claim it here.
    if (event.key === "Escape") return;
    const row = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-settings-nav-row]") : null;
    if (!row || !navRef.current) return;
    const rows = [...navRef.current.querySelectorAll<HTMLElement>("[data-settings-nav-row]")];
    const next = railKeyTarget(rows.map((entry) => entry.dataset.settingsNavRow ?? ""), row.dataset.settingsNavRow ?? "", event.key);
    if (!next) return;
    event.preventDefault();
    rows.find((entry) => entry.dataset.settingsNavRow === next)?.focus();
    onSelect(next as AppSettingsSection);
  };
  return (
    <nav ref={navRef} aria-label={t("settings.railLabel")} onKeyDown={onKeyDown} data-settings-rail=""
      className="hidden min-h-0 w-[216px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-hairline-weak bg-panel px-3 pb-3 pt-4 sm:flex">
      <div className="mb-2 flex shrink-0 items-center gap-2 rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 focus-within:border-border-strong">
        <Search size={14} className="shrink-0 text-ink-secondary" />
        <input
          data-settings-search
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={t("settings.search")}
          aria-label={t("settings.searchAria")}
          className="w-full bg-transparent text-[13px] leading-[18px] text-ink placeholder:text-ink-secondary focus:outline-none"
        />
      </div>
      {onChangedOnly && (
        <button
          type="button"
          data-settings-changed-only=""
          aria-pressed={changedOnly}
          onClick={onChangedOnly}
          className={cn(
            "mb-2 shrink-0 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] leading-4",
            changedOnly ? "bg-selected text-ink" : "text-ink-secondary hover:bg-ink/[0.05] hover:text-ink",
          )}
        >
          {t("settings.changedOnly")}
        </button>
      )}
      {sections.length === 0 && !pagesHit && (
        <div className="px-2.5 py-4 text-[12.5px] leading-relaxed text-ink-secondary">{t("settings.noMatch", { query: q })}</div>
      )}
      {sections.map(({ id, labelKey, icon: Icon }) => (
        <div key={id} className="flex min-w-0 shrink-0 flex-col">
          <button
            type="button"
            onClick={() => onSelect(id)}
            aria-current={section === id ? "page" : undefined}
            data-settings-nav-row={id}
            className={cn(
              // the reference's row: 36px, an 18px glyph 11px in, its label 10px after
              "flex min-h-9 items-center gap-2.5 rounded-xl px-[11px] py-2 text-left text-[14.5px] leading-5 text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70 motion-reduce:transition-none",
              // JC 2026-11-07: the hover is a barely visible ink wash beside the selected fill
              section === id ? "bg-selected" : "hover:bg-ink/[0.05]",
            )}
          >
            <Icon size={18} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
            <SettingsDot section={id} trailing />{t(labelKey)}
          </button>
          {section === id && (q || changedOnly) && searchLabels.length > 0 && (
            <ul data-settings-search-hits="" className="mb-0.5 flex flex-col">
              {searchLabels.map((label) => (
                <li key={label}>
                  <button type="button" onClick={() => onSearchLabel(label)}
                    className="w-full truncate rounded-md py-0.5 pl-[39px] pr-2 text-left text-[12px] leading-4 text-ink-secondary hover:bg-hover hover:text-ink">
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {pagesHit && (
        <button type="button" data-settings-pages-hit="" onClick={onPagesHit}
          className="mt-2 flex items-center gap-2.5 rounded-xl px-[11px] py-[7px] text-left text-[13px] leading-[18px] text-ink hover:bg-hover">
          <FileText size={15} strokeWidth={1.5} className="shrink-0" />
          <span className="min-w-0"><span className="block truncate">{t("settings.section.pages")}</span><span className="block truncate text-[12px] text-ink-secondary">{t("connectApps.title")}</span></span>
        </button>
      )}
      {(consoleUrl || inviteUrl) && (
        <div className="mt-auto flex shrink-0 flex-col gap-1.5 pt-3">
          {consoleUrl && (
            <a href={consoleUrl} target="_blank" rel="noreferrer" data-settings-console-link=""
              className="flex items-center gap-[9px] rounded-lg px-[11px] py-[7px] text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.05] hover:text-ink motion-reduce:transition-none">
              <span className="min-w-0 truncate">{t("settings.consoleLink")}</span>
              <ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
            </a>
          )}
          {inviteUrl && (
            <a href={inviteUrl} target="_blank" rel="noreferrer" data-settings-invite=""
              className="flex min-h-9 w-full items-center justify-center gap-2 rounded-full bg-ink/[0.06] px-3 py-2 text-[14.5px] leading-5 text-ink transition-colors hover:bg-ink/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none">
              <UsersRound size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 truncate">{t("settings.inviteTeammates")}</span>
            </a>
          )}
        </div>
      )}
    </nav>
  );
}
