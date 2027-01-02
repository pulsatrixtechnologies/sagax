import { t } from "@/lib/i18n";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { useShowThreads } from "@/lib/thread-preferences";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import { viewerActorId } from "@/lib/viewer";
import { startNewTopic, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";
import type { AttentionThread } from "@/components/SidebarBotActivity";

/** A conversation New opened that nothing was ever written in: New comes back
 * to it instead of leaving one behind at each click, and the lists skip it. */
export const isBlankConversation = (task: AttentionThread["task"] | NonNullable<Bot["tasks"]>[number]) => task.updatedAt === task.createdAt && task.archivedAt === undefined && !task.busy && !task.unread
  && !task.pinned && !task.projectId && !task.openedBy && !task.confidential && threadTitleForDisplay(task.title) === t("task.newShort");

/** New, as Claude's: a new conversation with the bot on screen (else the
 * person's Primary Bot), whose home greets them and offers "To:" to choose
 * another bot (lot D3d, GreetingHome). Threads shown: a new thread; one
 * conversation: a fresh topic. No bot yet: the compose picker. */
export function useNewConversation(onCompose: () => void): () => void {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  // Read the latest tasks on demand without subscribing the shell to every message.
  const getState = useStoreGetter();
  return () => {
    const state = getState();
    const viewer = viewerActorId(state.config);
    const bot = state.bots.find((candidate) => candidate.id === state.selectedId && !candidate.hidden)
      ?? state.bots.find((candidate) => !candidate.hidden && isViewersPrimaryBot(candidate, viewer));
    if (!bot) onCompose();
    else if (showThreads) {
      const blank = bot.tasks?.find(isBlankConversation);
      if (!blank) dispatch({ type: "newTask", botId: bot.id });
      else if (blank.threadId === bot.threadId) dispatch({ type: "select", id: bot.id });
      else dispatch({ type: "switchTask", botId: bot.id, threadId: blank.threadId });
    }
    else startNewTopic(dispatch, bot);
  };
}
