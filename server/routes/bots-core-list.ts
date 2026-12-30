/**
 * GET /api/bots (#1388 B1). Literal path, ahead of every /api/bots/:id pattern.
 * Never imports server/index.ts.
 */
import { readOneMessage } from "../messages/message-db.ts";
import { memberBot, memberGroup } from "../bots/bot-visibility.ts";
import { peopleDmForViewer } from "../people/people-dms.ts";
import { readDepartmentPlans } from "../rooms/section-context.ts";
import { withoutForeignTeamFields } from "../threads/thread-privacy.ts";

import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import { PASS, type RouteHandler } from "./table.ts";

export function createBotsCoreListRoutes(deps: BotsCoreRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json }) => {
    const {
      store,
      refreshGroupUsage,
      pageSize,
      listedBotVisible,
      publicBotQueuedMessages,
      threadsWithActiveCoordination,
      privateThreads,
      ensureViewerThread,
      wireBot,
      viewerBotActivity,
      listedTasks,
      threadsShownTo,
      wireTask,
      messagePage,
      viewerForApproval,
      threadKeyedForViewer,
      orgVisibleSections,
      groupVisible,
      peopleDmProjection,
      groupReaderId,
      knowsPersonThreads,
      publicGroupState,
      botComputerControlSnapshot,
    } = deps;
    const visible = deps.visibleFor(auth, path);
    const viewerId = deps.viewerId(auth);

    if (method === "GET" && path === "/api/bots") {
      try { refreshGroupUsage(); } catch { /* accounting must not block a snapshot */ }
      const limit = pageSize(url.searchParams.get("messages"));
      if (limit === null) return json(res, 400, { error: "messages must be a non-negative whole number" });
      // wireBot(), not publicBot(): this snapshot answers with the page it
      // was asked for, not the default one. tasks stays explicit, as in
      // publicBot(): wireBot() omits the key entirely for a bot record
      // carrying no tasks, where clients expect [].
      // A member on a workspace with a restricted bot gets only what they may
      // see (bot-visibility.ts); for everyone else these filters keep all.
      // Temporary agents (create_agent) are never listed in the app.
      const shownBots = store.bots.filter((bot) => !bot.temporary && visible.bot(bot.id) && listedBotVisible(bot, viewerId));
      const queued = publicBotQueuedMessages();
      const coordinated = threadsWithActiveCoordination();
      // Organization server: each person opens a bot on their own thread
      // (started for them the first time) and lists only their threads.
      const listed = shownBots.map((bot) => {
        const mine = viewerId && privateThreads() ? ensureViewerThread(bot, viewerId) : undefined;
        const record = mine ? store.projectBotForTask(bot.id, mine) ?? bot : bot;
        const wired = withoutForeignTeamFields(wireBot(record), viewerId, typeof bot.ownerUserId === "string" ? bot.ownerUserId : undefined);
        const tasks = listedTasks(record.threadId, threadsShownTo(bot, store.tasks(bot.id), viewerId));
        // The pinned comparison can be older than the requested transcript page.
        // Resolve it only on this viewer's selected, visible thread.
        const selected = tasks.find((task) => task.threadId === record.threadId);
        const pin = limit !== 0 && selected?.pinnedMessageId && !selected.confidential
          ? readOneMessage(selected.threadId, selected.pinnedMessageId) : null;
        const pinnedWidget = pin?.kind === "widget" && pin.widget?.root.type === "ListView"
          ? deps.projectBotTranscript({ threadId: record.threadId, messages: [pin] }, viewerForApproval(auth)).messages[0]
          : undefined;
        return memberBot({
          ...(pinnedWidget ? { pinnedWidget } : {}),
          ...wired,
          // busy while any of the viewer's threads works, not only the one shown
          ...(viewerId && privateThreads() ? viewerBotActivity(bot, viewerId) : {}),
          tasks: tasks.map((task) => wireTask(task, bot.modelSelection, coordinated, bot)),
          ...messagePage(record.threadId, limit, null, viewerForApproval(auth)),
        }, visible as never);
      });
      return json(res, 200, {
        bots: listed,
        botQueuedMessages: threadKeyedForViewer(visible.everything ? queued : Object.fromEntries(Object.entries(queued).filter(([threadId]) => visible.thread(threadId))), viewerId),
        // #6827: the watch draws the cards the account snapshot carries.
        // Only the cards of the bots this answer lists, whatever else the
        // snapshot holds for other people.
        watchCards: (deps.watchCards?.() ?? []).filter((card) => shownBots.some((bot) => bot.id === card.botId)),
        sections: orgVisibleSections(visible.sections(store.sections), viewerId),
        // Solo: a client that was closed replays the plans it missed. On an
        // organization server the person's synced preferences hold the layout.
        ...(visible.everything && !privateThreads() ? { departmentPlans: readDepartmentPlans() } : {}),
        groups: store.groups.filter((g) => visible.group(g.id) && groupVisible(g, viewerId)).map((g) => {
          // A person conversation opens on the thread this person has open
          // (a client that knows threads), else on its default thread.
          const room = g.peopleDm
            ? peopleDmProjection(g, groupReaderId(auth), knowsPersonThreads(req), { limit, viewer: viewerForApproval(auth) })
            : peopleDmForViewer({ ...publicGroupState(g), ...messagePage(g.threadId, limit, null, viewerForApproval(auth)) }, groupReaderId(auth));
          return visible.everything ? room : memberGroup(room);
        }),
        computerControl: Object.fromEntries(
          shownBots.map((bot) => {
            const snapshot = botComputerControlSnapshot(bot.id);
            return [bot.id, { held: snapshot.held, helpReason: snapshot.helpReason }];
          }),
        ),
      });
    }
    return PASS;
  };
}
