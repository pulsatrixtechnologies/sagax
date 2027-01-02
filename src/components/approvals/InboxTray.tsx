// [D-20261212-052] The Inbox, a tray that opens above the bell at the foot of
// the sidebar, over the conversation. Its head is three text tabs (Waiting
// with its count, History, Journal) and quiet controls (Expand, which opens
// the same list on the full page, InboxPage.tsx, #11389; Filters, More
// options, Close); its body stacks what waits on the
// person: the first request open as the conversation's own card, the others
// as rows. Answering one folds it and opens the next; the bell's count goes
// down. It is the app's menu surface, placed by the shared anchored popover
// and moved by the shared menu motion: a closing tray takes no key, no click
// and no focus. The data, who sees what and the routes are the Inbox's own
// (useInboxTrayList.ts); the keys are in useInboxTrayKeys.ts.
import { pageZoom } from "@/lib/popover-placement";
import { Maximize2, MoreHorizontal, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { InboxTab } from "../../../shared/approvals-inbox";
import { AnchoredPopover } from "@/components/AnchoredPopover";
import { useHeldMenuMotion, type MenuMotion } from "@/components/MenuMotion";
import { PillTabCount, PillTabs } from "@/components/PillTabs";
import { useProjectControls } from "@/components/projects/ProjectCreations";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { noteInboxChanged } from "@/lib/approvals-inbox";
import { closeInboxTray, openInboxPage, publishInboxTrayCount, type InboxTrayOpen } from "@/lib/inbox-tray";
import { navigate } from "@/lib/view-transitions";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { ApprovalsHistory } from "./ApprovalsHistory";
import { ApprovalsJournal } from "./ApprovalsJournal";
import { TRAY_ICON_BUTTON } from "./InboxTrayCard";
import { InboxFilterMenu, InboxKeysList, InboxOptionsMenu, JournalFilterMenu, TrayMenu, type InboxTrayMenu, type JournalFilter } from "./InboxTrayMenus";
import { InboxBulkBar, InboxBulkConfirm, InboxTrayWaiting } from "./InboxTrayWaiting";
import { INBOX_BELL, useInboxTrayKeys } from "./useInboxTrayKeys";
import { useReadNotification } from "./useReadNotification";
import { useInboxTrayList, type InboxTrayList } from "./useInboxTrayList";

export const TABS: readonly InboxTab[] = ["pending", "history", "journal"];
export const TAB_LABEL = { pending: "inbox.tray.tab.waiting", history: "approvals.tab.history", journal: "approvals.tab.journal" } as const;
/** The tray's box: 420px wide and at most 640px tall, 10px over its anchor (12px over the bell). */
const TRAY_MAX_HEIGHT = 640;
const TRAY_GAP = 10;
/** What the tray itself opened: a press there is not a press outside it. */
const OWN_SURFACES = "[data-anchored-menu], [data-anchored-popover], [role='dialog'], [role='alertdialog'], [data-tour-card]";

/** The tray opens over the sidebar's foot row when the bell sits in one (its
 * left edge is the sidebar's own gutter), over the bell on the rail, and at
 * the window's bottom left corner when no bell is on screen (a phone's
 * closed drawer). */
function useTrayAnchor(fallback: RefObject<HTMLElement | null>): RefObject<HTMLElement | null> {
  return useMemo(() => ({
    get current() {
      const bell = document.querySelector<HTMLElement>(INBOX_BELL);
      return bell?.closest<HTMLElement>("[data-sidebar-account-row]") ?? bell ?? fallback.current;
    },
  }) as RefObject<HTMLElement | null>, [fallback]);
}

/** Keyboard focus stays in the tray while the person works in it: an
 * answered card leaves with the control that answered it, and the next key
 * must find the tray, not the page behind it. */
export function useKeepFocus(root: RefObject<HTMLElement | null>, active: boolean): void {
  const inside = useRef(false);
  useEffect(() => {
    const node = root.current;
    if (!node || !active) return;
    const onIn = () => { inside.current = true; };
    const onOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && !node.contains(next)) inside.current = false;
    };
    node.addEventListener("focusin", onIn);
    node.addEventListener("focusout", onOut);
    return () => {
      inside.current = false;
      node.removeEventListener("focusin", onIn);
      node.removeEventListener("focusout", onOut);
    };
  }, [root, active]);
  useLayoutEffect(() => {
    if (!active || !inside.current) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body) root.current?.focus({ preventScroll: true });
  });
}

/** The tray hangs over its anchor: when its content grows or folds, its
 * bottom edge stays where it is and its top moves, in the same frame. */
function useBottomAnchored(root: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const hang = () => {
      const below = anchor.current;
      if (!below || node.dataset.side !== "top") return;
      node.style.top = `${Math.round((below.getBoundingClientRect().top - TRAY_GAP) / pageZoom(node) - node.offsetHeight)}px`;
    };
    hang();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(hang) : null;
    watch?.observe(node);
    return () => watch?.disconnect();
  });
}

function TrayHead({ list, menu, onMenu, filterAnchor, optionsAnchor, journalFiltered, onExpand, onClose }: {
  list: InboxTrayList;
  menu: InboxTrayMenu | null;
  onMenu: (menu: InboxTrayMenu) => void;
  filterAnchor: RefObject<HTMLSpanElement | null>;
  optionsAnchor: RefObject<HTMLSpanElement | null>;
  journalFiltered: boolean;
  onExpand: () => void;
  onClose: () => void;
}) {
  const tab = list.filters.tab;
  const filtersLabel = t("triggers.typed.filters");
  const optionsLabel = t("chat.moreMenu.aria");
  const expandLabel = t("screenPanel.expand");
  const closeLabel = t("common.close");
  const expand = useProjectControls("inboxPage", [["expand"]]);
  const filtered = tab === "journal" ? journalFiltered : tab === "pending" && list.filtered;
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-1 pb-[5px] pe-2 ps-[9px] pt-[9px]" data-inbox-tray-head="">
      <PillTabs
        tabs={TABS}
        tab={tab}
        onTab={(next) => list.patch({ tab: next })}
        ariaLabel={t("sidebar.account.inbox")}
        idPrefix="inbox-tray"
        data-approvals-tabs=""
        className="max-w-full shrink-0 flex-nowrap"
        label={(id) => t(TAB_LABEL[id])}
        after={(id) => (id === "pending" && list.pendingCount > 0 ? <PillTabCount count={list.pendingCount} /> : null)}
        tabAttributes={(id) => ({ "data-page-tab": id })}
      />
      {/* one group: with long words on a phone it takes a line of its own, never the tabs' room */}
      <div className="ms-auto flex shrink-0 items-center gap-1">
        <span {...expand.props} className="contents">
          {expand.render((id) => id === "expand" && (
            <button type="button" data-inbox-expand="" aria-label={expandLabel} title={expandLabel} className={TRAY_ICON_BUTTON} onClick={onExpand}>
              <Maximize2 size={16} aria-hidden="true" />
            </button>
          ))}
        </span>
        {/* the History has words to search and nothing to filter: no control that does nothing */}
        {tab !== "history" && (
          <span ref={filterAnchor} className="flex">
            <button type="button" data-inbox-filters="" aria-haspopup="menu" aria-expanded={menu === "filters"} aria-label={filtersLabel} title={filtersLabel}
              className={cn(TRAY_ICON_BUTTON, menu === "filters" && "bg-menu-active text-ink")} onClick={() => onMenu("filters")}>
              <SlidersHorizontal size={17} aria-hidden="true" />
              {filtered && <span data-inbox-filtered="" aria-hidden="true" className="absolute right-px top-px size-2 rounded-full bg-accent" />}
            </button>
          </span>
        )}
        <span ref={optionsAnchor} className="flex">
          <button type="button" data-inbox-options="" aria-haspopup="menu" aria-expanded={menu === "options" || menu === "keys"} aria-label={optionsLabel} title={optionsLabel}
            className={cn(TRAY_ICON_BUTTON, (menu === "options" || menu === "keys") && "bg-menu-active text-ink")} onClick={() => onMenu("options")}>
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
        </span>
        <button type="button" data-approvals-close="" aria-label={closeLabel} title={closeLabel} className={TRAY_ICON_BUTTON} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export function InboxTray({ request, open, motion }: {
  /** what the tray was last asked to show (held while it plays its close) */
  request: InboxTrayOpen;
  open: boolean;
  motion: MenuMotion;
}) {
  const root = useRef<HTMLElement | null>(null);
  const corner = useRef<HTMLSpanElement>(null);
  const anchor = useTrayAnchor(corner);
  const filterAnchor = useRef<HTMLSpanElement>(null);
  const optionsAnchor = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const list = useInboxTrayList(request);
  const [menu, setMenu] = useState<InboxTrayMenu | null>(null);
  const menuMotion = useHeldMenuMotion(open ? menu : null);
  const [journalFilter, setJournalFilter] = useState<JournalFilter>({ outcome: "", bot: "" });
  const overlay = useStoreSelector((state) => Boolean(state.appSettingsOpen || state.settingsOpen));
  useKeepFocus(root, open);
  useBottomAnchored(root, anchor);
  const tab = list.filters.tab;

  /** Escape, the X: the keyboard goes back to the bell when it was in the tray. */
  const close = useCallback(() => {
    const bell = document.querySelector<HTMLElement>(INBOX_BELL);
    const back = root.current?.contains(document.activeElement) || document.activeElement === document.body;
    closeInboxTray();
    if (back) bell?.focus({ preventScroll: true });
  }, []);
  /** The same list on the full page (#11389): its tab, its filters, its open request. */
  const dispatch = useStoreDispatch();
  const expand = () => {
    const key = tab === "pending" ? list.selected : null;
    closeInboxTray();
    navigate(() => openInboxPage(dispatch, { filters: list.filters, ...(key ? { key } : {}) }), "forward");
  };
  const menuNow = useRef(menu);
  menuNow.current = menu;
  /** Escape or a pick: the keyboard goes back to the menu's button when it was in the menu. */
  const closeMenu = useCallback(() => {
    const trigger = (menuNow.current === "filters" ? filterAnchor : optionsAnchor).current?.querySelector("button");
    if (menuRef.current?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
    setMenu(null);
  }, []);
  useEffect(() => { setMenu(null); }, [tab]);

  // D-20261212-125: every open gives the tray the keyboard, never an answer button.
  useLayoutEffect(() => {
    if (open) root.current?.focus({ preventScroll: true });
  }, [open, request.nonce]);
  // A press outside the tray closes it, as it closes every menu of the app;
  // a press inside it only closes its open menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== "function") return;
      if (menuRef.current?.contains(target)) return;
      if (!target.closest("[data-inbox-filters], [data-inbox-options]")) setMenu(null);
      if (root.current?.contains(target) || target.closest(INBOX_BELL) || target.closest(OWN_SURFACES)) return;
      closeInboxTray();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);
  useInboxTrayKeys({ active: open, root, list, menuOpen: menu !== null, overlay, closeMenu, close });
  // the open request is read: its conversation loses its dot, the bell keeps its count (#11389)
  useReadNotification(open && tab === "pending" && !list.viewingIgnored ? list.current : null);
  // the bell says the Waiting tab's own number while the tray is open; closed, it reads the server again
  const said = open && !list.loading ? list.pendingCount : null;
  useEffect(() => { publishInboxTrayCount(said); }, [said]);
  useEffect(() => () => { publishInboxTrayCount(null); noteInboxChanged(); }, []);

  const shownMenu = menuMotion.value;
  const menuAnchor = shownMenu === "filters" ? filterAnchor : optionsAnchor;
  const error = tab === "journal" ? list.journalError : list.error;
  return (
    <>
      <span ref={corner} aria-hidden="true" className="pointer-events-none fixed bottom-2 left-3 size-0" />
      <AnchoredPopover
        anchorRef={anchor}
        popoverRef={root}
        side="top"
        align="start"
        gap={TRAY_GAP}
        maxHeight={TRAY_MAX_HEIGHT}
        role="region"
        aria-label={t("sidebar.account.inbox")}
        tabIndex={-1}
        data-inbox-tray={tab}
        // under the app's windows (Settings, a confirmation), over everything else
        style={{ zIndex: 40 }}
        // ms-0.5: the foot row starts 2px left of its avatar; the tray's edge meets the avatar's
        className={cn("group/tray popover-surface menu-surface ms-0.5 flex w-[420px] max-w-[calc(100vw-20px)] flex-col rounded-[20px] outline-none", motion.className)}
        {...motion.exitProps}
      >
          <TrayHead
            list={list}
            menu={open ? menu : null}
            onMenu={(next) => setMenu((was) => (was === next || (next === "options" && was === "keys") ? null : next))}
            filterAnchor={filterAnchor}
            optionsAnchor={optionsAnchor}
            onExpand={expand}
            journalFiltered={Boolean(journalFilter.outcome || journalFilter.bot)}
            onClose={close}
          />
          <div
            role="tabpanel"
            id={`inbox-tray-panel-${tab}`}
            aria-labelledby={`inbox-tray-tab-${tab}`}
            data-inbox-tray-body=""
            className={cn("flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-2 pt-1", list.bulk.selecting && tab === "pending" && "pb-14")}
          >
            {error && <p role="alert" className="px-1 text-[12.5px] leading-5 text-danger">{t("approvals.error")}</p>}
            {list.note && <div role="status" className="px-1 text-[12.5px] leading-5 text-ink-secondary">{list.note}</div>}
            {tab === "journal" ? (
              <ApprovalsJournal data={list.journal.data} loading={!list.journal.data} days={list.journalDays} query={list.filters.q} onQuery={(q) => list.patch({ q })} onOpenThread={list.openJournalThread} filter={journalFilter} />
            ) : tab === "history" ? (
              <ApprovalsHistory rows={list.history} query={list.filters.q} onQuery={(q) => list.patch({ q })} loading={list.loading} />
            ) : (
              <InboxTrayWaiting list={list} />
            )}
          </div>
          {tab === "pending" && <InboxBulkBar bulk={list.bulk} />}
      </AnchoredPopover>
      {menuMotion.shown && shownMenu && (
        <TrayMenu anchor={menuAnchor} menuRef={menuRef} motion={menuMotion} name={shownMenu}
          label={shownMenu === "filters" ? t("triggers.typed.filters") : shownMenu === "keys" ? t("sidebar.menu.shortcuts") : t("chat.moreMenu.aria")}>
          {shownMenu === "keys" ? <InboxKeysList />
            : shownMenu === "options" ? <InboxOptionsMenu list={list} onKeys={() => setMenu("keys")} onClose={closeMenu} />
              : tab === "journal" ? <JournalFilterMenu entries={list.journal.data?.entries ?? []} filter={journalFilter} onFilter={setJournalFilter} days={list.journalDays} onDays={list.setJournalDays} />
                : <InboxFilterMenu list={list} />}
        </TrayMenu>
      )}
      {list.bulk.confirm && (
        <InboxBulkConfirm
          decision={list.bulk.confirm}
          selected={list.bulk.checkedEntries}
          bots={list.bots}
          busy={list.bulk.busy}
          onCancel={() => list.bulk.setConfirm(null)}
          onConfirm={(always) => void list.bulk.run(always)}
        />
      )}
    </>
  );
}
