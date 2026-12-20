// The Tasks view of the duet layout (src/lib/interface-layout.ts `under:
// "tabs"`, lot D4c of M-20261217-036, #8350), as Claude Duet's Tasks tab lists
// what waits on the person, then what runs, what comes later, a suggestion
// and the history. Every section reads the function that already computes
// it; this view only places the rows:
// - Needs you: the Inbox tray's list (useInbox, oldest first by sortInbox),
//   one row per `${threadId}:${requestId}`, the key the pinned card keeps one
//   item for (src/lib/pinned-waiting.ts). Allow is the Inbox's own answer in
//   one tap (bulkAnswer: Allow once), offered only where bulkPlan lets a card
//   be answered without it.
// - In progress: the bots' threads at work, crossBotAttentionThreads read with
//   attentionHasRunningWork, as the bell and the picker read `task.activity`.
// - Upcoming: upcomingRoutines, the calendar's Upcoming, the next run in words.
// - Suggestions: the main bot's first suggestion of its panel
//   (useBotSuggestions); Accept runs the panel's own action.
// - History: the conversations whose turn finished, recentThreadsByDay (the
//   recents of the Claude layout) less what runs or waits.
// A thread listed under Needs you is listed nowhere else. A row opens its
// conversation by its source's own action, then the frame shows the
// conversation again (`onOpen`).
import { CalendarClock, Check, Hand, Sparkles, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { bulkPlan, sortInbox, type InboxApproval } from "../../shared/approvals-inbox";
import { ageLabel, InboxAvatar } from "@/components/approvals/ApprovalRow";
import { inboxWaitingSignal } from "@/components/approvals/useInboxTrayList";
import { suggestionSubtitle, suggestionTitle, useBotSuggestions } from "@/components/bot-settings/SuggestionsSection";
import { useLayoutMainBot } from "@/components/LayoutTabBar";
import { useRecentThreadChoice } from "@/components/RecentThreads";
import { attentionHasRunningWork, attentionJumpAction, attentionRowStatus, crossBotAttentionThreads, recentThreadsByDay, type AttentionThread } from "@/components/SidebarBotActivity";
import { threadRecency, threadUpdatedLabel, useRelativeNow } from "@/components/SidebarThreadRow";
import { isUntouchedThread, openBotConversationActions } from "@/components/thread-home";
import { bulkAnswer, inboxChatTarget, inboxTitle, noteInboxChanged, useInbox } from "@/lib/approvals-inbox";
import { PhoneTasks } from "./PhoneTasks";
import { useSidebarViewport } from "@/lib/sidebar-preferences";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { routineNextRunPhrase, upcomingRoutines } from "@/lib/routine-display";
import type { Routine } from "@/lib/routines";
import { useSharedClock } from "@/lib/shared-clock";
import { useShowThreads } from "@/lib/thread-preferences";
import { openNotificationTarget, type AppState, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";

type Tone = "you" | "run" | "later" | "idea" | "done";

/** The state's round before each title: a hand that waits, a running task, the rest quiet. */
const PILL: Record<Tone, string> = {
  you: "bg-warning/20 text-warning",
  run: "bg-accent-text/15 text-accent-text",
  later: "bg-inset text-ink-secondary",
  idea: "bg-inset text-ink-secondary",
  done: "bg-inset text-ink-secondary",
};

/** Upcoming and History show this many rows, then Show more (as the panel's Upcoming). */
const FOLDED_ROWS = 5;

interface Row {
  key: string;
  tone: Tone;
  icon: LucideIcon;
  title: string;
  bot?: Bot;
  botName: string;
  /** when, in words, or what the row is about */
  when?: string;
  threadId?: string;
  open?: () => void;
  action?: { label: string; run: () => void; busy?: boolean };
}

export function TasksView({ onOpen }: { onOpen: () => void }) {
  const phone = useSidebarViewport() === "phone";
  const mainBot = useLayoutMainBot();
  const state = useStoreFields("bots", "groups", "routineRuns");
  const waiting = useWaitingRows(state, onOpen);
  if (phone && mainBot) return <PhoneTasks key={mainBot.id} bot={mainBot} approvals={waiting.rows} onOpen={onOpen} />;
  return <DesktopTasks onOpen={onOpen} waiting={waiting} />;
}

function DesktopTasks({ onOpen, waiting }: { onOpen: () => void; waiting: ReturnType<typeof useWaitingRows> }) {
  const state = useStoreFields("bots", "routines", "pendingQueued");
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const choice = useRecentThreadChoice();
  const now = useRelativeNow();
  const mainBot = useLayoutMainBot();
  const botOf = (id: string) => state.bots.find((bot) => bot.id === id);
  const owner = (entry: AttentionThread) => (entry.kind === "bot" ? { bot: botOf(entry.botId), botName: entry.botName } : { botName: entry.groupName });
  const jump = (entry: AttentionThread) => () => { dispatch(attentionJumpAction(entry)); onOpen(); };
  const unlisted = (entry: AttentionThread) => !waiting.threads.has(entry.task.threadId);

  const working = crossBotAttentionThreads(state.bots, state.pendingQueued)
    .filter((entry) => attentionHasRunningWork([entry]) && unlisted(entry))
    .map((entry): Row => {
      const status = attentionRowStatus(entry.task);
      return { key: `run:${entry.task.threadId}`, tone: "run", icon: status.Icon, title: entry.task.title, ...owner(entry), when: status.label, threadId: entry.task.threadId, open: jump(entry) };
    });
  const upcoming = upcomingRoutines(state.routines ?? []).map((routine): Row => {
    const bot = botOf(routine.botId);
    return {
      key: `later:${routine.id}`, tone: "later", icon: CalendarClock, title: routine.name, bot, botName: bot?.name ?? routine.bot?.name ?? "",
      when: routineNextRunPhrase(routine.nextRunAt!),
      open: bot ? () => { for (const action of openBotConversationActions(bot, showThreads)) dispatch(action); onOpen(); } : undefined,
    };
  });
  const history = recentThreadsByDay(state.bots, state.pendingQueued, choice)
    .flatMap((day) => day.entries)
    .filter((entry) => entry.task.activity !== "waiting-on-you" && !attentionHasRunningWork([entry]) && !isUntouchedThread(entry.task, entry.kind === "bot" ? botOf(entry.botId) : undefined) && unlisted(entry))
    .map((entry): Row => ({
      key: `done:${entry.task.threadId}`, tone: "done", icon: Check, title: entry.task.title, ...owner(entry),
      when: threadUpdatedLabel(threadRecency(entry.task), now), threadId: entry.task.threadId, open: jump(entry),
    }));
  const empty = !waiting.rows.length && !working.length && !upcoming.length && !history.length;

  return (
    <div data-tasks-view="" role="tabpanel" className="min-h-0 w-full flex-1 overflow-y-auto px-6 pb-6 pt-2">
      <h1 className="mb-3 px-4 text-[22px] font-semibold text-ink">{t("botTasks.title")}</h1>
      {empty && <p className="mb-4 px-4 text-[13px] text-ink-secondary">{t("approvals.empty.title")}</p>}
      <Section id="waiting" label={t("botTasks.waiting")} rows={waiting.rows} />
      <Section id="working" label={t("botTasks.doing")} rows={working} />
      <Section id="upcoming" label={t("routines.upcoming.title")} rows={upcoming} folded />
      {mainBot && <SuggestedSection bot={mainBot} routines={state.routines ?? []} listed={waiting.threads} onOpen={onOpen} />}
      <Section id="history" label={t("botTasks.detail.history")} rows={history} folded />
    </div>
  );
}

/** Needs you: the Inbox tray's list, each request once; its conversation
 * opens as the tray opens it (openNotificationTarget on inboxChatTarget). */
function useWaitingRows(state: Pick<AppState, "bots" | "groups" | "routineRuns">, onOpen: () => void) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const signal = useMemo(() => inboxWaitingSignal(state.bots), [state.bots]);
  const { data, refresh } = useInbox(false, signal);
  const now = useSharedClock(30_000, data);
  const [answering, setAnswering] = useState<string | null>(null);
  const entries = useMemo(() => {
    const seen = new Set<string>();
    return sortInbox(data?.pending ?? []).filter((entry) => !seen.has(entry.key) && Boolean(seen.add(entry.key)));
  }, [data]);
  const allow = async (entry: InboxApproval) => {
    setAnswering(entry.key);
    try {
      await bulkAnswer("allow", [entry]);
      noteInboxChanged();
    } catch {
      // not answered: the row stays, its card answers in the conversation
    } finally {
      setAnswering(null);
      void refresh();
    }
  };
  const rows = entries.map((entry): Row => ({
    key: entry.key, tone: "you", icon: Hand, title: inboxTitle(entry), bot: state.bots.find((bot) => bot.id === entry.botId), botName: entry.botName,
    when: ageLabel(entry.at, now), threadId: entry.threadId,
    open: () => { openNotificationTarget(dispatch, inboxChatTarget(entry), state, showThreads); onOpen(); },
    action: bulkPlan([entry], "allow").answered.length ? { label: t("floatingBots.tray.allow"), run: () => void allow(entry), busy: answering === entry.key } : undefined,
  }));
  return { rows, threads: new Set(entries.map((entry) => entry.threadId)) as ReadonlySet<string> };
}

/** The main bot's first suggestion of its panel that no row above already
 * holds; Accept, and the row, run the panel's own action. */
function SuggestedSection({ bot, routines, listed, onOpen }: { bot: Bot; routines: readonly Routine[]; listed: ReadonlySet<string>; onOpen: () => void }) {
  const own = useMemo(() => routines.filter((routine) => routine.botId === bot.id), [routines, bot.id]);
  const { shown, items, run } = useBotSuggestions(bot, own.length, own);
  const item = items.find((candidate) => candidate.action.kind !== "openThread" || !listed.has(candidate.action.threadId));
  if (!shown || !item) return null;
  const accept = () => { run(item); onOpen(); };
  return (
    <Section id="suggested" label={t("botPanel.suggestions.title")} rows={[{
      key: `idea:${item.id}`, tone: "idea", icon: Sparkles, title: suggestionTitle(item), bot, botName: bot.name, when: suggestionSubtitle(item),
      threadId: item.action.kind === "openThread" ? item.action.threadId : undefined, open: accept, action: { label: t("botPanel.skills.accept"), run: accept },
    }]} />
  );
}

function Section({ id, label, rows, folded = false }: { id: string; label: string; rows: readonly Row[]; folded?: boolean }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const more = folded && !all && rows.length > FOLDED_ROWS;
  return (
    <section data-tasks-section={id} aria-label={label} className="mb-4">
      <h2 className="mb-1 px-4 text-[13px] font-medium text-ink-secondary">{label}</h2>
      <ul className="flex flex-col gap-1">{(more ? rows.slice(0, FOLDED_ROWS) : rows).map((row) => <TaskRow key={row.key} row={row} />)}</ul>
      {more && (
        <button type="button" data-tasks-more="" onClick={() => setAll(true)} className="mt-1 rounded-full px-4 py-1.5 text-[13px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          {t("botPanel.library.showMore")}
        </button>
      )}
    </section>
  );
}

/** One row: the state's round, the title, the bot's mascot, its name and
 * when; the one answer it may take on the right. */
function TaskRow({ row }: { row: Row }) {
  const Icon = row.icon;
  return (
    <li data-tasks-row={row.tone} data-thread={row.threadId} className={cn("flex items-center gap-3 rounded-2xl px-4 py-3", row.tone === "you" ? "bg-card" : "hover:bg-hover")}>
      <button type="button" data-tasks-open="" disabled={!row.open} onClick={row.open} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", PILL[row.tone])}>
          <Icon size={15} aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span data-tasks-title="" className="truncate text-[15px] text-ink">{row.title}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-secondary">
            <InboxAvatar bot={row.bot} name={row.botName} size={14} />
            <span className="truncate">{row.when ? `${row.botName} · ${row.when}` : row.botName}</span>
          </span>
        </span>
      </button>
      {row.action && (
        <button type="button" data-tasks-action="" disabled={row.action.busy} onClick={row.action.run} className="flex h-8 shrink-0 items-center rounded-full bg-accent px-3.5 text-[13px] font-medium text-accent-ink hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-60">
          {row.action.label}
        </button>
      )}
    </li>
  );
}
