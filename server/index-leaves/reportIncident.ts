// @ts-nocheck
/** reportIncident (#1388). Pure move from server/index.ts. */
import { roomIncidentAudience, roomTurnNode } from "./roomIncidentAudience.ts";
import { isRoom } from "../rooms/room-ask-cards.ts";
import { admit } from "../admission.ts";
import { reportBackgroundError } from "../background-error.ts";
import { DATA_DIR } from "../config.ts";
import { deliverableNotification } from "../notify.ts";
import { appendProblem, problemReason } from "../org/org-problem-log.ts";
import { chiefForBot, chiefForPerson, incidentChip, INCIDENTS_THREAD_TITLE, incidentText } from "../peers/incidents.ts";
import { incidentIsOps } from "../peers/ops-incidents.ts";
import { canAccessBot } from "../peers/peer-roster.ts";
import { redactSecretsInText } from "../redact.ts";
import { OPS_INCIDENTS_THREAD_TITLE } from "../../shared/signal-levels.ts";
import { CONFIDENTIAL_INCIDENT_TEXT } from "../threads/confidential-threads.ts";
import { queueSteeredMessage } from "../turns/steer-queue.ts";
import type { SetOffBy } from "./botmailConfined.ts";
export type Host = Record<string, any>;

// A card resume may have no live admission. The runtime root keeps the
// original message id even if the access speaker now reflects a later line.
function roomInitiator(host: Host, threadId: string, botId: string): string | undefined {
  const admitted = host.groupApprovalRequests.get(threadId);
  const node = admitted ? undefined : roomTurnNode(host, threadId, botId);
  const root = node?.parentId ? host.coordinator.node(node.rootId) : node;
  const messageId = admitted?.messageId ?? (root?.threadId === threadId ? root.request : undefined);
  const speaker = host.turnSpeakers.get(threadId);
  if (messageId) {
    const line = host.store.messagesFor(threadId).find((row) => row.id === messageId);
    if (line?.sender?.id) return line.sender.id;
  }
  // Triggers can survive a previous turn on this thread.
  if (speaker?.origin === "person") return speaker.principalId;
  const trigger = host.turnTriggers.get(threadId);
  if (admitted) return trigger?.kind === "owner" ? host.localPrincipalId() : trigger?.principalId;
  if (speaker?.origin === "peer") return speaker.principalId || host.peerOwnerPrincipal(speaker);
  if (speaker?.origin === "owner-routine") return speaker.principalId;
  if (trigger?.kind === "routine") return trigger.runAsPrincipalId;
  const sourceBotId = node?.parentId ? host.coordinator.node(node.parentId)?.botId : trigger?.botId;
  if (sourceBotId) {
    const source = host.store.bot(sourceBotId);
    if (source) return host.effectiveBotOwner(source);
  }
}

export function createReportIncident(getHost: () => Host): any {
function reportIncident(input: { kind: IncidentKind; bot: BotRecord; threadId: string; detail: string; routine?: { routineId: string; runAs?: string }; run?: Incident["run"]; title?: string; setOffBy?: SetOffBy }): void {
  const host = getHost();
  const { bot, threadId } = input;
  const task = host.store.taskByThread(bot.id, threadId);
  const group = host.store.groupByThread(threadId);
  const org = host.IDENTITY.kind === "perspicax";
  const botOwner = String(host.effectiveBotOwner(bot) ?? "").trim().toLowerCase();
  let roomAudience: string[] | undefined;
  if (org && isRoom(group)) {
    const principal = input.routine
      ? host.effectiveRunAs({ botId: bot.id, runAs: input.routine.runAs })
      : roomInitiator(host, threadId, bot.id);
    roomAudience = roomIncidentAudience(host, group, principal);
  }
  const recipients = roomAudience ?? [org && task ? host.privateThreadOwner(task, botOwner) : botOwner];
  const attribution = {
    ownerPrincipalId: host.effectiveBotOwner(bot) || null,
    personPrincipalId: recipients.length === 1 ? recipients[0] || null : null,
    ...(roomAudience ? { roomAudience } : {}),
  };
  // A confidential thread's incident carries no text: no title, request,
  // reply, cause or reason, in the console's problem log or anywhere else,
  // and it reaches the thread's owner only, never a Primary Bot's thread.
  if (task?.confidential === true) {
    void appendProblem(DATA_DIR, {
      kind: input.kind, botId: bot.id, botName: bot.name, ...attribution, threadId,
      title: null, engine: (task.modelSelection ?? bot.modelSelection)?.instanceId ?? null,
      detail: CONFIDENTIAL_INCIDENT_TEXT
    }).catch(reportBackgroundError);
    if (host.incidentLedger.note(threadId).muted) return;
    if (input.kind === "could-not-start" || input.kind === "routine-failed") return;
    host.notify(deliverableNotification("incident", bot, threadId, CONFIDENTIAL_INCIDENT_TEXT, { avatarUrl: bot.avatarUrl }));
    return;
  }
  // The console's Overview and Incidents (server/org/org-problem-log.ts): every
  // incident, before the delegation and storm rules below decide who hears.
  const failedCause = input.kind === "failed" ? host.latestFailedTurnCause(threadId) : null;
  void appendProblem(DATA_DIR, {
    kind: input.kind, botId: bot.id, botName: bot.name, ...attribution, threadId,
    // a run names itself: the thread it reported into may be a conversation's. A conversation's own title is words
    // of its person and is never stored here: the reader takes it from the conversation (readProblems)
    title: input.title ?? group?.name ?? null,
    engine: (task?.modelSelection ?? bot.modelSelection)?.instanceId ?? null,
    ...(input.routine ? { routineId: input.routine.routineId, ...(input.routine.runAs ? { runAsPrincipalId: input.routine.runAs } : {}) } : {}),
    // The reason code may read the turn's last reply (a provider error the
    // engine printed as text, "429 Too Many Requests"); only the cause row
    // or the stop reason is stored, never a message text (decision T7).
    ...(failedCause === null && input.kind === "failed" ? { reason: problemReason("failed", `${input.detail} ${host.incidentContext(threadId).lastReply ?? ""}`) } : {}),
    detail: redactSecretsInText(failedCause ?? input.detail)
  }).catch(reportBackgroundError);
  // #3581: a failed or stalled turn of an AI client's conversation starts
  // no Primary Bot report: the client reads the failure in its own answer.
  // The problem log above keeps it. A routine's, a wake's and a job a bot
  // opened on itself keep their report below.
  if ((input.kind === "failed" || input.kind === "stalled") && host.relayViaOf?.(bot.id, threadId) === "mcp") return;
  // A thread another bot opened and is watching is that bot's to handle:
  // the delegator is woken with the failure already (wakeDelegationSource).
  // A thread running coordinated work is its requester's to handle: the
  // runtime reports the failure there (the report hook). Since every turn
  // opens a root, a live root of the thread's own is no longer such work:
  // only an assigner still awaiting it is (upstream a5b2e437fd).
  if (task?.openedBy?.delegationId || host.delegationWatch.has(threadId) || host.coordinator.assignerOf(threadId)) return;
  const incident: Incident = {
    kind: input.kind,
    bot,
    threadId,
    title: input.title ?? task?.title ?? null,
    room: group?.name ?? null,
    detail: redactSecretsInText(input.detail),
    ...(input.run ? { run: input.run } : {}),
    ...host.incidentContext(threadId)
  };
  const count = host.incidentLedger.note(threadId);
  // a crash loop is one incident, not a storm
  if (count.muted) return;
  // One problem and one storm count per failure. Each recipient uses
  // the private conversation delivery path (D-20261210-003).
  for (const person of recipients) deliver(person);

  function deliver(person: string) {
    const chief = person !== botOwner
      ? chiefForPerson(host.store.primaryBotOf(person), bot)
      : chiefForBot(host.store.bots, bot, org ? (candidate) => host.primaryBotSameOwner(candidate, bot) : undefined);
    // A run that could not start and a failed routine have already buzzed
    // the person (turn-failed, routine-failed) by the time they get here; a
    // failure or stall mid-run has not. One notification per failure, never two.
    const alreadyNotified = input.kind === "could-not-start" || input.kind === "routine-failed";
    const tellThePerson = () => {
      if (alreadyNotified) return;
      const note = deliverableNotification("incident", bot, threadId, incidentChip(incident), {
        avatarUrl: bot.avatarUrl,
        ...(group ? { group: { id: group.id, name: group.name } } : {})
      });
      if (note) host.notify(roomAudience ? { ...note, audience: [person] } : note);
    };
    // no Primary Bot on duty, or the Primary Bot itself broke: the person is next
    if (!chief) {
      tellThePerson();
      return;
    }
    // #2695: engine and provider noise is an ops incident: one line in the
    // Primary Bot's "Ops incidents" thread, no chief turn, no push. "Team
    // incidents" keeps what needs a decision.
    if (incidentIsOps(input.kind, `${input.detail} ${incident.lastReply ?? ""}`)) {
      const ops = host.store.tasks(chief.id).find((candidate) => candidate.title === OPS_INCIDENTS_THREAD_TITLE && !candidate.archivedAt)
        ?? host.store.createTask(chief.id, OPS_INCIDENTS_THREAD_TITLE, false, undefined, { botId: chief.id, name: chief.name, at: Date.now() });
      if (ops && ops.threadId !== threadId) {
        host.store.appendMessage(ops.threadId, {
          role: "bot",
          kind: "activity",
          tool: { name: incidentChip(incident), ok: false },
          threadRef: { botId: bot.id, threadId, title: task?.title ?? (group ? group.name : `${bot.name}'s conversation`) }
        });
      }
      return;
    }
    // The report reads what the failed turn said: after a confined one it is
    // confined, in a conversation the other reports do not read.
    const by = input.setOffBy ?? { threadId };
    const setOff = host.botmailConfined.setOff(by);
    const source = setOff.confined === true ? host.botmailConfined.openingSource(by) : undefined;
    const incidents = host.store.tasks(chief.id).find((candidate) => candidate.title === INCIDENTS_THREAD_TITLE && !candidate.archivedAt && candidate.openedBy?.confined === setOff.confined
      && (setOff.confined !== true || (source && candidate.openedBy.source === source)))
      ?? host.store.createTask(chief.id, INCIDENTS_THREAD_TITLE, false, undefined, { botId: chief.id, name: chief.name, at: Date.now(), ...setOff, source });
    if (!incidents || incidents.threadId === threadId) {
      tellThePerson();
      return;
    }
    host.store.appendMessage(incidents.threadId, {
      role: "bot",
      kind: "activity",
      tool: { name: incidentChip(incident), ok: false },
      threadRef: { botId: bot.id, threadId, title: task?.title ?? (group ? group.name : `${bot.name}'s conversation`) }
    });
    // The report asks for a retry only where retry_thread would accept one:
    // the person rule that route applies (D-20261210-012), from a turn that
    // may hand work out.
    const text = incidentText(incident, count, canAccessBot(chief, bot) && !setOff.confined);
    // the report carries the broken bot's name as its provenance: it is about
    // that bot's work and nobody was at the keyboard; `incident` marks it as
    // the harness's report about that thread (turnAnswers, incidentRefused)
    const peerAsk = { botId: bot.id, name: bot.name, unattended: true,
      incident: { threadId, ...(alreadyNotified ? { notified: true } : {}) } };
    // The incidents thread is reused, so the previous report may still be
    // running there. This report waits in the same queue until the Chief is free.
    const decision = admit("incident", {}, {
      threadBusy: host.threadBusy(chief.id, incidents.threadId),
      atCapacity: host.botAtThreadCapacity(chief.id),
      groupTurn: Boolean(host.activeGroupTurnForBot(chief.id))
    });
    if (decision.action === "queue") {
      queueSteeredMessage(chief.id, incidents.threadId, text, { reason: decision.reason, unattended: true, peerAsk, ...setOff });
      return;
    }
    void host.startTurn(chief.id, text, { threadId: incidents.threadId, unattended: true, peerAsk, ...setOff }).catch((error) => {
      host.incidentRefused(chief, incidents.threadId, [peerAsk], error instanceof Error ? error.message : String(error));
    });
  }
}
  return reportIncident;
}
