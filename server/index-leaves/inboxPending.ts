// @ts-nocheck
/** inboxPending (#1388). Pure move from server/index.ts. */
import { describeApproval } from "../../shared/approval-describe.ts";
import { inboxKey } from "../../shared/approvals-inbox.ts";
import { handedRows, type HandedDeps } from "../approvals/handed-rows.ts";
import { openHandedCardRows } from "../messages/message-db.ts";
import { adminViewCard } from "../approvals/admin-approval-views.ts";
import { todayRows, type TodayDeps } from "../approvals/today-rows.ts";
import { roomCardAsker } from "../turns/room-work-asker.ts";
import { isSurfaceBot } from "../temporary-agents.ts";
export type Host = Record<string, any>;

/** The Today rows' view of the host for one viewer (#2689): their own
 * conversations only, as the conversation itself would show them. */
export function todayDepsFor(host: Host, auth: RequestAuth, viewer: InboxViewer): TodayDeps {
  const approvalViewer = host.viewerForApproval(auth);
  const viewerId = host.channelFilterViewerId(auth);
  // lot S1: a surface bot's rows are its host product's, never on Today
  const shown = (bot) => (bot && !isSurfaceBot(bot) ? bot : undefined);
  return {
    bots: () => host.store.bots.filter((bot) => shown(bot)),
    bot: (id) => shown(host.store.bot(id)),
    threads: (botId) => {
      const tasks = host.store.tasks(botId);
      const main = host.store.bot(botId)?.threadId;
      return main && !tasks.some((task) => task.threadId === main) ? [...tasks, { threadId: main }] : tasks;
    },
    messages: (threadId) => host.store.messagesFor(threadId),
    isViewers: (bot, threadId) => {
      if (viewerId && !host.botThreadReadable(bot, threadId, viewerId, "thread.read")) return false;
      if (!host.sharedMembership()) return true;
      return host.approvalOwnerId(bot, threadId) === viewer.principalId || host.threadStarters.get(threadId) === viewer.principalId;
    },
    proposals: () => host.proactiveProposals.open(),
    // #4234: a routine run's form waits on the person until it is answered
    forms: () => host.routines?.runForms?.() ?? [],
    project: (threadId, message) => host.projectMessages(threadId, [message], approvalViewer)[0],
    // #3542: what is open, found by the store's indexes: no transcript is
    // read, whatever the length of the person's history
    open: {
      rows: () => host.openWaitingRowCandidates(),
      asks: (threadId, from, to) => host.askRowsBetween(threadId, from, to),
      wroteAfter: (threadId, at) => host.personWroteAfter(threadId, at),
      message: (threadId, messageId) => host.readOneMessage(threadId, messageId) ?? undefined,
    },
  };
}

/** #9864: what the handed cards' rows see of the host for one viewer. */
function handedDepsFor(host: Host, auth: RequestAuth, viewer: InboxViewer): HandedDeps {
  const approvalViewer = host.viewerForApproval(auth);
  const viewerId = host.channelFilterViewerId(auth);
  const task = (botId: string, threadId: string) => {
    const group = host.store.groupByThread(threadId);
    return group ? host.store.groupTasks(group.id).find((row) => row.threadId === threadId)
      : host.store.taskByThread(botId, threadId);
  };
  return {
    rows: () => openHandedCardRows(),
    bot: (threadId, message) => {
      const bot = host.botForApproval(threadId, message);
      if (!bot || isSurfaceBot(bot)) return undefined;
      const known = host.store.groupByThread(threadId)?.threadId === threadId || bot.threadId === threadId || task(bot.id, threadId);
      return known && !task(bot.id, threadId)?.archivedAt ? bot : undefined;
    },
    path: (threadId) => host.store.activePath(threadId),
    confidential: (threadId) => host.store.isConfidentialThread(threadId),
    ownerId: (bot, threadId) => host.approvalOwnerId(bot, threadId),
    conversationPerson: (bot, threadId) => host.store.groupByThread(threadId)
      ? host.threadStarters.get(threadId)
      : host.attentionPerson(bot, threadId) ?? host.threadStarters.get(threadId),
    // an organization server keeps no sign-in list: sharedMembership is false there
    shared: () => host.teamMemoryShared(),
    isViewer: (person) => person.toLowerCase() === viewer.principalId.toLowerCase()
      || (auth.kind === "session" && (person === host.personKey(auth.session) || person === host.legacyPersonKey(auth.session))),
    roomAsker: (threadId, message) => roomCardAsker(host, threadId, message),
    mayAnswer: (threadId, person = viewerId) => host.viewerMayAnswerOnThread(threadId, person),
    place: (bot, threadId) => {
      const group = host.store.groupByThread(threadId);
      const title = task(bot.id, threadId)?.title;
      const routineName = group ? undefined : host.routineNameOfThread(bot.id, threadId);
      return {
        ...(group ? { roomName: group.name } : {}),
        ...(title && title !== bot.name ? { threadTitle: String(title).slice(0, 200) } : {}),
        ...(routineName ? { routineName: routineName.slice(0, 200) } : {}),
      };
    },
    project: (threadId, message) => host.projectMessages(threadId, [message], approvalViewer)[0],
  };
}

/** The addressee's own copy of a request they cannot open at the source.
 * Undefined when there is no live mirror they may answer. The source
 * conversation stays private. */
function addressedMirror(host: Host, viewerId: string, viewer: InboxViewer, threadId: string, card: { approvalDestination?: { threadId: string; messageId: string }; requestId?: string }, ownerId: string, approvalViewer: unknown) {
  const target = card.approvalDestination;
  if (!target || ownerId !== viewer.principalId) return undefined;
  const targetBot = host.store.botByThread(target.threadId);
  const mirror = targetBot && host.readOneMessage(target.threadId, target.messageId);
  if (!targetBot || !mirror?.card?.requestId || !host.viewerMayAnswerOnThread(target.threadId, viewerId)) return undefined;
  const source = host.originApprovals.sourceFor(target.threadId, mirror.card.requestId);
  if (!source || source.threadId !== threadId || source.requestId !== card.requestId) return undefined;
  const shown = host.projectMessages(target.threadId, [mirror], approvalViewer)[0];
  if (!shown) return undefined;
  return { shown, chatTarget: { botId: targetBot.id, threadId: target.threadId, cardId: target.messageId } };
}

export function createInboxPending(getHost: () => Host): any {
function inboxPending(auth: RequestAuth, viewer: InboxViewer) {
  const host = getHost();
  const approvalViewer = host.viewerForApproval(auth);
  const viewerId = host.channelFilterViewerId(auth);
  const out: InboxApproval[] = [];
  let adminTargets: Map<string, NonNullable<InboxApproval["chatTarget"]>> | undefined;
  for (const { bot, threadId, message, card, question } of host.pendingInboxCards()) {
    const confidential = host.store.isConfidentialThread(threadId);
    const ownerId = host.cardAnswererId(bot, threadId, card);
    const group = host.store.groupByThread(threadId);
    const readable = !viewerId || (group && card.lidReturn
      ? host.groupVisible(group, viewerId)
      : host.botThreadReadable(bot, threadId, viewerId, "thread.read"));
    const org = !question && card.adminApproval && host.IDENTITY.kind === "perspicax";
    if (isSurfaceBot(bot) && !org) continue;
    let scope: InboxScope = "mine";
    let shown: Message | undefined;
    let chatTarget: InboxApproval["chatTarget"];
    if (question) {
      // a question is the person's who asked it (its thread's starter or
      // requester), else the bot owner's; never an admin's by rank.
      // Someone who cannot read the source still receives their own copy.
      if (!readable) {
        const copy = addressedMirror(host, viewerId, viewer, threadId, card, ownerId, approvalViewer);
        if (!copy) continue;
        if (host.cardAnswerRefusal(auth, threadId, card.requestId!, "answer")) continue;
        const roomVerdict = host.roomAskAnswerFor?.(auth, threadId, card.requestId!) ?? { kind: "other" };
        if (roomVerdict.kind === "refused") continue;
        shown = copy.shown;
        chatTarget = copy.chatTarget;
      } else {
        // #4219: a keyed card of a room waits on its people, or its addressee
        const roomVerdict = host.roomAskAnswerFor?.(auth, threadId, card.requestId!) ?? { kind: "other" };
        if (roomVerdict.kind === "refused") continue;
        const known = [host.threadStarters.get(threadId), host.cardRequesterKey(threadId, card.requestId!)].filter((person): person is string => Boolean(person));
        const asks = roomVerdict.kind === "allowed" || (host.sharedMembership() && known.length
          ? known.includes(viewer.principalId) || (auth.kind === "session" && (known.includes(host.personKey(auth.session)) || known.includes(host.legacyPersonKey(auth.session))))
          : ownerId === viewer.principalId || !host.sharedMembership());
        if (!asks || host.cardAnswerRefusal(auth, threadId, card.requestId!, "answer")) continue;
        shown = host.projectMessages(threadId, [message], approvalViewer)[0];
      }
    } else if (org) {
      if (confidential || host.adminApprovalCheck(auth, threadId, card.requestId!, card) !== "admin"
        || host.cardAnswerRefusal(auth, threadId, card.requestId!, "allow")) continue;
      scope = "org";
      // Use the same masked card as the approver's copy in their Primary Bot.
      const { approvalOrigin: _origin, ...masked } = adminViewCard(threadId, message);
      shown = { id: message.id, at: message.at, role: message.role, kind: message.kind,
        card: { ...masked, requestId: card.requestId!, allowKey: card.allowKey } };
      if (!adminTargets) {
        adminTargets = new Map();
        const home = host.primaryBotPlace(viewer.principalId, false);
        if (home) {
          for (const row of host.openRequestCardRows()) {
            const origin = row.message.card?.approvalOrigin;
            if (row.threadId === home.threadId && origin?.admin) {
              adminTargets.set(inboxKey(origin.threadId, origin.messageId), { botId: home.botId, threadId: home.threadId, cardId: row.message.id });
            }
          }
        }
      }
      chatTarget = adminTargets.get(inboxKey(threadId, message.id));
    } else {
      const team = host.teamMemoryMemberMayAnswer(threadId, card, viewer.principalId, bot.id);
      if (ownerId !== viewer.principalId && !team) continue;
      const canRead = team ? host.teamMemoryThreadReadable(bot, threadId, viewerId) : readable;
      if (host.adminApprovalCheck(auth, threadId, card.requestId!, card) === "refused"
        || host.cardAnswerRefusal(auth, threadId, card.requestId!, "allow")
        || host.approvalAnswerRefusal(auth, threadId, card.requestId!)) continue;
      if (card.teamMemoryRequest) scope = "team";
      if (canRead && host.viewerMayAnswerOnThread(threadId, viewerId)) {
        shown = host.projectMessages(threadId, [message], approvalViewer)[0];
      } else {
        const copy = addressedMirror(host, viewerId, viewer, threadId, card, ownerId, approvalViewer);
        if (!copy) continue;
        shown = copy.shown;
        chatTarget = copy.chatTarget;
      }
    }
    if (!shown || !question && !shown.card?.requestId) continue;
    const type = host.approvalTypeOf(card);
    const kind: InboxKind = question ? "question"
      : type === "skill" || type === "routine" || type === "profile" || type === "model" || type === "team_setup" ? "proposal" : "permission";
    const servedCard = shown.card ?? card;
    const tool = servedCard.mcpTool ?? servedCard.tool;
    const described = kind === "permission" && tool ? describeApproval(String(tool), servedCard.toolInput ?? servedCard.subtitle, servedCard.toolHints) : undefined;
    const needsKey = kind !== "question" ? Boolean(host.stepUpGate(viewer.principalId, threadId, card.requestId!, "allow", {}, undefined)) : false;
    const owner = host.IDENTITY.kind === "perspicax" ? host.inboxPersonName(ownerId) : undefined;
    const title = !readable ? undefined : group ? host.store.groupTasks(group.id).find((task) => task.threadId === threadId)?.title : host.store.taskByThread(bot.id, threadId)?.title;
    // 2026-11-04: a routine run's card names its routine (the run's hidden task)
    const routineName = readable && !group && !confidential ? host.routineNameOfThread(bot.id, threadId) : undefined;
    out.push({
      key: inboxKey(threadId, card.requestId!),
      threadId,
      requestId: card.requestId!,
      messageId: message.id,
      ...(chatTarget ? { chatTarget } : {}),
      botId: bot.id,
      botName: bot.name,
      ...(group && readable ? { roomName: group.name } : {}),
      ...(title && !confidential ? { threadTitle: String(title).slice(0, 200) } : {}),
      ...(routineName ? { routineName: routineName.slice(0, 200) } : {}),
      scope,
      kind,
      at: message.at,
      ...(described?.risk ? { risk: described.risk } : card.plain?.risk ? { risk: card.plain.risk } : {}),
      ...(tool && kind === "permission" ? { tool: String(tool).slice(0, 200) } : {}),
      ...(servedCard.toolHints ? { toolHints: servedCard.toolHints } : {}),
      decidable: true,
      ...(owner && scope !== "mine" ? { ownerName: owner } : {}),
      ...(needsKey ? { needsKey: true } : {}),
      bulk: chatTarget ? "special" : host.inboxBulkVerdict(threadId, card, kind, needsKey),
      ...(servedCard.ownerRule && servedCard.ownerRule.from !== "admin" ? {
        alwaysRule: servedCard.ownerRule.description,
        alwaysKind: [servedCard.ownerRule.tool, Object.keys(servedCard.ownerRule.scope ?? {}).sort().join(","), servedCard.ownerRule.destructive ?? "", servedCard.ownerRule.from ?? ""].join("|")
      } : {}),
      ...(confidential ? { confidential: true } : {}),
      ...(kind !== "question" ? { destination: host.inboxDestination(bot, card) } : {}),
      message: shown
    });
  }
  // #2689: the bots' "needs you" cards and proactive proposals, in the same box
  out.push(...todayRows(todayDepsFor(host, auth, viewer)));
  // #9864: the work handed to this person (a sign-in, a key) that nothing above lists
  out.push(...handedRows(handedDepsFor(host, auth, viewer), out));
  return out.sort((a, b) => a.at - b.at);

}
  return inboxPending;
}
