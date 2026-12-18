// A layout's recents (interface presets, lot D2 of M-20261217-036): every
// bot's conversations by day, newest first, as Claude's column lists its
// chats (lot D3a). The list is recentThreadsByDay (SidebarBotActivity.tsx,
// beside the pinned threads it leaves to Pinned); each row is the sidebar's
// own thread row with its bot's actions and mascot. View all opens the
// palette, whose empty search starts with the recents.
import { activeLocale, t } from "@/lib/i18n";
import { openCommandPalette } from "@/lib/command-palette-open";
import { useHideSettledThreads } from "@/lib/hide-settled-threads";
import { usePersonWorkThreads } from "@/lib/person-work-threads";
import { useSidebarBotThreads } from "@/lib/sidebar-bot-threads";
import { dayLabel, localDay } from "@/lib/transcript-derivations";
import type { Bot, Task } from "@/state/store";
import type { ThreadListChoice } from "../../shared/background-threads";
import { useStoreSelector } from "@/state/store-selector";
import { useBotThreadRowActions } from "./Sidebar.tsx-parts/useBotThreadRowActions";
import { recentThreadsByDay } from "./SidebarBotActivity";
import { SidebarThreadRow, stampClock, threadRecency, useRelativeNow } from "./SidebarThreadRow";

export function RecentThreadRow({ bot, task, current, now }: { bot: Bot; task: Task & { queued: boolean }; current: boolean; now: number }) {
  const actions = useBotThreadRowActions(bot);
  return <SidebarThreadRow task={task} ownerId={bot.id} ownerBot={bot} current={current} now={stampClock(threadRecency(task), now)} locale={activeLocale()} {...actions} />;
}

/** The person's thread list choices the recents follow (recentThreadsByDay):
 * the list here and the duet layout's Tasks history (TasksView.tsx). */
export function useRecentThreadChoice(): ThreadListChoice {
  return { botThreads: useSidebarBotThreads(), personWorkThreads: usePersonWorkThreads(), hideSettled: useHideSettledThreads() };
}

/** The recents by day, read with the person's list choices (the Dots list's fold counts them too). */
export function useRecentDays() {
  const bots = useStoreSelector((current) => current.bots);
  const queued = useStoreSelector((current) => current.pendingQueued);
  const choice = useRecentThreadChoice();
  return recentThreadsByDay(bots, queued, choice);
}

export function RecentThreads() {
  const bots = useStoreSelector((current) => current.bots);
  const selectedId = useStoreSelector((current) => current.selectedId);
  const activeView = useStoreSelector((current) => current.activeView);
  const now = useRelativeNow();
  const days = useRecentDays();
  if (days.length === 0) return null;
  const today = localDay(Date.now());
  return (
    <section aria-label={t("sidebar.recents.title")} data-recent-threads="" className="flex flex-col">
      {days.map((day) => (
        <div key={day.day} role="group" aria-label={dayLabel(day.at, today)} className="flex flex-col">
          <div data-recent-day-label="" className="mt-3 flex h-7 items-center px-2.5 text-[12px] text-sidebar-ink-secondary">{dayLabel(day.at, today)}</div>
          {day.entries.map((entry) => {
            const bot = bots.find((candidate) => candidate.id === entry.botId)!;
            const current = activeView === "chat" && selectedId === bot.id && bot.threadId === entry.task.threadId;
            return <RecentThreadRow key={`${entry.botId}:${entry.task.threadId}`} bot={bot} task={entry.task} current={current} now={now} />;
          })}
        </div>
      ))}
      <button type="button" data-recent-view-all="" onClick={openCommandPalette}
        className="mt-1 flex min-h-8 items-center rounded-lg px-2.5 text-left text-[13px] text-sidebar-ink-secondary outline-none hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:ring-1 focus-visible:ring-accent/60">
        {t("sidebar.recents.viewAll")}
      </button>
    </section>
  );
}
