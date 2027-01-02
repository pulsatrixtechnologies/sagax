// Connect Apps (#2104, the reference's look; #4453 kinds; [M-20261207-078]
// one list). The window is one scrolling list: Connectors, Plugins and
// Skills, each under its section title. "N connected" filters that list.
// The catalog (what used to be Discover) opens from "+ Add". Bot templates,
// Published pages and Sources stay under the title bar's "...". A page
// opened from a view takes the whole pane under its own bar. The shared
// row parts (pills, section titles, PluginRow) live here too.
import { cloneElement, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ArrowUpDown, ArrowUpRight, BadgeCheck, Bot, Check, ChevronDown, ChevronLeft, FileText, Library, ListFilter, MoreHorizontal, RefreshCw } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import {
  CATEGORY_ORDER,
  MAIN_CATEGORIES,
  MORE_CATEGORIES,
  type PluginFilter,
  type PluginItem,
  type PluginSection,
  type PluginTypeFilter,
} from "@/lib/plugins-model";
import { type ConnectAppsKind } from "@/lib/capability-kinds";
import { AnchoredMenu, useAnchoredDismiss } from "../AnchoredMenu";
import { MENU_ROW, MENU_ROW_ACTIVE, MENU_SURFACE } from "@/components/menu-look";
import { BackButton } from "../Breadcrumb";
import { usePluginsAsPage } from "./plugins-page";
import { ConnectedMark, PluginIcon, PluginStatusLabel } from "./PluginParts";
import { APP_NAME, APP_ROW, APP_SUB, APP_TILE, ConnectedStack, ConnectedTag, TeamBadge, onGridArrows } from "./CatalogParts";

export { ConnectedMark };
import { CARD_BOX, CARD_FRAME, CARD_GRID, CARD_ICON, PLUGINS, pluginChipClass } from "./plugins-style";

/** The pills: All, then each category in the section order (only those with
 * a row, and the chosen one). Kinds and sources are not pills. */
export const MAIN_CHIPS: PluginFilter[] = ["all"];
export const CATEGORY_CHIPS: PluginFilter[] = [...CATEGORY_ORDER];
export const TYPE_FILTERS: PluginTypeFilter[] = ["any", "apps", "mcp", "skills"];

const MAIN_CATEGORY_SET = new Set<string>(MAIN_CATEGORIES);
const MORE_CATEGORY_SET = new Set<string>(MORE_CATEGORIES);

/** The pills on the row: All, then the main categories that have a row. */
export function categoryPills(items: readonly Pick<PluginItem, "category">[], filter: PluginFilter): PluginFilter[] {
  const present = new Set<string>(items.map((item) => item.category));
  return [...MAIN_CHIPS, ...CATEGORY_CHIPS.filter((chip) => MAIN_CATEGORY_SET.has(chip) && (present.has(chip) || chip === filter))];
}

/** Categories that sit in the More menu: the ones with a row, or the one
 * that is already chosen. */
export function moreCategoryPills(items: readonly Pick<PluginItem, "category">[], filter: PluginFilter): PluginFilter[] {
  const present = new Set<string>(items.map((item) => item.category));
  return CATEGORY_CHIPS.filter((chip) => MORE_CATEGORY_SET.has(chip) && (present.has(chip) || chip === filter));
}

/** Every category the filter lists: All, then the ones with a row (and the
 * chosen one), main first. */
export function filterChips(items: readonly Pick<PluginItem, "category">[], filter: PluginFilter): PluginFilter[] {
  return [...categoryPills(items, filter), ...moreCategoryPills(items, filter)];
}

const FILTER_KEY: Record<string, LocaleKey> = {
  all: "connectApps.filter.all",
  productivity: "connectApps.filter.productivity",
  communication: "connectApps.filter.communication",
  design: "connectApps.filter.design",
  code: "connectApps.filter.code",
  passwords: "connectApps.filter.passwords",
  data: "connectApps.filter.data",
  sales: "connectApps.filter.sales",
  finance: "connectApps.filter.finance",
  marketing: "connectApps.filter.marketing",
  research: "connectApps.filter.research",
  support: "connectApps.filter.support",
  other: "connectApps.filter.other",
  any: "connectApps.type.any",
  apps: "connectApps.filter.apps",
  mcp: "connectApps.filter.mcp",
  skills: "connectApps.filter.skills",
  recommended: "connectApps.section.recommended",
};

const SECTION_KEY: Record<string, LocaleKey> = {
  ...FILTER_KEY,
  needed: "connectApps.section.needed",
  results: "connectApps.section.results",
  other: "connectApps.section.other",
  mcp: "connectApps.section.mcp",
};

/** A chip's, type's or section's label. A marketplace source is shown by name. */
export function filterLabel(filter: string, sourceLabel?: (source: string) => string): string {
  if (filter.startsWith("source:")) {
    const source = filter.slice("source:".length);
    return sourceLabel?.(source) ?? source;
  }
  return t(FILTER_KEY[filter] ?? "connectApps.filter.other");
}

export function sectionTitle(section: Pick<PluginSection, "id">, sourceLabel?: (source: string) => string): string {
  if (section.id.startsWith("source:")) return filterLabel(section.id, sourceLabel);
  return t(SECTION_KEY[section.id] ?? "connectApps.section.other");
}

export type ConnectAppsTab = "installed" | "discover" | "bots" | "pages" | "sources";

/** A link or shortcut that used to open the Providers tab (2026-10-29: the
 * tab is gone, its rows sit in Installed under their own "Providers"
 * section). The name stays valid in links; it opens Installed on that section. */
export function isProvidersLink(value: string | null | undefined): boolean {
  return value === "providers" || value === "accounts";
}

/** The tab an older name or link points at: "accounts" (My accounts) and
 * "providers" lead to "installed" (see isProvidersLink), Browse Bots' names
 * to "bots"; anything unknown is not a tab. */
export function normalizeConnectAppsTab(value: string | null | undefined): ConnectAppsTab | null {
  // [M-20261211-003] "manage" is the manage page (the tab "installed")
  if (isProvidersLink(value) || value === "manage") return "installed";
  if (value === "browseBots" || value === "browse-bots" || value === "botCatalog" || value === "templates") return "bots";
  return value === "installed" || value === "discover" || value === "bots" || value === "pages" || value === "sources" ? value : null;
}
/** Plugins (#2104, 2026-11-05, JC's review): five visible tabs, Installed
 * first (what a person has), Discover (the catalog), Bots (Browse Bots),
 * Pages (the published pages) and Sources (where plugins come from), as the
 * Grok Bot reference lays them out (docs/design 2.8). A deep link selects
 * its tab; the tab row never hides. The window has no scope control
 * (#4453, 2026-11-16): each item says where it is on. The one search covers
 * every tab. */
export const CONNECT_APPS_TABS: readonly ConnectAppsTab[] = ["installed", "discover", "bots", "pages", "sources"];
export const SCOPELESS_TABS: readonly ConnectAppsTab[] = ["bots", "pages"];

const TAB_KEY = {
  installed: "connectApps.view.yours",
  discover: "connectApps.manage.tab.discover",
  bots: "connectApps.manage.tab.bots",
  pages: "connectApps.manage.tab.pages",
  sources: "connectApps.manage.tab.sources",
} as const satisfies Record<ConnectAppsTab, LocaleKey>;

/** A tab's name, for the tab itself and the back row of a page opened from it. */
export function connectAppsTabLabel(tab: ConnectAppsTab): string {
  return t(TAB_KEY[tab]);
}


/** The filter and sort buttons live inside the search field at its right end:
 * quiet icon buttons with no round background of their own. */
const FIELD_ICON_BUTTON = "relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-ink-tertiary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong motion-reduce:transition-none";

export interface ConnectAppsViewProps {
  tab: ConnectAppsTab;
  onTab: (tab: ConnectAppsTab) => void;
  /** Leave the Connect apps view (content frame back). */
  onBack?: () => void;
  /** views with something to show (Sources only when a source is reachable):
   * the "..." of the title bar opens the ones past Yours and Discover */
  tabs?: readonly ConnectAppsTab[];
  /** #4453: the kind shown (Skills, Connectors, Plugins) and its tabs */
  kind?: ConnectAppsKind;
  onKind?: (kind: ConnectAppsKind) => void;
  /** what the person has of each kind in the chosen scope, on its tab */
  kindCounts?: Partial<Record<ConnectAppsKind, number>>;
  /** where "< Connect Apps" of Bots, Pages and Sources leads: the view the
   * person came from */
  home?: "installed" | "discover";
  /** the bot the window was opened from: the title carries its name */
  botName?: string;
  /** the filter button inside the search (legacy); preferred: categoryPills */
  filterControl?: ReactNode;
  /** #5988: All / categories / More under the search (the reference's chip row) */
  categoryPills?: {
    chips: readonly PluginFilter[];
    more: readonly PluginFilter[];
    filter: PluginFilter;
    onPick: (filter: PluginFilter) => void;
    label: (chip: PluginFilter) => string;
    /** [M-20261211-003] the Mac chip after All (the Mac's own apps); pressed, no category is */
    extra?: { id: string; label: string; active: boolean; onPick: () => void };
  };
  /** the sort button, after the filter */
  sortControl?: ReactNode;
  /** "N updates" before Add: one press updates everything (#4504) */
  updateControl?: ReactNode;
  /** what the scope does here, over the list */
  scopeNote?: ReactNode;
  /** the one "+ Add" menu, beside the search */
  manageActions?: ReactNode;
  /** a page opened from a view (a plugin's detail, a skill): the whole pane */
  page?: ReactNode;
  /** the one search (ConnectAppsSearch), full width under the title (#5988) */
  search?: ReactNode;
  /** what the search found: in place of the list */
  results?: ReactNode;
  /** notices over the open view */
  notices?: ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
  installed?: ReactNode;
  discover?: ReactNode;
  /** Browse Bots: a pane with its own pages and scroll */
  bots?: ReactNode;
  pages?: ReactNode;
  sources?: ReactNode;
  /** #5988: title's "N connected" with up to four icons. [M-20261207-078] a
   * toggle: pressed, the list shows only what is connected and active. */
  connected?: { count: number; icons: readonly PluginItem[] };
  connectedOnly?: boolean;
  onToggleConnected?: () => void;
}

const BIG_TITLE_KEY = {
  installed: "connectApps.title",
  discover: "connectApps.manage.tab.discover",
  bots: "connectApps.botTemplates",
  pages: "settings.section.pages",
  sources: "connectApps.manage.tab.sources",
} as const satisfies Record<ConnectAppsTab, LocaleKey>;

const KIND_KEY = {
  skills: "connectApps.kind.skills",
  connectors: "connectApps.kind.connectors",
  plugins: "connectApps.kind.plugins",
} as const satisfies Record<ConnectAppsKind, LocaleKey>;

/** A kind's name, on its tab and in a search's "in Skills". */
export function connectAppsKindLabel(kind: ConnectAppsKind): string {
  return t(KIND_KEY[kind]);
}

/** The views under the title bar's "...": Bot templates, Published pages,
 * Sources (#4453: they are none of the three kinds; one home each). */
const MORE_VIEWS: ReadonlyArray<{ id: Extract<ConnectAppsTab, "bots" | "pages" | "sources">; key: LocaleKey; icon: ReactNode }> = [
  { id: "bots", key: "connectApps.botTemplates", icon: <Bot size={14} aria-hidden="true" /> },
  { id: "pages", key: "settings.section.pages", icon: <FileText size={14} aria-hidden="true" /> },
  { id: "sources", key: "connectApps.manage.tab.sources", icon: <Library size={14} aria-hidden="true" /> },
];

/** Connect Apps ([M-20261207-078]): the title, "N connected" (a toggle) and
 * "..." (Published pages, Sources); the one search, Bot templates and the
 * one "+ Add"; then one list of every kind. The catalog, Bots, Pages and
 * Sources open alone under "< Connections". A page (a plugin, a skill, a
 * custom connector) takes the whole pane under its own bar. */
export function ConnectAppsView(props: ConnectAppsViewProps) {
  // under the name its place has in the Claude layout's column (#10941)
  const asPage = usePluginsAsPage();
  const { tab, onTab, onBack, tabs = CONNECT_APPS_TABS, kind = "connectors", home = "discover", scopeNote, manageActions, search, results, page, notices, refreshing, onRefresh, botName, sortControl, updateControl, connected, connectedOnly = false, onToggleConnected } = props;
  const shown = tabs.includes(tab) ? tab : tabs.includes("discover") ? "discover" : tabs[0] ?? "discover";
  const [stuck, setStuck] = useState(false);
  // each view opens at its top: the hairline of a scrolled list goes with it
  useEffect(() => setStuck(false), [shown, kind]);

  if (page !== undefined && !results) {
    return (
      <div className="flex min-h-0 flex-1 flex-col motion-safe:animate-card-fade-in" data-plugins-main={shown} data-plugins-manage={shown} data-plugins-subpage="">
        <h2 id="plugins-title" className="sr-only">{t("connectApps.title")}</h2>
        {notices}
        {page}
      </div>
    );
  }

  // [M-20261211-003] the reference's two views: the catalog (where the
  // window opens: title, "N connected ›", the search that stays on top when
  // the page scrolls, the category chips, then the sections) and the manage
  // page ("‹ Connections", "Manage plugins and skills", what is installed).
  if (shown === "discover") {
    const moreViews = MORE_VIEWS.filter((view) => tabs.includes(view.id));
    // the sort sits inside the search field, at its right end
    const controls = sortControl ? (
      <span className="ml-auto flex shrink-0 items-center gap-0.5 border-l border-ink/10 pl-1" data-plugins-search-controls="">
        {sortControl}
      </span>
    ) : null;
    const cloned = Boolean(search && isValidElement(search) && typeof search.type !== "string");
    const field = cloned
      ? cloneElement(search as ReactElement<{ trailing?: ReactNode }>, { trailing: controls })
      : <>{search}{controls}</>;
    const connectedCount = connected?.count ?? 0;
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-plugins-main={shown} data-plugins-kind={kind}>
        <div
          className="min-h-0 flex-1 overflow-y-auto outline-none"
          onScroll={(event) => setStuck(event.currentTarget.scrollTop > 56)}
          onKeyDown={onGridArrows}
          tabIndex={-1}
          data-plugins-list=""
          data-plugins-manage={shown}
          data-plugins-results={results ? "" : undefined}
        >
          <header className={cn(PLUGINS.gutter, "flex min-h-8 flex-wrap items-center gap-2 pr-14 pt-[58px]")} data-plugins-head="" data-plugins-title-row="">
            {onBack && <BackButton onBack={onBack} data={{ "data-apps-back": "" }} />}
            <h2 id="plugins-title" className={cn(PLUGINS.title, "min-w-0 flex-auto break-words")}>
              {botName ? t("connectApps.titleForBot", { name: botName }) : t(asPage ? "sidebar.places.plugins" : "connectApps.title")}
            </h2>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <ConnectedStack count={connectedCount} icons={connected?.icons ?? []} onOpen={() => onTab("installed")} />
              <MoreViewsMenu views={moreViews.filter((view) => view.id !== "bots")} onPick={onTab} onRefresh={onRefresh} refreshing={refreshing} />
            </div>
          </header>
          {/* the search row stays on top of the scrolled catalog, beside the window's X */}
          <div
            className={cn(PLUGINS.gutter, "sticky top-0 z-10 border-b border-transparent bg-inset pb-3 pr-14 pt-[14px] sm:pr-14", stuck && "border-hairline-weak")}
            data-plugins-search-row=""
            data-plugins-stuck={stuck ? "" : undefined}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-[12rem]" data-plugins-search-slot="">{field}</div>
              {tabs.includes("bots") && (
                <button type="button" data-plugins-bot-templates="" onClick={() => onTab("bots")} className={cn(PLUGINS.textLink, "h-9 shrink-0")}>
                  <span className="flex size-5 items-center justify-center rounded-full bg-ink text-app" aria-hidden="true"><Bot size={12} /></span>
                  {t("connectApps.botTemplates")}
                  <ArrowUpRight size={14} className="text-ink-tertiary" aria-hidden="true" />
                </button>
              )}
              {updateControl}
              {manageActions}
            </div>
          </div>
          <div className={cn(PLUGINS.gutter, "pb-8")}>
            {!results && props.categoryPills && <CategoryPills {...props.categoryPills} />}
            {scopeNote}
            {notices}
            <div>{results ?? props.discover}</div>
          </div>
        </div>
      </div>
    );
  }

  if (shown === "installed") {
    return (
      <div className="flex min-h-0 flex-1 flex-col motion-safe:animate-card-fade-in" data-plugins-main={shown} data-plugins-kind={kind}>
        <div className={cn("flex h-[52px] shrink-0 items-center px-3 pr-14", asPage && "max-drawer:pl-13")} data-plugins-manage-bar="">
          <button type="button" onClick={() => onTab("discover")} data-plugins-home="" data-breadcrumb-back=""
            className="-ml-0.5 flex h-8 items-center gap-1 rounded-full pl-1 pr-2.5 text-[14px] text-ink-secondary hover:bg-hover hover:text-ink">
            <ChevronLeft size={18} aria-hidden="true" />
            {t("connectApps.title")}
          </button>
        </div>
        <div
          className={cn("min-h-0 flex-1 overflow-y-auto border-t border-transparent outline-none", stuck && "border-hairline-weak")}
          onScroll={(event) => setStuck(event.currentTarget.scrollTop > 4)}
          onKeyDown={onGridArrows}
          tabIndex={-1}
          data-plugins-list=""
          data-plugins-manage={shown}
          data-plugins-stuck={stuck ? "" : undefined}
        >
          <div className={cn(PLUGINS.gutter, "pb-8")}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2 pb-2 pt-4" data-plugins-title-row="">
              <h2 id="plugins-title" className={cn(PLUGINS.bigTitle, "min-w-0 flex-1")}>
                {botName ? t("connectApps.titleForBot", { name: botName }) : t("connectApps.manage.heading")}
              </h2>
              {onToggleConnected && (
                <button type="button" data-plugins-connected-only="" aria-pressed={connectedOnly} onClick={onToggleConnected}
                  className={cn("inline-flex h-7 shrink-0 items-center rounded-full px-3 text-[13px] transition-colors motion-reduce:transition-none", connectedOnly ? "bg-ink text-app" : "bg-ink/[0.06] text-ink-secondary hover:bg-ink/10 hover:text-ink")}>
                  {t("connectApps.manage.connectedOnly")}
                </button>
              )}
              {sortControl}
              {updateControl}
            </div>
            {scopeNote}
            {notices}
            <div>{props.installed}</div>
          </div>
        </div>
      </div>
    );
  }

  const backBar = (
    <div className="flex h-12 shrink-0 items-center px-3 pr-14" data-plugins-manage-bar>
      <button
        type="button"
        onClick={() => onTab(home)}
        className="-ml-0.5 flex h-8 items-center gap-1 rounded-full pl-1 pr-2.5 text-[13px] text-ink hover:bg-hover"
        data-plugins-home=""
        data-breadcrumb-back=""
      >
        <ChevronLeft size={18} aria-hidden="true" />
        {t("connectApps.title")}
      </button>
    </div>
  );
  if (shown === "bots") {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-plugins-main="bots" data-plugins-manage="bots">
        <h2 id="plugins-title" className="sr-only">{t(BIG_TITLE_KEY.bots)}</h2>
        {backBar}
        {notices}
        <div className="flex min-h-0 flex-1 flex-col">{props.bots}</div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-plugins-main={shown}>
      {backBar}
      {/* The title and its pills stay put under the back bar: only the list
          scrolls, under a hairline once it moves (#2948: the title and the
          pills slid under "< Plugins" and were cut). */}
      <div
        className={cn(PLUGINS.gutter, "shrink-0 border-b border-transparent pb-3 pt-3", stuck && "border-hairline-weak")}
        data-plugins-title-row=""
        data-plugins-stuck={stuck ? "" : undefined}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
          <h2 id="plugins-title" className={cn(PLUGINS.bigTitle, "min-w-0 flex-1")}>{t(BIG_TITLE_KEY[shown])}</h2>
          {shown !== "pages" && (
            <button type="button" onClick={onRefresh} disabled={refreshing} className={cn(PLUGINS.quietPill, "w-7 px-0")} aria-label={t("connectors.refreshTitle")} title={t("connectors.refreshTitle")}>
              <RefreshCw size={13} className={cn(refreshing && "animate-spin")} />
            </button>
          )}
        </div>
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto outline-none"
        onScroll={(event) => setStuck(event.currentTarget.scrollTop > 4)}
        tabIndex={-1}
        data-plugins-list=""
        data-plugins-manage={shown}
      >
        <div className={cn(PLUGINS.gutter, "pb-8")}>
          {shown !== "pages" && scopeNote}
          {notices}
          <div className="mt-3">
            {shown === "pages" && props.pages}
            {shown === "sources" && props.sources}
          </div>
        </div>
      </div>
    </div>
  );
}

/** #5988: All + main categories + More (the reference's chip row). */
export function CategoryPills({ chips, more, filter: chosen, onPick, label, extra }: {
  chips: readonly PluginFilter[];
  more: readonly PluginFilter[];
  filter: PluginFilter;
  onPick: (filter: PluginFilter) => void;
  label: (chip: PluginFilter) => string;
  extra?: { id: string; label: string; active: boolean; onPick: () => void };
}) {
  // the Mac chip pressed: no category is
  const filter = extra?.active ? null : chosen;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useAnchoredDismiss(open, ref, menuRef, () => setOpen(false));
  const moreActive = filter !== null && more.includes(filter);
  if (chips.length <= 1 && more.length === 0 && !extra) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 pb-1" role="toolbar" aria-label={t("connectApps.filter.category")} data-plugins-chips="">
      {chips.map((chip, index) => (
        <span key={chip} className="contents">
          <button
            type="button"
            aria-pressed={filter === chip}
            data-plugins-chip={chip}
            onClick={() => onPick(chip)}
            className={pluginChipClass(filter === chip)}
          >
            {label(chip)}
          </button>
          {index === 0 && extra && (
            <button type="button" aria-pressed={extra.active} data-plugins-chip={extra.id} onClick={extra.onPick} className={pluginChipClass(extra.active)}>
              {extra.label}
            </button>
          )}
        </span>
      ))}
      {more.length > 0 && (
        <div ref={ref} className="relative shrink-0" data-plugins-more-chips="">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-pressed={moreActive}
            data-plugins-more-chips-button=""
            onClick={() => setOpen((value) => !value)}
            className={cn(pluginChipClass(moreActive), "gap-1")}
          >
            {moreActive && filter !== null ? label(filter) : t("apps.more")}
            <ChevronDown size={13} aria-hidden="true" className={cn("opacity-70 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          {open && (
            <AnchoredMenu anchor={ref} menuRef={menuRef} role="menu" aria-label={t("apps.more")} className={cn(MENU_SURFACE, "min-w-48")}>
              {more.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  role="menuitemradio"
                  aria-checked={filter === chip}
                  data-plugins-chip={chip}
                  onClick={() => { setOpen(false); onPick(chip); }}
                  className={filter === chip ? MENU_ROW_ACTIVE : MENU_ROW}
                >
                  <span className="min-w-0 flex-1 truncate">{label(chip)}</span>
                  {filter === chip && <Check size={14} className="shrink-0" aria-hidden="true" />}
                </button>
              ))}
            </AnchoredMenu>
          )}
        </div>
      )}
    </div>
  );
}

/** The filter button of the one control row, Discover only (#4453): the
 * categories (All, Productivity, ...) live in its menu when the chip row is
 * not shown. The chosen category shows on the button. */
export function DiscoverFilter({ chips, filter, onPick, label }: { chips: readonly PluginFilter[]; filter: PluginFilter; onPick: (filter: PluginFilter) => void; label: (chip: PluginFilter) => string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useAnchoredDismiss(open, ref, menuRef, () => setOpen(false));
  if (chips.length <= 1) return null;
  return (
    <div ref={ref} className="relative shrink-0" data-plugins-filter="">
      <button type="button" aria-haspopup="menu" aria-expanded={open} data-plugins-filter-button="" onClick={() => setOpen((value) => !value)}
        aria-label={filter === "all" ? t("connectApps.filter.button") : `${t("connectApps.filter.button")}: ${label(filter)}`}
        title={filter === "all" ? t("connectApps.filter.button") : label(filter)}
        className={cn(FIELD_ICON_BUTTON, filter !== "all" && "text-ink")}>
        <ListFilter size={15} aria-hidden="true" />
        {filter !== "all" && <span data-plugins-active-dot="" className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" aria-hidden="true" />}
      </button>
      {open && (
        <AnchoredMenu anchor={ref} menuRef={menuRef} role="menu" aria-label={t("connectApps.filtersAria")} className={cn(MENU_SURFACE, "min-w-48")}>
          {chips.map((chip) => (
            <button key={chip} type="button" role="menuitemradio" aria-checked={filter === chip} data-plugins-chip={chip}
              onClick={() => { setOpen(false); onPick(chip); }} className={filter === chip ? MENU_ROW_ACTIVE : MENU_ROW}>
              <span className="min-w-0 flex-1 truncate">{label(chip)}</span>
              {filter === chip && <Check size={14} className="shrink-0" aria-hidden="true" />}
            </button>
          ))}
        </AnchoredMenu>
      )}
    </div>
  );
}

/** The "N updates" pill before Add: it says how many items have an update and
 * updates all of them; none, nothing is drawn. */
export function UpdateAllPill({ count, running, onUpdateAll }: { count: number; running: boolean; onUpdateAll: () => void }) {
  if (count <= 0 && !running) return null;
  const label = count === 1 ? t("connectApps.updates.one") : t("connectApps.updates.many", { count });
  // compact: the refresh icon and the count; the words are the tooltip and the accessible name
  return (
    <button type="button" data-plugins-update-all={running ? "running" : ""} disabled={running} onClick={onUpdateAll}
      aria-label={`${t("connectApps.updates.all")}: ${label}`} title={`${t("connectApps.updates.all")}: ${label}`}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-accent/15 px-2.5 text-[13px] leading-[18px] tabular-nums text-accent-text transition-colors hover:bg-accent/25 disabled:opacity-70 motion-reduce:transition-none">
      <RefreshCw size={13} className={cn(running && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
      {running ? null : <span data-update-count="">{count}</span>}
    </button>
  );
}

/** How a list is ordered: the lists' own order, by name, or what is on first. */
export type ConnectAppsSort = "default" | "name" | "on" | "update";

/** The sort icon button of the control row (two opposed arrows): only the
 * keys that have data here (name everywhere; "on first" on Yours). */
export function SortControl({ sort, onSort, options }: { sort: ConnectAppsSort; onSort: (sort: ConnectAppsSort) => void; options: readonly ConnectAppsSort[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useAnchoredDismiss(open, ref, menuRef, () => setOpen(false));
  const LABEL: Record<ConnectAppsSort, LocaleKey> = { default: "connectApps.sort.default", name: "connectApps.sort.name", on: "connectApps.sort.on", update: "connectApps.sort.update" };
  return (
    <div ref={ref} className="relative shrink-0" data-plugins-sort="">
      <button type="button" aria-haspopup="menu" aria-expanded={open} data-plugins-sort-button="" onClick={() => setOpen((value) => !value)}
        aria-label={t("connectApps.sort.button")} title={t("connectApps.sort.button")}
        className={cn(FIELD_ICON_BUTTON, sort !== "default" && "text-ink")}>
        <ArrowUpDown size={15} aria-hidden="true" />
        {sort !== "default" && <span data-plugins-active-dot="" className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" aria-hidden="true" />}
      </button>
      {open && (
        <AnchoredMenu anchor={ref} menuRef={menuRef} role="menu" aria-label={t("connectApps.sort.button")} className={cn(MENU_SURFACE, "min-w-48")}>
          {options.map((option) => (
            <button key={option} type="button" role="menuitemradio" aria-checked={sort === option} data-plugins-sort-option={option}
              onClick={() => { setOpen(false); onSort(option); }} className={sort === option ? MENU_ROW_ACTIVE : MENU_ROW}>
              <span className="min-w-0 flex-1 truncate">{t(LABEL[option])}</span>
              {sort === option && <Check size={14} className="shrink-0" aria-hidden="true" />}
            </button>
          ))}
        </AnchoredMenu>
      )}
    </div>
  );
}

/** Rows in the chosen order; "default" leaves the list's own. Stable. */
export function sortRows<T>(rows: readonly T[], sort: ConnectAppsSort, nameOf: (row: T) => string, onOf: (row: T) => boolean, updateOf?: (row: T) => boolean): T[] {
  if (sort === "update" && updateOf) return [...rows].sort((a, b) => Number(updateOf(b)) - Number(updateOf(a)));
  if (sort === "name") return [...rows].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  if (sort === "on") return [...rows].sort((a, b) => Number(onOf(b)) - Number(onOf(a)));
  return [...rows];
}

/** The title bar's "..." (#4453, #5988): Refresh, Pages, Sources.
 * Kinds and Yours/Discover stay on the quiet row only (said once; the old
 * menu listed every kind with the same Puzzle icon — removed, not duplicated). */
function MoreViewsMenu({ views, onPick, onRefresh, refreshing }: {
  views: ReadonlyArray<{ id: ConnectAppsTab; key: LocaleKey; icon: ReactNode }>;
  onPick: (tab: ConnectAppsTab) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useAnchoredDismiss(open, ref, menuRef, () => setOpen(false));
  return (
    <div ref={ref} className="relative shrink-0" data-plugins-more="">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={t("connectApps.more.aria")} title={t("connectApps.more.aria")}
        onClick={() => setOpen((value) => !value)} className="ui-icon-button" data-plugins-more-button="">
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open && (
        <AnchoredMenu anchor={ref} menuRef={menuRef} role="menu" className={cn(MENU_SURFACE, "min-w-48")}>
          <button type="button" role="menuitem" data-plugins-refresh="" disabled={refreshing}
            onClick={() => { setOpen(false); onRefresh(); }} className={MENU_ROW}>
            <RefreshCw size={14} aria-hidden="true" className={cn(refreshing && "animate-spin")} />
            {t("connectApps.refresh")}
          </button>
          {views.map((entry) => (
            <button key={entry.id} type="button" role="menuitem" data-plugins-view-link={entry.id}
              onClick={() => { setOpen(false); onPick(entry.id); }} className={MENU_ROW}>
              {entry.icon}
              {t(entry.key)}
            </button>
          ))}
        </AnchoredMenu>
      )}
    </div>
  );
}

export { CARD_BOX, CARD_FRAME, CARD_GRID, CARD_ICON };
export { CardTrail } from "./ItemTrailer";

/** A group's heading ([M-20261211-003], the reference's): the title, its
 * count as a quiet grey number after it (as the reference's "Skills 27"),
 * and at the right the group's link ("View all", "Manage on ..."); one
 * component for the catalog and the manage page. */
export function SectionHead({ title, id, count, onViewAll, link }: { title: string; id?: string; /** the count, a grey number after the title */ count?: number; onViewAll?: () => void; link?: { label: string; onClick: () => void; manage: string } }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-baseline gap-2">
        <h3 className={PLUGINS.groupTitle}>{title}</h3>
        {count !== undefined && count > 0 && <span className="text-[14px] leading-6 tabular-nums text-ink-tertiary" data-section-count={count}>{count}</span>}
      </div>
      {link && (
        <button type="button" data-harness-manage={link.manage} className={PLUGINS.groupLink} onClick={link.onClick}>
          {link.label}
        </button>
      )}
      {!link && onViewAll && (
        <button type="button" data-plugins-view-all={id ?? ""} className={PLUGINS.groupLink} onClick={onViewAll}>
          {t("connectApps.viewAll")}
        </button>
      )}
    </div>
  );
}

/** A catalog row ([M-20261211-003], the reference's): the large rounded
 * tile, the name (a reviewed mark when it comes from the reviewed catalog,
 * the Team badge when the person's organization gives it), one grey line cut
 * with an ellipsis, and at the right its action, or "✓ Connected" when it is
 * there. Where it comes from and "No sign-in" stay in the row's tooltip. */
export function DiscoverCard({ item, onOpen, action, from, sub, openable = false, team = false }: { item: PluginItem; onOpen: (item: PluginItem) => void; action: ReactNode; /** where it comes from, in words */ from?: string; sub?: string; /** the row opens its page though it is not installed (a bundle) */ openable?: boolean; /** the organization gives it: the Team badge */ team?: boolean }) {
  const opens = item.installed || openable;
  const reviewed = item.source === "catalog";
  const chip = !item.installed && item.action === "add" && (item.kind === "featured" || item.kind === "mcp" || item.kind === "app") ? t("connectApps.card.noSignIn") : null;
  const line = sub ?? item.description;
  const tooltip = [line, from, chip].filter(Boolean).join(" · ");
  return (
    <div data-plugin-row={item.key} data-discover-card="" className={APP_ROW}>
      <button type="button" disabled={!opens} onClick={() => onOpen(item)} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left disabled:cursor-default"
        aria-label={opens ? t("connectApps.openAria", { name: item.name }) : undefined} title={tooltip || undefined}>
        <PluginIcon item={item} className={APP_TILE} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={APP_NAME}>{item.name}</span>
            {reviewed && <BadgeCheck size={13} className="shrink-0 text-accent-text" aria-label={t("connectApps.card.verified")} data-card-verified="" />}
            {team && <TeamBadge />}
            {chip && <span className="sr-only" data-card-chip="">{chip}</span>}
          </span>
          <span className={APP_SUB}>{line}</span>
          {from && <span className="sr-only" data-card-meta="">{from}</span>}
        </span>
      </button>
      <div className="shrink-0" data-card-action="">
        {item.installed && !action ? (
          item.justAdded ? <span data-card-added=""><ConnectedTag label={t("connectApps.card.added")} status="added" /></span>
            : <span data-card-installed=""><ConnectedTag /></span>
        ) : action}
      </div>
    </div>
  );
}

/** One row: icon, name, one line, and Connect or the status. An installed
 * row opens its page. `sub` says another line than the description (a
 * recommendation's why); the description stays in the line's tooltip. */
export function PluginRow({ item, onOpen, action, below, meta, sub }: { item: PluginItem; onOpen: (item: PluginItem) => void; action: ReactNode; below?: ReactNode; meta?: ReactNode; sub?: string }) {
  const opens = item.installed;
  return (
    <div data-plugin-row={item.key} className="py-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!opens}
          onClick={() => onOpen(item)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left disabled:cursor-default"
          aria-label={opens ? t("connectApps.openAria", { name: item.name }) : undefined}
        >
          <PluginIcon item={item} className="size-10 rounded-[10px]" />
          <span className="min-w-0 flex-1">
            <span className={PLUGINS.rowName}>{item.name}</span>
            <span className={PLUGINS.rowSub} title={item.description}>
              {meta && <span className="mr-1.5 inline-flex align-middle">{meta}</span>}
              {sub ?? item.description}
            </span>
          </span>
        </button>
        {action ?? (item.installed ? (item.status === "connected" ? <ConnectedMark /> : <PluginStatusLabel status={item.status} className="text-[12px] font-normal" />) : null)}
      </div>
      {below}
    </div>
  );
}
