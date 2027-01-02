// The Inbox as a full page (#11389, M-20261230-086; J-112 A): the list on the
// left, the open request on the right, every bot together in the order the
// requests came. It is the tray's own list (useInboxTrayList) with the tray's
// own rows, cards, menus and keys, on a page of the content frame with an
// address of its own (src/lib/inbox-page.ts). Reached from the tray's Expand,
// from the bell with Cmd or Ctrl held, and by its address.
//
// Under WIDE px of page, or with the request's pane hidden in Customize, the
// list and the request are two steps, in the three tabs: a row opens the
// request in the list's place, and Back (List, Escape, the browser's own)
// returns to the same row of the same tab. Answering there returns to the list by itself: the
// next request never slides under the finger that answered the last one.
import { ArrowLeft, CheckCheck, Inbox, ListFilter, MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { searchInboxHistory, type InboxKindFilter } from "../../../shared/approvals-inbox";
import { filterJournal, type JournalOutcomeFilter } from "../../../shared/action-journal";
import { JOURNAL_OUTCOMES } from "./InboxTrayMenus";
import { useHeldMenuMotion } from "@/components/MenuMotion";
import { PillTabCount, PillTabs } from "@/components/PillTabs";
import { PAGE_ACTION_BUTTON, PageHeader, PageTopStrip } from "@/components/content-page";
import { useProjectControls } from "@/components/projects/ProjectCreations";
import { useUiCustomize } from "@/components/ui-customize";
import { OUTCOME_LABEL } from "@/lib/action-journal";
import { noteInboxChanged, withoutIds } from "@/lib/approvals-inbox";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { inboxPageHash, inboxStepPending, landInboxAddress, leaveInboxPage, leaveInboxStep, onInboxRequestStep, parseInboxPageHash, writeInboxAddress } from "@/lib/inbox-page";
import { closeInboxTray, openInboxPage, publishInboxTrayCount, useInboxPageRequest, useInboxTrayOpen } from "@/lib/inbox-tray";
import { useShowThreads } from "@/lib/thread-preferences";
import { navigate } from "@/lib/view-transitions";
import { useStoreDispatch, useStoreFields, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { ApprovalsHistory, HistoryDetail, historyKey } from "./ApprovalsHistory";
import { ApprovalsJournal, JournalDetail } from "./ApprovalsJournal";
import { InboxOpenCard, TRAY_ICON_BUTTON } from "./InboxTrayCard";
import { InboxFilterMenu, InboxKeysList, InboxOptionsMenu, JournalPeriodMenu, TrayMenu, type InboxTrayMenu, type JournalFilter } from "./InboxTrayMenus";
import { InboxNoticeItem, type InboxPageRows } from "./InboxTrayRows";
import { InboxBulkBar, InboxBulkConfirm, InboxTrayWaiting } from "./InboxTrayWaiting";
import { TAB_LABEL, TABS, useKeepFocus } from "./InboxTray";
import { INBOX_BELL, useInboxTrayKeys } from "./useInboxTrayKeys";
import { useInboxTrayList } from "./useInboxTrayList";
import { unreadOfRequest, useReadNotification } from "./useReadNotification";

/** The page is wide enough for the list and the request side by side. */
const WIDE = 736;
// the head is the skin's navy band on Pulsatrix Light: its fill follows the ink, its list the system's own colours
// one width whatever it lists: the names arrive after the head is drawn, and nothing moves
const SELECT = "h-8 w-[152px] min-w-0 cursor-pointer truncate rounded-[9px] bg-ink/[0.06] px-2.5 text-[13px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus [&_option]:bg-[Canvas] [&_option]:text-[CanvasText]";
/** On a line of their own the two selects share it; in the Customize mode each stands in its frame. */
const SELECT_SHARED = "@max-[48rem]/page-header:w-auto @max-[48rem]/page-header:flex-1";
/** The places of the head's controls: each moves among its own. */
const HEAD_SLOTS = [["back", "title"], ["subtitle"], ["tabs"], ["filters", "bot", "kind", "options"]];
const DETAIL = "[data-inbox-page-detail-pane]";

function useWide(root: React.RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= WIDE);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const read = () => { if (node.clientWidth) setWide(node.clientWidth >= WIDE); };
    read();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watch?.observe(node);
    return () => watch?.disconnect();
  }, [root]);
  return wide;
}

/** What the page says in the middle when there is nothing to list. */
function PageState({ icon: Icon, title, children, action, state }: { icon: typeof Inbox; title: string; children?: ReactNode; action?: ReactNode; state: string }) {
  return (
    <div data-inbox-page-state={state} role={state === "error" ? "alert" : "status"} className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <Icon size={32} strokeWidth={1.75} aria-hidden="true" className="text-ink-secondary" />
      <h2 className="mt-1 text-[17px] font-semibold leading-6 text-ink">{title}</h2>
      {children && <p className="max-w-sm text-[13px] leading-5 text-ink-secondary">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

type Option = readonly [value: string, label: string];
function FilterSelect({ label, value, all, options, onPick, name, framed }: { label: string; value: string; all: string; options: readonly Option[]; onPick: (value: string) => void; name: string; framed: boolean }) {
  return (
    <select data-inbox-page-filter={name} aria-label={label} value={value} onChange={(event) => onPick(event.target.value)} className={cn(SELECT, !framed && SELECT_SHARED)}>
      <option value="">{all}</option>
      {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>
  );
}

/** The bots of a list, by name, the picked one kept even when its last row left. */
function botOptions(rows: ReadonlyArray<{ id: string; name: string }>, picked: string, name: string | undefined): Option[] {
  const seen = new Map(rows.map((row) => [row.id, withoutIds(row.name)]));
  if (picked && !seen.has(picked)) seen.set(picked, name ?? picked);
  return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
}

export function InboxPage() {
  const root = useRef<HTMLElement | null>(null);
  const filterAnchor = useRef<HTMLSpanElement>(null);
  const optionsAnchor = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const threads = useShowThreads();
  const request = useInboxPageRequest();
  const owners = useStoreFields("bots", "groups");
  const overlay = useStoreSelector((state) => Boolean(state.appSettingsOpen || state.settingsOpen));
  const list = useInboxTrayList(request, true);
  const { filters, patch, selected, setSelected } = list;
  const tab = filters.tab;
  const wide = useWide(root);
  const [menu, setMenu] = useState<InboxTrayMenu | null>(null);
  const menuMotion = useHeldMenuMotion(menu);
  const [journalFilter, setJournalFilter] = useState<JournalFilter>({ outcome: "", bot: "" });
  // the History keeps names, not bots: its two filters are the page's own
  const [historyBot, setHistoryBot] = useState("");
  const [historyKind, setHistoryKind] = useState<InboxKindFilter | "">("");
  const head = useProjectControls("inboxPage", HEAD_SLOTS);
  const panes = useProjectControls("inboxPanes");
  // in the Customize mode each pane sits in its frame, and the frames share the width
  const customizing = useUiCustomize().active;

  // ── what stands beside the list ───────────────────────────────────────
  // On a narrow page nothing does until a row is opened; `opened` is that row.
  const [opened, setOpened] = useState<string | null>(request.key);
  // the row picked in the History or the Journal; the Waiting tab's is the list's own selection
  const [picked, setPicked] = useState<string | null>(request.filters.tab === "pending" ? null : request.key);
  const lastTab = useRef(tab);
  const answered = useRef(request.nonce);
  // the last ask the page has taken: the address is written again after each, even when nothing else moved
  const [taken, setTaken] = useState(request.nonce);
  useEffect(() => {
    if (answered.current === request.nonce) return;
    answered.current = request.nonce;
    setTaken(request.nonce);
    // the list takes the tab in this same pass: its row is this one, not a leftover to forget
    lastTab.current = request.filters.tab;
    setMenu(null);
    setOpened(request.key);
    setPicked(request.filters.tab === "pending" ? null : request.key);
    // the bell asked while it held the keyboard: the page answers the keys from here
    if (document.activeElement?.matches(INBOX_BELL)) root.current?.focus({ preventScroll: true });
  }, [request]);
  useEffect(() => {
    if (lastTab.current === tab) return;
    lastTab.current = tab;
    setMenu(null);
    setPicked(null);
    setOpened(null);
  }, [tab]);
  const history = useMemo(() => list.history.filter((row) => (!historyBot || row.botName === historyBot)
    && (!historyKind || (historyKind === "question") === Boolean(row.question))), [list.history, historyBot, historyKind]);
  const historyRows = useMemo(() => (tab === "history" ? searchInboxHistory(history, filters.q) : []), [tab, history, filters.q]);
  const journalEntries = list.journal.data?.entries;
  const journalRows = useMemo(() => (tab === "journal" ? filterJournal(journalEntries ?? [], { ...journalFilter, q: filters.q }) : []), [tab, journalEntries, journalFilter, filters.q]);
  // side by side; else the request takes the list's place, on a narrow page or with its pane hidden in Customize
  const paired = wide && panes.list.includes("detail");
  const historyRow = historyRows.find((row) => historyKey(row) === picked) ?? (paired ? historyRows[0] : undefined);
  const journalRow = journalRows.find((row) => row.key === picked) ?? (paired ? journalRows[0] : undefined);
  const notice = tab === "pending" && selected ? list.stack.find((item) => item.kind === "notice" && item.key === selected) : undefined;
  const beside = tab === "pending" ? (list.viewingIgnored ? null : list.current?.key ?? notice?.key ?? null)
    : historyRow ? historyKey(historyRow) : journalRow?.key ?? null;
  // answered, ignored or gone elsewhere: the selection moved on, so the two steps are at the list again
  const shown = beside !== null && (paired || opened === beside) ? beside : null;
  const stacked = !paired && shown !== null;
  const loaded = tab === "journal" ? Boolean(list.journal.data) : list.loaded;
  useReadNotification(shown && tab === "pending" ? list.current : null);

  const open = useCallback((key: string) => {
    if (lastTab.current === "pending") setSelected(key);
    else setPicked(key);
    setOpened(key);
  }, [setSelected]);
  // the browser's step goes with it (writeInboxAddress)
  const toList = useCallback(() => setOpened(null), []);
  const leave = useCallback(() => {
    if (inboxStepPending() || leaveInboxStep()) return;
    navigate(() => leaveInboxPage(dispatch, getState(), threads), "back");
  }, [dispatch, getState, threads]);

  // ── the address ───────────────────────────────────────────────────────
  const listHash = inboxPageHash(filters, null);
  const requestHash = shown === null ? null : inboxPageHash(filters, shown);
  // a link or a reload names a request the list has not brought yet: the address waits for it
  const awaited = opened !== null && !loaded;
  useEffect(() => {
    // Forward onto a request answered since shows the list on the request's step: it goes back over it
    if (!awaited) writeInboxAddress({ list: listHash, request: requestHash, stacked });
  }, [awaited, listHash, requestHash, stacked, taken]);
  const place = useRef({ paired, listHash, requestHash });
  place.current = { paired, listHash, requestHash };
  const onRequest = useRef(false);
  useEffect(() => { onRequest.current = onInboxRequestStep(); });
  useEffect(() => {
    // Back from a request: the step under it becomes the list of that tab as it reads now.
    // This runs before the address is read again (watchViewHash), on the hashchange that follows.
    const onPop = () => {
      const now = place.current;
      if (landInboxAddress(onRequest.current, (now.paired && now.requestHash) || now.listHash) && !now.paired) setOpened(null);
      onRequest.current = onInboxRequestStep();
    };
    // the browser went back past the page: the screen it was opened over returns
    const onHash = (event: HashChangeEvent) => {
      const at = event.newURL.indexOf("#");
      if (at >= 0 && at < event.newURL.length - 1) return;
      if (parseInboxPageHash(window.location.hash)) return;
      navigate(() => leaveInboxPage(dispatch, getState(), threads), "back");
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onHash);
    };
  }, [dispatch, getState, threads]);
  // the bell, a widget, a link to the tray: the page takes what they ask for
  const tray = useInboxTrayOpen();
  useEffect(() => {
    if (!tray) return;
    openInboxPage(dispatch, { filters: tray.filters, ...(tray.key ? { key: tray.key } : {}) });
    closeInboxTray();
  }, [tray, dispatch]);

  // ── the keyboard ──────────────────────────────────────────────────────
  useKeepFocus(root, true);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.matches(INBOX_BELL)) root.current?.focus({ preventScroll: true });
  }, []);
  // opening a request in the list's place puts the keyboard on it; coming back returns it to its row
  const cameFrom = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (stacked) {
      cameFrom.current = shown;
      root.current?.querySelector<HTMLElement>(DETAIL)?.focus({ preventScroll: true });
    } else if (cameFrom.current) {
      const key = cameFrom.current;
      cameFrom.current = null;
      if (paired) return;
      const at = root.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
      (at?.matches("button") ? at : at?.querySelector<HTMLElement>("button") ?? root.current)?.focus();
    }
  }, [stacked, shown, paired]);
  const closeMenu = useCallback(() => {
    const trigger = (menu === "filters" ? filterAnchor : optionsAnchor).current?.querySelector("button");
    if (menuRef.current?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
    setMenu(null);
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || menuRef.current?.contains(target) || target.closest?.("[data-inbox-filters], [data-inbox-options]")) return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [menu]);
  useInboxTrayKeys({
    active: true, root, menuOpen: menu !== null, overlay, closeMenu,
    // an answer key only ever answers the request on screen
    list: shown ? list : { ...list, current: null },
    close: stacked ? toList : leave,
    page: { open: () => { if (selected && tab === "pending") open(selected); } },
  });

  // the bell says the Waiting tab's own number while the page is open
  const said = list.loading || !list.loaded ? null : list.pendingCount;
  useEffect(() => { publishInboxTrayCount(said); }, [said]);
  useEffect(() => () => { publishInboxTrayCount(null); noteInboxChanged(); }, []);

  // ── the head ──────────────────────────────────────────────────────────
  const bot = tab === "pending" ? filters.bot : tab === "history" ? historyBot : journalFilter.bot;
  const bots = tab === "pending" ? botOptions(list.all.map((entry) => ({ id: entry.botId, name: entry.botName })), bot, list.bots.get(bot)?.name)
    : tab === "history" ? botOptions(list.history.flatMap((row) => (row.botName ? [{ id: row.botName, name: row.botName }] : [])), bot, bot)
      : botOptions((journalEntries ?? []).map((entry) => ({ id: entry.botId, name: entry.botName })), bot, list.bots.get(bot)?.name);
  const kind = tab === "pending" ? filters.kind : tab === "history" ? historyKind : journalFilter.outcome;
  const kinds: Option[] = tab === "journal" ? JOURNAL_OUTCOMES.map((value) => [value, t(OUTCOME_LABEL[value])] as const)
    : [["permission", t("approvals.filter.permissions")], ["question", t("approvals.filter.questions")]];
  const pickBot = (value: string) => {
    if (tab === "pending") patch({ bot: value });
    else if (tab === "history") setHistoryBot(value);
    else setJournalFilter((was) => ({ ...was, bot: value }));
  };
  const pickKind = (value: string) => {
    if (tab === "pending") patch({ kind: value as InboxKindFilter | "" });
    else if (tab === "history") setHistoryKind(value as InboxKindFilter | "");
    else setJournalFilter((was) => ({ ...was, outcome: value as JournalOutcomeFilter }));
  };
  const failed = tab === "journal" ? list.journalError : list.error;
  const calm = tab === "pending" && loaded && !failed && !list.stack.length && !list.messages.length && !list.held.shown.length && !list.filtered;
  const words = tab === "history" ? t("inbox.page.history") : tab === "journal" ? t("inbox.page.journal")
    : said === null ? "" : said === 0 ? t("inbox.tray.empty") : t("inbox.page.needsReply");
  const scope = calm ? words : [words, bots.find(([id]) => id === bot)?.[1] ?? t("approvals.filter.allBots"), kinds.find(([id]) => id === kind)?.[1]].filter(Boolean).join(" · ");

  const drawn = head.render((id, label) => {
    switch (id) {
      // one Back at a time: over a request in the list's place, List is it
      case "back": return stacked && !customizing ? null : <button type="button" data-page-back="" data-inbox-page-back="" aria-label={label} title={label} onClick={leave} className={cn(TRAY_ICON_BUTTON, "-ml-1.5")}><ArrowLeft size={19} aria-hidden="true" /></button>;
      case "title": return <h1 className="min-w-0 truncate text-[23px] font-semibold leading-8 tracking-[-0.02em] text-ink">{label}</h1>;
      case "subtitle": return <p data-page-subtitle="" title={scope} className="mt-1 min-h-[18px] truncate text-[13px] leading-[18px] text-ink-secondary">{scope}</p>;
      case "tabs": return (
        <PillTabs
          tabs={TABS} tab={tab} onTab={(next) => patch({ tab: next })} ariaLabel={t("sidebar.account.inbox")} idPrefix="inbox-page" variant="line" className="border-b-0"
          label={(each) => t(TAB_LABEL[each])}
          after={(each) => (each === "pending" && list.pendingCount > 0 ? <PillTabCount count={list.pendingCount} /> : null)}
          tabAttributes={(each) => ({ "data-page-tab": each })}
        />
      );
      case "bot": return <FilterSelect name="bot" label={label} all={t("approvals.filter.allBots")} value={bot} options={bots} onPick={pickBot} framed={customizing} />;
      case "kind": return <FilterSelect name="kind" label={tab === "journal" ? t("toolDetail.output") : label} all={t(tab === "journal" ? "inbox.page.allResults" : "connectApps.type.any")} value={kind} options={kinds} onPick={pickKind} framed={customizing} />;
      // the History has nothing more to filter: no control that does nothing
      case "filters": return tab === "history" ? null : (
        <span ref={filterAnchor} className={cn("flex", !customizing && "@max-[48rem]/page-header:-ms-1.5")}>
          <button type="button" data-inbox-filters="" aria-haspopup="menu" aria-expanded={menu === "filters"} aria-label={label} title={label}
            className={cn(TRAY_ICON_BUTTON, menu === "filters" && "bg-menu-active text-ink")} onClick={() => setMenu((was) => (was === "filters" ? null : "filters"))}>
            <ListFilter size={17} aria-hidden="true" />
            {tab === "pending" && (filters.scope !== "all" || filters.risky) && <span data-inbox-filtered="" aria-hidden="true" className="absolute right-px top-px size-2 rounded-full bg-accent" />}
          </button>
        </span>
      );
      case "options": return (
        <span ref={optionsAnchor} className="flex">
          <button type="button" data-inbox-options="" aria-haspopup="menu" aria-expanded={menu === "options" || menu === "keys"} aria-label={label} title={label}
            className={cn(TRAY_ICON_BUTTON, (menu === "options" || menu === "keys") && "bg-menu-active text-ink")} onClick={() => setMenu((was) => (was ? null : "options"))}>
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
        </span>
      );
      default: return null;
    }
  });
  const slot = (ids: readonly string[]) => drawn.filter((control) => ids.includes(String(control.key)));
  const controls = slot(HEAD_SLOTS[3]!);

  // ── the body ──────────────────────────────────────────────────────────
  const rows: InboxPageRows = {
    current: paired ? shown : null,
    cursor: paired ? null : selected,
    open,
    unread: (entry) => unreadOfRequest(entry, owners).length > 0,
  };
  const pick = { current: paired ? shown : null, open };
  const detail = shown && (tab === "pending"
    ? list.current ? <InboxOpenCard entry={list.current} list={list} />
      : notice?.kind === "notice" ? <InboxNoticeItem notice={notice.notice} open onOpen={() => {}} /> : null
    : historyRow ? <HistoryDetail row={historyRow} onOpenChat={list.historyOpener(historyRow)} />
      : journalRow ? <JournalDetail entry={journalRow} onOpenThread={list.openJournalThread} /> : null);

  // the cards' inner boxes take the page's own ground, as they take the menu's in the tray
  const requestPane = detail && (
    <section data-inbox-page-detail-pane="" tabIndex={-1} aria-label={t("inbox.page.request")} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-8 pt-3 outline-none [--menu-fill:var(--color-app)] sm:px-6 sm:pt-6">
      {stacked && (
        <button type="button" data-inbox-page-list-back="" onClick={toList} className="mb-2 flex min-h-11 items-center gap-1.5 rounded-full pe-3 text-[14px] text-ink hover:text-ink-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          <ArrowLeft size={16} aria-hidden="true" />{t("library.view.list")}
        </button>
      )}
      <div key={shown} className="mx-auto max-w-[720px] motion-safe:animate-rise">{detail}</div>
    </section>
  );
  // the request's room is kept while the list loads: the rows arrive where they stay
  const column = detail || (paired && (tab === "journal" ? !loaded && !failed : list.loading));
  const body = panes.render((id) => {
    if (id === "list") {
      if (stacked) return null;
      return (
        <section data-inbox-page-list="" aria-label={t(TAB_LABEL[tab])}
          className={cn("relative flex min-h-0 min-w-0 flex-col", column && !customizing ? "w-[36%] min-w-[310px] max-w-[460px] shrink-0 border-hairline/40" : "flex-1", column && !customizing && (panes.list[0] === "list" ? "border-e" : "border-s"))}>
          <div className={cn("flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-6 pt-3 sm:px-4", !column && "mx-auto w-full max-w-[820px]", list.bulk.selecting && tab === "pending" && "pb-16")}>
            {failed && <p role="alert" className="px-1 text-[12.5px] leading-5 text-danger">{t("approvals.error")}</p>}
            {list.note && <div role="status" className="px-1 text-[12.5px] leading-5 text-ink-secondary">{list.note}</div>}
            {tab === "journal" ? (
              <ApprovalsJournal data={list.journal.data} loading={!list.journal.data} days={list.journalDays} query={filters.q} onQuery={(q) => patch({ q })} onOpenThread={list.openJournalThread} filter={journalFilter} page={pick} />
            ) : tab === "history" ? (
              <ApprovalsHistory rows={history} query={filters.q} onQuery={(q) => patch({ q })} loading={list.loading} page={pick} />
            ) : (
              <InboxTrayWaiting list={list} page={rows} />
            )}
          </div>
          {tab === "pending" && <InboxBulkBar bulk={list.bulk} />}
        </section>
      );
    }
    return requestPane;
  });
  // hidden in Customize, the pane is not in the zone: the request still opens in the list's place
  const alone = stacked && !panes.list.includes("detail") && requestPane;

  const shownMenu = menuMotion.value;
  return (
    <main ref={root} tabIndex={-1} data-inbox-page={tab} data-inbox-page-step={stacked ? "request" : "list"} aria-label={t("sidebar.account.inbox")}
      className="group/tray relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink outline-none">
      <PageTopStrip />
      <div {...head.props} className="shrink-0">
        <PageHeader name="inbox" icon={Inbox} title={t("sidebar.account.inbox")} topbar
          heading={<><div className="flex min-w-0 items-center gap-2">{slot(HEAD_SLOTS[0]!)}</div>{slot(HEAD_SLOTS[1]!)}</>}
          primary={<>{slot(HEAD_SLOTS[2]!)}<div className={cn("ms-auto flex min-w-0 items-center gap-1.5 @max-[48rem]/page-header:w-full", customizing && "flex-wrap")}>{controls}</div></>} />
      </div>
      <div id={`inbox-page-panel-${tab}`} role="tabpanel" aria-labelledby={`inbox-page-tab-${tab}`} {...panes.props} className={cn("content-card-body flex min-h-0 flex-1", customizing && "*:min-w-0 *:flex-1 *:overflow-y-auto")}>
        {failed && !loaded ? (
          <PageState state="error" icon={Inbox} title={t("approvals.error")} action={<button type="button" data-inbox-page-retry="" onClick={list.retry} className={PAGE_ACTION_BUTTON}>{t("chat.retry")}</button>} />
        ) : calm ? (
          <PageState state="empty" icon={CheckCheck} title={t("inbox.tray.current")}>{t("approvals.empty.body")}</PageState>
        ) : <>{body}{alone}</>}
      </div>
      {menuMotion.shown && shownMenu && (
        <TrayMenu anchor={shownMenu === "filters" ? filterAnchor : optionsAnchor} menuRef={menuRef} motion={menuMotion} name={shownMenu}
          label={shownMenu === "filters" ? t("triggers.typed.filters") : shownMenu === "keys" ? t("sidebar.menu.shortcuts") : t("chat.moreMenu.aria")}>
          {shownMenu === "keys" ? <InboxKeysList />
            : shownMenu === "options" ? <InboxOptionsMenu list={list} onKeys={() => setMenu("keys")} onClose={closeMenu} />
              : tab === "journal" ? <JournalPeriodMenu days={list.journalDays} onDays={list.setJournalDays} />
                : <InboxFilterMenu list={list} page />}
        </TrayMenu>
      )}
      {list.bulk.confirm && (
        <InboxBulkConfirm decision={list.bulk.confirm} selected={list.bulk.checkedEntries} bots={list.bots} busy={list.bulk.busy}
          onCancel={() => list.bulk.setConfirm(null)} onConfirm={(always) => void list.bulk.run(always)} />
      )}
    </main>
  );
}
