// The Inbox tray's list [D-20261212-052]: the same state the Inbox screen
// kept (the server's list, kept fresh; the filters; what was just answered;
// the request that is open; the ticks of a bulk answer; Ignore and Restore),
// over the same routes. The tray only draws it (InboxTray.tsx). An answered
// request folds to its outcome and stays in its place until the tray closes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { bulkPlan, DEFAULT_INBOX_FILTERS, filterInbox, sortInbox, type InboxApproval, type InboxFilters, type InboxHistoryEntry, type InboxRoomMessage } from "../../../shared/approvals-inbox";
import { JOURNAL_DEFAULT_DAYS, type JournalEntry } from "../../../shared/action-journal";
import { useSharedClock } from "@/lib/shared-clock";
import { useJournal } from "@/lib/action-journal";
import { bulkAnswer, inboxChatTarget, setInboxIgnored, useHeldSignals, useInbox } from "@/lib/approvals-inbox";
import { t } from "@/lib/i18n";
import { inboxWaitingTotal, useInboxNotices, type InboxNotice } from "@/lib/inbox-notices";
import { closeInboxTray, type InboxTrayOpen } from "@/lib/inbox-tray";
import { readableErrorMessage } from "@/lib/readable-error";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useUiCustomize } from "../ui-customize";
import { useShowThreads } from "@/lib/thread-preferences";
import { openNotificationTarget, type Bot } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { selectionAfterRemoval } from "./inbox-keys";
import { placeInboxGroups, type InboxFoldLine } from "./inbox-tray-groups";

/** An answered card stays hidden this long while the server catches up;
 * still listed after that, the answer did not go through and it returns. */
const ANSWERED_HIDE_MS = 10_000;
/** How long a line about a bulk answer or a refused answer stays. */
const NOTE_MS = 6_000;

const NO_HISTORY: readonly InboxHistoryEntry[] = [];

export type InboxDecision = "allow" | "deny" | "answer" | "skip";

/** What an answered request folds to, in its place in the tray. */
export interface InboxOutcome {
  entry: InboxApproval;
  decision: InboxDecision;
  /** the answer in words, when the card gave one */
  detail?: string;
  /** after "Always allow" on a card whose yes covers its words: whether a rule was kept (D-20261226-002) */
  ruleKept?: boolean;
}

/** One line of the Waiting stack: a request, its outcome once answered, or one of the app's notices.
 * A request that heads a group carries the line that opens it (`fold`); an older request of an
 * open group is listed under it (`under`) [D-20261212-104]. */
export type InboxStackItem =
  | { key: string; kind: "request"; entry: InboxApproval; fold?: InboxFoldLine; under?: string }
  | { key: string; kind: "outcome"; outcome: InboxOutcome }
  | { key: string; kind: "notice"; notice: InboxNotice };

export const noticeKey = (notice: Pick<InboxNotice, "id">): string => `notice:${notice.id}`;

/** The message a request is asked on. Another sender gives a waiting email a
 * new request id on the same message: it is still the same request (#9799). */
const requestPlace = (entry: InboxApproval): string | undefined => {
  const id = entry.messageId ?? (entry.message as { id?: string } | undefined)?.id;
  return id && `${entry.threadId}:${id}`;
};

/** A bulk answer may cover it (a Deny covers a card that needs a security key). */
export const bulkable = (entry: InboxApproval): boolean => entry.decidable && (entry.bulk === true || entry.bulk === "needs-key");

/** The ticks of a bulk answer and its confirmation. */
function useInboxBulk(shown: readonly InboxApproval[], settle: (key: string) => void, refresh: () => Promise<void>, say: (note: string) => void) {
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<"allow" | "deny" | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = useMemo(() => shown.map((entry) => entry.key), [shown]);
  // Ticks only on cards still listed.
  useEffect(() => {
    setChecked((was) => {
      const next = new Set([...was].filter((key) => keys.includes(key)));
      return next.size === was.size ? was : next;
    });
  }, [keys]);
  const toggle = useCallback((key: string) => {
    setSelecting(true);
    setChecked((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const stop = useCallback(() => { setSelecting(false); setChecked(new Set()); }, []);
  const decidable = useMemo(() => shown.filter(bulkable), [shown]);
  const checkedEntries = useMemo(() => shown.filter((entry) => checked.has(entry.key)), [shown, checked]);
  const run = async (always = false) => {
    if (!confirm) return;
    const plan = bulkPlan(checkedEntries, confirm);
    setBusy(true);
    try {
      const out = await bulkAnswer(confirm, plan.answered, always);
      for (const result of out.results) if (result.ok) settle(result.key);
      void refresh();
      const left = checkedEntries.length - out.answered;
      say(t(confirm === "allow" ? "approvals.bulk.doneAllow" : "approvals.bulk.doneDeny", { count: out.answered }) + (left > 0 ? ` ${t("approvals.bulk.left", { count: left })}` : ""));
      stop();
    } catch (cause) {
      say(readableErrorMessage(cause, t("approvals.error")));
    } finally {
      setConfirm(null);
      setBusy(false);
    }
  };
  return {
    selecting, checked, confirm, busy, decidable, checkedEntries,
    allChecked: decidable.length > 0 && decidable.every((entry) => checked.has(entry.key)),
    toggle, stop, run, setConfirm,
    start: () => setSelecting(true),
    checkAll: () => { setSelecting(true); setChecked(new Set(decidable.map((entry) => entry.key))); },
    clear: () => setChecked(new Set()),
  };
}

export type InboxBulk = ReturnType<typeof useInboxBulk>;

export interface InboxTrayList {
  filters: InboxFilters;
  patch: (next: Partial<InboxFilters>) => void;
  clearFilters: () => void;
  filtered: boolean;
  viewingIgnored: boolean;
  loading: boolean;
  /** the server answered at least once */
  loaded: boolean;
  error: boolean;
  /** reads the shown tab again now */
  retry: () => void;
  journalError: boolean;
  now: number;
  bots: ReadonlyMap<string, Bot>;
  scopes: { org: boolean; team: boolean };
  /** every request the filters apply to (the bot filter counts them) */
  all: readonly InboxApproval[];
  /** the ignored requests, for the Ignored view and "Restore all" */
  ignored: readonly InboxApproval[];
  shown: readonly InboxApproval[];
  stack: readonly InboxStackItem[];
  sections: readonly string[];
  messages: readonly InboxRoomMessage[];
  openMessage: (row: InboxRoomMessage) => void;
  /** opens or closes the group a request heads [D-20261212-104] */
  toggleGroup: (head: string) => void;
  /** the requests that were not there on the previous read: their row slides in */
  arrived: ReadonlySet<string>;
  /** the keys J and K walk: the waiting requests, then the notices */
  keys: readonly string[];
  selected: string | null;
  setSelected: Dispatch<SetStateAction<string | null>>;
  current: InboxApproval | null;
  /** the Waiting tab's number, the bell's own */
  pendingCount: number;
  note: string | null;
  held: ReturnType<typeof useHeldSignals>;
  history: readonly InboxHistoryEntry[];
  journal: ReturnType<typeof useJournal>;
  journalDays: number;
  setJournalDays: (days: number) => void;
  bulk: InboxBulk;
  changingIgnore: string | null;
  onDecided: (entry: InboxApproval, decision: InboxDecision, detail?: string, ruleKept?: boolean) => void;
  onDecideFailed: (key: string) => void;
  changeIgnored: (entry: InboxApproval, ignored: boolean) => Promise<void>;
  restoreAll: () => Promise<void>;
  skip: (entry: InboxApproval) => void;
  openChat: (entry: InboxApproval) => void;
  openHeld: (target: { botId?: string; threadId?: string }) => void;
  openJournalThread: (entry: JournalEntry) => void;
  /** the way to an answered request's conversation; null when this person has it no more */
  historyOpener: (row: Pick<InboxHistoryEntry, "threadId">) => (() => void) | null;
  cancelTurn: (entry: InboxApproval) => void;
}

/** Skipped without an answer, never denied (#3471): the conversation's own
 * skip, for a question and for a permission. Null where the card has none. */
export function inboxSkipAction(entry: InboxApproval): { type: "skipCard"; threadId: string; requestId: string; tool?: true } | null {
  if (!entry.decidable || entry.proactiveId) return null;
  if (entry.kind === "question") return { type: "skipCard", threadId: entry.threadId, requestId: entry.requestId };
  if (entry.kind === "permission") return { type: "skipCard", threadId: entry.threadId, requestId: entry.requestId, tool: true };
  return null;
}

/** The store's own count of conversations waiting on the person: a change
 * there reloads the list at once instead of waiting for the next poll
 * (useInbox's `signal`). */
export function inboxWaitingSignal(bots: readonly Bot[]): string {
  return bots
    .flatMap((bot) => (bot.tasks ?? []).filter((task) => task.activity === "waiting-on-you").map((task) => task.threadId))
    .sort().join(",");
}

/** `page`: the full page (#11389), where a notice follows the bot and kind filters like any other row. */
export function useInboxTrayList(request: InboxTrayOpen, page = false): InboxTrayList {
  const state = useStoreFields("bots", "groups", "routineRuns", "selectedId");
  const dispatch = useStoreDispatch();
  const [filters, setFilters] = useState<InboxFilters>(request.filters);
  const patch = useCallback((next: Partial<InboxFilters>) => setFilters((was) => ({ ...was, ...next })), []);
  const [selected, setSelected] = useState<string | null>(request.key);
  // A second entry while the tray is open moves it to what that entry asks for.
  const seen = useRef(request.nonce);
  useEffect(() => {
    if (seen.current === request.nonce) return;
    seen.current = request.nonce;
    setFilters(request.filters);
    if (request.key && request.filters.tab === "pending") setSelected(request.key);
  }, [request]);

  const signal = useMemo(() => inboxWaitingSignal(state.bots), [state.bots]);
  const viewingIgnored = filters.scope === "ignored";
  const allNotices = useInboxNotices();
  const notices = useMemo(() => (!page ? allNotices
    : filters.kind || filters.risky ? []
      : filters.bot ? allNotices.filter((notice) => notice.botId === filters.bot) : allNotices), [page, allNotices, filters.kind, filters.risky, filters.bot]);
  const { data, error, refresh, arrived } = useInbox(filters.tab === "history", signal, filters.tab === "pending");
  // #4233: what waited while the person was quiet, read here (brief or not)
  const held = useHeldSignals(data?.held, filters.tab === "pending");
  // 2026-10-26: the Journal tab reads its own route, only while it is open
  const [journalDays, setJournalDays] = useState(JOURNAL_DEFAULT_DAYS);
  const journal = useJournal(filters.tab === "journal", journalDays);
  const now = useSharedClock(30_000, data);
  const bots = useMemo(() => new Map(state.bots.map((bot) => [bot.id, bot])), [state.bots]);

  const [answered, setAnswered] = useState<Map<string, number>>(new Map());
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [outcomes, setOutcomes] = useState<Map<string, InboxOutcome>>(new Map());
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const sections = (customize.active ? customize.draft : layout).zones.inbox.order;
  const pending = useMemo(() => [...new Map(data?.pending.map(row => [row.key, row])).values()], [data]);
  const active = useMemo(() => sortInbox(pending.filter((entry) => {
    if (!sections.includes(entry.kind === "handoff" ? "work" : "requests")) return false;
    const at = answered.get(entry.key);
    return at === undefined || now - at > ANSWERED_HIDE_MS;
  })), [pending, answered, now, sections]);
  const ignored = useMemo(() => sortInbox(data?.ignored ?? []), [data]);
  const all = viewingIgnored ? ignored : active;
  const shown = useMemo(() => filterInbox(all, filters), [all, filters]);
  const stack = useMemo<InboxStackItem[]>(() => {
    if (viewingIgnored) return [];
    const live = new Set(shown.map((entry) => entry.key));
    // an answer to an id that another one replaced counted for nothing: the request still waits
    const places = new Set(shown.map(requestPlace));
    const replaced = (entry: InboxApproval) => places.has(requestPlace(entry) ?? "");
    const done = filterInbox([...outcomes.values()].filter((outcome) => !live.has(outcome.entry.key) && !replaced(outcome.entry)).map((outcome) => outcome.entry), filters);
    const requests = sortInbox([...shown, ...done]).map((entry): InboxStackItem => live.has(entry.key)
      ? { key: entry.key, kind: "request", entry }
      : { key: entry.key, kind: "outcome", outcome: outcomes.get(entry.key)! });
    // D-20261212-104: requests that ask the same thing sit under the newest one; none leaves the list for good
    const placed = placeInboxGroups(requests, (item) => (item.kind === "request" ? item.entry : null), openGroups, selected)
      .map(({ item, fold, under }): InboxStackItem => (item.kind === "request" && (fold || under) ? { ...item, ...(fold ? { fold } : {}), ...(under ? { under } : {}) } : item));
    const index = (row: InboxStackItem) => sections.indexOf(row.kind === "request" && row.entry.kind === "handoff" ? "work" : "requests");
    placed.sort((a, b) => index(a) - index(b));
    return [...placed, ...notices.map((notice): InboxStackItem => ({ key: noticeKey(notice), kind: "notice", notice }))];
  }, [shown, outcomes, notices, filters, viewingIgnored, openGroups, selected, sections]);
  const listed = useMemo(() => stack.flatMap((item) => (item.kind === "request" ? [item.entry] : [])), [stack]);
  const keys = useMemo(() => stack.filter((item) => item.kind !== "outcome").map((item) => item.key), [stack]);
  const keysRef = useRef(keys);
  keysRef.current = keys;

  // Something is always open while the stack has something to answer. The open
  // request is followed to its new id before anything else opens, and before
  // paint: a key or a click never answers another one in its place.
  const places = useRef(new Map<string, string | undefined>());
  useLayoutEffect(() => {
    for (const entry of data?.pending ?? []) places.current.set(entry.key, requestPlace(entry));
    if (!data || (selected && keys.includes(selected))) return;
    const place = !viewingIgnored && selected && places.current.get(selected);
    const same = place && shown.find((entry) => requestPlace(entry) === place);
    setSelected(same ? same.key : stack.find(item => item.kind === "request" && item.entry.kind !== "handoff")?.key ?? keys[0] ?? null);
  }, [data, keys, selected, shown, stack, viewingIgnored]);
  // Forget answered cards the server no longer lists.
  useEffect(() => {
    if (!data) return;
    const live = new Set(data.pending.map((entry) => entry.key));
    setAnswered((was) => {
      const next = new Map([...was].filter(([key]) => live.has(key)));
      return next.size === was.size ? was : next;
    });
  }, [data]);

  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  const settle = useCallback((key: string) => {
    setAnswered((was) => new Map(was).set(key, Date.now()));
    setSelected((was) => (was === key ? selectionAfterRemoval(keysRef.current, key) : was));
  }, []);
  const onDecided = useCallback((entry: InboxApproval, decision: InboxDecision, detail?: string, ruleKept?: boolean) => {
    setOutcomes((was) => new Map(was).set(entry.key, { entry, decision, ...(detail ? { detail } : {}), ...(ruleKept === undefined ? {} : { ruleKept }) }));
    settle(entry.key);
    void refresh();
  }, [settle, refresh]);
  // The server refused the answer (a key cancelled, 403, 409): the card
  // comes back as it was, open, with a line saying so.
  const onDecideFailed = useCallback((key: string) => {
    setAnswered((was) => { if (!was.has(key)) return was; const next = new Map(was); next.delete(key); return next; });
    setOutcomes((was) => { if (!was.has(key)) return was; const next = new Map(was); next.delete(key); return next; });
    setSelected(key);
    setNote(t("approvals.answerFailed"));
    void refresh();
  }, [refresh]);
  // a tick sits only on a request that is listed: an older request of a closed group is not answered unseen
  const bulk = useInboxBulk(viewingIgnored ? [] : listed, settle, refresh, setNote);
  const toggleGroup = useCallback((head: string) => {
    const line = stack.find((item) => item.kind === "request" && item.key === head);
    const closing = line?.kind === "request" && line.fold?.open;
    setOpenGroups((was) => {
      const next = new Set(was);
      if (closing) next.delete(head);
      else next.add(head);
      return next;
    });
    // closing a group from one of its older requests goes back to the newest: the open request is never hidden
    if (closing) setSelected((was) => (stack.some((item) => item.kind === "request" && item.under === head && item.key === was) ? head : was));
  }, [stack]);

  const [changingIgnore, setChangingIgnore] = useState<string | null>(null);
  const changeIgnored = async (entry: InboxApproval, hide: boolean) => {
    setChangingIgnore(entry.key);
    try {
      await setInboxIgnored(entry, hide);
      if (selected === entry.key) setSelected(selectionAfterRemoval(keys, entry.key));
      await refresh();
    } catch (cause) {
      setNote(readableErrorMessage(cause, t("approvals.error")));
    } finally {
      setChangingIgnore(null);
    }
  };
  const restoreAll = async () => {
    try {
      for (const entry of ignored) await setInboxIgnored(entry, false);
      patch({ scope: "all" });
      await refresh();
    } catch (cause) {
      setNote(readableErrorMessage(cause, t("approvals.error")));
    }
  };

  // the same routing as a notification: a room's task opens its room, then
  // the task; a bot's topic opens where the single stream shows it. The
  // conversation is behind the tray, so the tray gets out of its way.
  const showThreads = useShowThreads();
  const open = (target: { botId: string; threadId: string; cardId?: string }) => {
    openNotificationTarget(dispatch, target, state, showThreads);
    closeInboxTray();
  };
  const skip = (entry: InboxApproval) => {
    const action = inboxSkipAction(entry);
    if (!action) return;
    dispatch(action);
    onDecided(entry, "skip");
  };
  const cancelTurn = (entry: InboxApproval) => {
    const group = state.groups.find((candidate) => candidate.threadId === entry.threadId || candidate.tasks?.some((task) => task.threadId === entry.threadId));
    if (group) dispatch({ type: "interruptGroup", groupId: group.id, threadId: entry.threadId });
    else dispatch({ type: "interrupt", botId: entry.botId, threadId: entry.threadId });
  };

  const messages = data?.messages ?? [];
  const waiting = (data?.count ?? pending.length + messages.length) - pending.filter(entry => answered.has(entry.key)).length;
  return {
    filters, patch,
    clearFilters: () => setFilters((was) => ({ ...DEFAULT_INBOX_FILTERS, tab: was.tab, q: was.q })),
    filtered: filters.scope !== "all" || Boolean(filters.bot) || Boolean(filters.kind) || filters.risky,
    viewingIgnored,
    loading: !data && !error,
    loaded: Boolean(data),
    error: Boolean(error),
    retry: () => { void (filters.tab === "journal" ? journal.refresh() : refresh()); },
    journalError: Boolean(journal.error),
    now, bots,
    scopes: data?.scopes ?? { org: false, team: false },
    sections,
    messages: filters.scope === "all" && !filters.bot && !filters.kind && !filters.risky ? messages : [],
    openMessage: row => open({ botId: row.groupId, threadId: row.threadId, cardId: row.messageId }),
    all, ignored, shown, stack, toggleGroup, arrived, keys, selected, setSelected,
    current: shown.find((entry) => entry.key === selected) ?? null,
    pendingCount: inboxWaitingTotal(waiting, allNotices),
    note, held,
    history: data?.history ?? NO_HISTORY,
    journal, journalDays, setJournalDays, bulk, changingIgnore,
    onDecided, onDecideFailed, changeIgnored, restoreAll, skip,
    openChat: (entry) => open(inboxChatTarget(entry)),
    openHeld: (target) => { if (target.botId && target.threadId) open({ botId: target.botId, threadId: target.threadId }); },
    openJournalThread: (entry) => open({ botId: entry.botId, threadId: entry.threadId }),
    historyOpener: ({ threadId }) => {
      const holds = (owner: { threadId?: string; tasks?: ReadonlyArray<{ threadId: string }> | null }) => owner.threadId === threadId || Boolean(owner.tasks?.some((task) => task.threadId === threadId));
      const owner = state.groups.find(holds) ?? state.bots.find(holds);
      return owner ? () => open({ botId: owner.id, threadId }) : null;
    },
    cancelTurn,
  };
}
