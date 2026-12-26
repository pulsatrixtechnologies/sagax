import { useState } from "react";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { equalRows, peerBots } from "@/state/view-slices";
import { api, currentTaskBot, visibleMessages, type Bot, type Group } from "@/state/store";
import { activeLocale, t } from "@/lib/i18n";
import { isListedBotThread, personThreads, backgroundThreads, type ThreadListChoice } from "../../../shared/background-threads";
import { keepWhenHidingSettled, orderedThreadList, SidebarThreadRow, stampClock, threadRecency, useRelativeNow, visibleSidebarThreads } from "../SidebarThreadRow";
import { roomThreadRows } from "../SidebarBotActivity";
import { useHideSettledThreads } from "@/lib/hide-settled-threads";
import { usePersonWorkThreads } from "@/lib/person-work-threads";
import { useSidebarBotThreads } from "@/lib/sidebar-bot-threads";
import { liveActivityLabel } from "@/lib/live-activity";
import { ultracodeFromSelection } from "@/lib/ultracode-chrome";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { useAdvancedMode } from "@/lib/interface-mode";
import { newThreadChoices } from "@/lib/confidential-thread";
import { personPickerThreads } from "@/lib/person-threads";
import { folderUnreadThreadIds, markFolderRead, markGroupFolderRead } from "@/lib/folder-read";
import { NewTaskFolderDialog } from "../NewTaskFolderDialog";
import { VirtualRow } from "../VirtualRow";
import { useBotThreadRowActions } from "./useBotThreadRowActions";
import { usePersonThreadRowActions, useRoomThreadRowActions } from "./useGroupThreadRowActions";
import { SIDEBAR_THREAD_ROW_ESTIMATE, useRevealedThreadRow, type ThreadTreeTask, ThreadTree } from "./ThreadTree";
import { botListedThreads, useBulkThreadActions, type BulkThreadOwner } from "./bulkThreadActions";
import type { SidebarDensity } from "@/lib/sidebar-preferences";

/** Sidebar mode: the threads under a bot, a room or a person nest the way
 * Grok Bot and Cursor nest threads under a project: each title starts under
 * the middle of the row's avatar (36px comfortable, 28px compact), inside
 * the name column, so the title keeps the width and the hierarchy still
 * reads (the maintainer, 2026-11-04: under the name, titles truncated after a few
 * words). The row's own pl-6 adds to this margin. Same for every kind of row. */
export function threadListIndent(density: SidebarDensity): string {
  return density === "tight" ? "ml-3" : density === "compact" ? "ml-4" : "ml-5";
}

export function GroupThreadList({ group, selected, density = "comfortable", query = "" }: { group: Group; selected: boolean; density?: SidebarDensity; query?: string }) {
  const state = useStoreSelector((current) => ({
    bots: peerBots(current),
    revealThread: current.revealThread,
  }), (a, b) => equalRows(a.bots, b.bots) && Object.is(a.revealThread, b.revealThread));
  const now = useRelativeNow();
  const [showAll, setShowAll] = useState(false);
  const tasks = roomThreadRows(group, state.bots);
  const hideSettled = useHideSettledThreads();
  const visible = orderedThreadList(visibleSidebarThreads(tasks, group.threadId, query, [], showAll, undefined, hideSettled));
  const listCount = hideSettled ? tasks.filter((task) => keepWhenHidingSettled(task, group.threadId)).length : tasks.length;
  useRevealedThreadRow(state.revealThread, selected ? group.threadId : null);
  // One set of row actions per room, the ones its rows have in every list.
  const actions = useRoomThreadRowActions(group);
  const locale = activeLocale();
  return <div className="mb-2 space-y-0.5" role="group" aria-label={t("task.namedList", { name: group.name })}>
    {visible.map((task) => <VirtualRow key={task.threadId} rowKey={`thread:${density}:${task.threadId}`} initiallyShown eager={task.threadId === group.threadId} estimate={SIDEBAR_THREAD_ROW_ESTIMATE}>
      <SidebarThreadRow task={task} ownerId={group.id} current={selected && task.threadId === group.threadId} compact={density === "compact" || density === "tight"}
        now={stampClock(threadRecency(task), now)} locale={locale} {...actions} />
    </VirtualRow>)}
    {!query && !showAll && listCount > visible.length && <button type="button" onClick={() => setShowAll(true)} className="pl-6 pr-3 py-1.5 text-[11px] text-sidebar-ink-secondary hover:text-sidebar-ink">{t("task.showAll", { count: listCount })}</button>}
  </div>;
}

/** The thread tree under one bot row (Settings > Threads location > In the
 * sidebar). */
export function BotThreadList({ bot, selected, density = "comfortable", query = "", hidden = false }: {
  bot: Bot; selected: boolean; density?: SidebarDensity; query?: string; hidden?: boolean;
}) {
  const dispatch = useStoreDispatch();
  const pendingQueued = useStoreSelector((current) => current.pendingQueued);
  // The person's own conversations (shared/background-threads.ts): a
  // routine run, a hand-off, a thread a bot opened or an AI client's never
  // shows here; the selected one stays reachable. "Show background" lists them.
  // With Settings > Appearance > Sidebar "Person-work threads" or "Show Bot
  // threads" on (both off by default), a hand-off and a thread a bot opened
  // are rows here (#5289, D-20261127-040). Person-work alone lists them as
  // regular rows; Show Bot threads alone keeps them in their own six (apart).
  const listChoice: ThreadListChoice = { botThreads: useSidebarBotThreads(), personWorkThreads: usePersonWorkThreads(), hideSettled: useHideSettledThreads() };
  // Original rows. The tree's default list still clears a sweep archive.
  // Archive all keeps to the person's own threads (botListedThreads).
  const tasks = personThreads(bot.tasks ?? [{ threadId: bot.threadId, title: t("task.newShort"), createdAt: 0 }], bot.threadId, listChoice)
    .map((task) => ({ ...task, queued: Boolean(pendingQueued[task.threadId]?.length) }));
  const apartRows = listChoice.botThreads ? (task: ThreadTreeTask) => isListedBotThread(task, listChoice) : undefined;
  const background = backgroundThreads(bot.tasks ?? [], listChoice);
  // the same live verb the chat pane derives from the visible tail
  // ("Reading a file"), passed to the active thread's row while it works
  const activeActivityLabel = liveActivityLabel(visibleMessages(bot).at(-1));
  // A new thread in a chosen working folder: a host path, so the owner of
  // this computer or an admin, and only in Advanced mode (upstream #2550).
  const canChooseFolder = useOwnerOrAdmin() === true;
  const advanced = useAdvancedMode();
  const [folderDialog, setFolderDialog] = useState(false);
  const confidentialByDefault = useStoreSelector((current) => current.config?.confidentialThreadsByDefault === true);
  const actions = useBotThreadRowActions(bot);
  const bulkActions = useBulkThreadActions();
  const bulkOwner: BulkThreadOwner = { kind: "bot", id: bot.id, tasks: botListedThreads(bot) };
  const bulk = {
    archive: bulkActions.count(bulkOwner, "archive"), delete: bulkActions.count(bulkOwner, "delete"),
    onArchiveAll: () => { void bulkActions.archiveAll(bulkOwner); }, onDeleteAll: () => { void bulkActions.deleteAll(bulkOwner); },
  };
  const rowState = (task: ThreadTreeTask) => {
    const thread = currentTaskBot(bot, task.threadId);
    return {
      busy: thread.busy,
      activity: thread.activity,
      waitingForTeammates: thread.waitingForTeammates,
      ultracode: Boolean(thread.busy && ultracodeFromSelection(thread.modelSelection)),
    };
  };
  return (
    <ThreadTree ownerId={bot.id} ownerName={bot.name} owner="bot" folderOwner={bot} openThreadId={bot.threadId} tasks={tasks} projects={bot.projects ?? []}
      selected={selected} density={density} query={query} hidden={hidden} actions={actions} rowState={rowState} activeActivityLabel={activeActivityLabel} bulk={bulk}
      background={background} apartRows={apartRows} listChoice={listChoice}
      onNew={(projectId) => dispatch({ type: "newTask", botId: bot.id, ...(projectId ? { projectId } : {}) })}
      onNewKind={{ choices: newThreadChoices(confidentialByDefault), create: (confidential) => dispatch({ type: "newTask", botId: bot.id, confidential }) }}
      onNewInFolder={canChooseFolder && advanced ? () => setFolderDialog(true) : undefined}
      onReorder={(projectIds, onSaved, onError) => dispatch({ type: "reorderProjects", botId: bot.id, projectIds, onSaved, onError })}
      canMarkRead={(projectId) => folderUnreadThreadIds(bot, projectId).length > 0}
      markRead={(projectId) => markFolderRead(bot, projectId, api, (updated) => dispatch({ type: "botPatched", bot: updated }))}>
      {folderDialog && <NewTaskFolderDialog bot={bot} onClose={() => setFolderDialog(false)} onReturnFocus={() => {
        document.querySelector<HTMLElement>(`[data-sidebar-bot-row="${CSS.escape(bot.id)}"]`)?.focus();
      }} />}
    </ThreadTree>
  );
}

/** The thread tree under a person's row: a conversation with a person has
 * threads like a bot (server/people/people-dms.ts), with the same rows, menus and
 * folders. No generated title (it would send the pair's words to a model)
 * and no approval refresh (no bot). */
export function PersonThreadList({ group, name, selected, density = "comfortable", query = "", hidden = false }: {
  group: Group;
  /** The person, as their row reads. */
  name: string;
  selected: boolean; density?: SidebarDensity; query?: string; hidden?: boolean;
}) {
  const dispatch = useStoreDispatch();

  const tasks = personPickerThreads(group);
  const actions = usePersonThreadRowActions(group);
  return (
    <ThreadTree ownerId={group.id} ownerName={name} owner="group" folderOwner={group} openThreadId={group.threadId} tasks={tasks} projects={group.projects ?? []}
      selected={selected} density={density} query={query} hidden={hidden} actions={actions}
      onNew={(projectId) => dispatch({ type: "newGroupTask", groupId: group.id, ...(projectId ? { projectId } : {}) })}
      onReorder={(projectIds, onSaved, onError) => dispatch({ type: "reorderProjects", botId: group.id, owner: "group", projectIds, onSaved, onError })}
      canMarkRead={(projectId) => folderUnreadThreadIds(group, projectId).length > 0}
      markRead={(projectId) => markGroupFolderRead(group, projectId, api, (updated) => dispatch({ type: "groupPatched", group: updated }))} />
  );
}
