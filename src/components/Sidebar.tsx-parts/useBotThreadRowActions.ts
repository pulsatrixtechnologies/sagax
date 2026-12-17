// One bot's thread row actions (open, rename, regenerate the title, delete,
// move, archive, pin, snooze, link, open beside, make confidential), the
// ones SidebarThreadRow takes. The bot's own thread tree (BotThreadList)
// and the recents across bots (RecentThreads, interface presets lot D2)
// both use them, so a row does the same thing in either list.
import { useMemo, useRef } from "react";
import { llmThreadTitlesEnabled } from "@/lib/feature-flags";
import { openSideThread } from "@/lib/side-thread";
import { useShowThreads } from "@/lib/thread-preferences";
import { navigate } from "@/lib/view-transitions";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useThreadPrefetch, type ThreadPrefetchIntent } from "@/state/thread-prefetch";

/** One set of row actions per bot, so memoized rows skip the list's renders;
 * they read the bot as it is when used. */
export function useBotThreadRowActions(bot: Bot) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const generatedTitles = useStoreSelector((current) => llmThreadTitlesEnabled(current.config));
  const latest = useRef(bot);
  latest.current = bot;
  const botId = bot.id;
  const prefetch = useThreadPrefetch();
  return useMemo(() => {
    type Row = { threadId: string };
    const patch = (task: Row, change: Extract<Parameters<typeof dispatch>[0], { type: "updateTask" }>["patch"]) => dispatch({ type: "updateTask", botId, threadId: task.threadId, patch: change });
    return {
      onPrefetch: prefetch ? (task: Row, intent: ThreadPrefetchIntent) => {
        if (intent === "hover") prefetch.hover(task.threadId);
        else if (intent === "leave") prefetch.leave(task.threadId);
        else prefetch.focus(task.threadId);
      } : undefined,
      onSelect: (task: Row) => navigate(() => { if (task.threadId !== latest.current.threadId) dispatch({ type: "switchTask", botId, threadId: task.threadId }); else dispatch({ type: "select", id: botId }); }),
      onRename: (task: Row, title: string) => dispatch({ type: "renameTask", botId, threadId: task.threadId, title }),
      onRegenerateTitle: generatedTitles ? (task: Row, onSettled: (ok: boolean) => void) => dispatch({ type: "regenerateTaskTitle", botId, threadId: task.threadId, onSettled }) : undefined,
      onDelete: (task: Row) => dispatch({ type: "deleteTask", botId, threadId: task.threadId }),
      onMove: (task: Row, projectId: string | null) => patch(task, { projectId }),
      onArchive: (task: Row, archivedAt: number | null) => patch(task, { archivedAt }),
      onPin: (task: Row, pinned: boolean) => patch(task, { pinned }),
      onSnooze: (task: Row, snoozedUntil: number | null) => patch(task, { snoozedUntil }),
      onLink: (task: Row, link: string | null) => patch(task, { link }),
      // Open beside is a threads-shown way in; one conversation has no side column (#2081).
      onOpenAside: showThreads ? (task: Row) => openSideThread({ botId, threadId: task.threadId }) : undefined,
      onMakeConfidential: (task: Row) => dispatch({ type: "makeTaskConfidential", botId, threadId: task.threadId }),
    };
  }, [botId, dispatch, generatedTitles, prefetch]);
}
