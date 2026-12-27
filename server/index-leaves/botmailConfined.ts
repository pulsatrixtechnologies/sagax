// @ts-nocheck
/** botmailConfined: whether a conversation's turns run confined (no shell, no hand-off, no saved secret).
 *
 * THE RULE, the only place it is written (every site that asks reads it here). A conversation is confined:
 * - while a run a confined trigger started (an email, a phone message) is at work or waiting on it;
 * - while a card drawn or rewritten there meanwhile still waits for its answer;
 * - from the person's answer to anything a confined turn drew for them to act on, until a turn OPENS there on a new
 *   request, after the bot has written something since that answer; what is started from a confined conversation (a
 *   parallel task, the bot's own look into a run that failed) is confined from its start, the same way.
 *
 * A LINE NOTHING PROVES THE SENDER OF (`unproven`: a text, a call known by the number it shows, and what an application
 * the person authorized sends: it is not their word, #9826) opens a confined turn of
 * its own, whatever it says and whenever it starts again. It joins no other turn than one of these, is never a new
 * request that lifts the confinement, and what it asks is asked of the person at every approval level, Full access
 * included (`asks`). An email's turn is refused its shell, a hand-off, a routine or a setting: here each of them is a
 * card in the app instead, once or always (`cards`; request-pipeline/unproven-action.ts, D-20261222-102). What the
 * person allows there and is worked elsewhere (a teammate, a parallel task, a new conversation) asks the same way: the
 * verdict it is handed on with names the source of the line (ConfinedBy). Beside an email's work the email's rule holds.
 *
 * What is an answer is not guessed from the words. The client says which lines the person WROTE (`typed`: the message
 * box, the voice, a text message, the reply of a notification). A line sent without it (`typed: false`: any button,
 * suggestion, task, player, record) is a press: confined when a confined turn has written there since the last line
 * that opened an ordinary turn, and never a new request. A press that names the message it was made on (`pressedOn`) is
 * read by that message instead, however old. A line that says nothing (an older client, the server's own)
 * is read by what it replies to and by the choices suggested under the bot's last words.
 *
 * Only a turn that opens can lift it: whatever else is written meanwhile (words that join the turn under way, a
 * button the device performed, the line of a parallel task, a teammate's aside) belongs to the confined turn. The
 * VERDICT is taken once, as the turn is admitted, and saved on the line that opens it (`confinedOpening`): the same
 * line started again (another account, a resume, the same words sent again) takes it back from there.
 *
 * A turn NO GESTURE of the person started (a wake, a report, a check, a resume, a part handed to another engine) follows
 * what set it off: it is confined when that was, and `setOff` is the one place that says so. Every such start of the
 * server asks it; server/index-leaves/server-starts.guard.test.ts holds the closed list of them.
 *
 * An answer to what a confined turn drew never joins an ordinary turn under way: it waits for its own (`mayJoin`).
 *
 * It follows no turn and reads what is saved (the runs listed on the conversation, the lines of the branch shown and
 * their marks), so it answers the same after the server starts again, however late the answer comes. In memory it keeps
 * only the words an engine is taking into its turn, until their lines are written (`joining`): a server that stops
 * then ends that turn too, and what waited is still in the queue. Whatever it cannot read answers confined. `turn`,
 * `text`: the options and the words of a turn being prepared, whose own line is not written yet
 * (start-turn-prepare-validate.ts asks before start-turn-prepare-admit.ts writes it). */
import { liveCardKind } from "../../shared/live-approval.ts";
import { signInWaits } from "../../shared/sign-in-request.ts";
import { eventSource, fromEvent, MAIL_SOURCE, withMailTool } from "../approvals/mail-rule.ts";
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
import { mailTagTriggerId, ownerRoutineKeepsSecrets, routineRunDefinitions, routineTurnOrigins } from "../routines/routine-origin.ts";
import { listedRun } from "../routines/routine-lookup.ts";
import { confinedByUnproven, notOnlyTheirs, ownWords, queuedLineMarks, sourcesAsOne, unprovenSource, writtenOf, type WrittenBy } from "../messages/written-by.ts";
import { lineSource } from "../messages/work-source.ts";
import { exactCard, offersWider } from "../approvals/unproven-rule.ts";
import { HELD_NOTE } from "../approvals/auto-approve.ts";
import { heardSource, type ConfinedBy } from "../../shared/confined-by.ts";
import type { LineProvenance, WorkSource } from "../../shared/line-provenance.ts";
export type Host = Record<string, any>;

/** What a person answers by a line that replies to it. */
const ASKS = new Set(["options", "signin", "widget"]);
/** What set off a turn that no gesture of the person started. Any one of them confined is enough. */
export interface SetOffBy {
  /** The conversation whose turn is under way or has just ended: what it said or left at work is why this one starts. */
  threadId?: string;
  /** The runs it is about. */
  runs?: readonly unknown[];
  /** The rows it reads: a waiting card, a post. */
  messages?: readonly ({ confinedTurn?: true | "shown"; unprovenBy?: string } | undefined)[];
  /** The verdict taken earlier, when the turn that set it off was under way. */
  confined?: ConfinedBy | boolean;
}
/** The verdict, as every start carries it on: the turn's options, a queued line, the conversation opened for it
 * (TaskOpenedBy), a run, a proactive event. */
export type SetOff = { confined?: ConfinedBy; /** the same for work that is not the person's word, confined or not */ provenance?: "unproven" };

/** Where a line came from, when nothing proves its sender, or when it hands on what one asked. */
const sourceOf = (line: { unproven?: true; unprovenBy?: string } | undefined): string | undefined =>
  line && (line.unproven || line.unprovenBy) ? line.unprovenBy || "unknown" : undefined;
/** Several sources are one of their own (written-by.ts). */
const oneSource = sourcesAsOne;

const instant = (at: unknown): number => (typeof at === "number" && !Number.isNaN(at) ? at : Infinity);

/** The card still waits for the person. A widget holds nothing: only a press on it counts. */
const waits = (message: any): boolean =>
  message.kind === "options" ? liveCardKind(message.card) !== null : message.kind === "signin" && !message.signIn?.stopped && signInWaits(message.signIn ?? {});

/** The card is settled; a declined sign-in is an answer, since the work goes on from it. */
const settled = (message: any): boolean =>
  message.kind === "options" ? Boolean(message.card?.answered) : Boolean(message.signIn?.done || message.signIn?.cancelled || message.signIn?.answeredInChat);
/** It was put away (a cancel, an expiry, a Stop, the app's own control that skips a waiting card with no answer:
 * approvals/waiting-card-skip.ts): settling it then answers nothing. */
const closed = (message: any): boolean =>
  message.kind === "options" ? Boolean(message.card?.dismissed || message.card?.expired || message.card?.skipped) : Boolean(message.signIn?.stopped);

/** What the bot writes that the person may act on. */
const drawn = (message: any): boolean => message.role === "bot" && (message.kind === "options" ? !settled(message) && !closed(message)
  : message.kind === "signin" ? waits(message)
  : ["widget", "text", "routine.run"].includes(message.kind) || Boolean(message.tool?.widget || message.attention || message.inputRequest));

/** What is read of a conversation. `path`: the lines of the branch shown (of the branch an edited line opens). `cards`:
 * where an answer taken is looked for: every branch, since a card is settled wherever it was drawn. */
interface Read { path: any[]; cards: any[]; all: any[]; inherited: boolean; named: (on: { threadId: string; messageId: string }) => any[] }

/** Whether a confined turn drew the message a press names (`branch`: the lines up to it, it included). What the person
 * may act on carries its mark; a row that carries none (a video, a step) is read by the turn it was drawn in, and says
 * nothing in an ordinary one. Undefined: nothing is known of it. */
function namedConfined(branch: any[]): boolean | undefined {
  const message = branch.at(-1);
  if (!message) return undefined;
  if (message.confinedTurn) return true;
  if (message.role === "bot" && (ASKS.has(message.kind) || message.kind === "text" || message.tool?.widget)) return false;
  const turn = branch.findLast((line) => line.confinedFrom !== undefined || line.confinedOpening !== undefined);
  return turn && (turn.confinedFrom !== undefined || turn.confinedOpening) ? true : undefined;
}

/** What the bot last wrote in words among the lines before `index`. */
function lastSaid(path: any[], index: number): any {
  for (let at = index - 1; at >= 0; at -= 1) if (path[at].role === "bot" && path[at].kind === "text") return path[at];
  return undefined;
}
const suggests = (said: any, line: any): boolean => Boolean(said?.followUpSuggestions?.some((choice: string) => choice.trim() === line.text?.trim()));

/** The line answers something a confined turn drew. A press the device performed itself asks nothing of the bot. */
function answersConfined({ path, all, named }: Read, line: any, index: number): boolean {
  if (line.role !== "user" || line.deviceAction) return false;
  const target = line.replyToId ? all.find((message) => message.id === line.replyToId) : undefined;
  if (target && ASKS.has(target.kind)) return Boolean(target.confinedTurn);
  const drew = line.typed === false && line.pressedOn ? namedConfined(named(line.pressedOn)) : undefined;
  if (drew !== undefined) return drew;
  const said = lastSaid(path, index);
  if (suggests(said, line)) return Boolean(said.confinedTurn);
  // a press that names nothing
  return line.typed === false && leftByConfined(path, index);
}

/** A press on what a turn drew that works from what came in from outside (an event, what people said): its words are that
 * turn's, whatever the button reads, and no one's word. What the person typed is theirs, whatever it answers. The message
 * says it (`fromOutside`); one written before that was kept, or a row that carries no mark, is read by the line that
 * opened its turn. */
function pressesOutside({ path, all, named }: Read, line: any, index: number): boolean {
  if (line.role !== "user" || line.deviceAction || line.typed === true) return false;
  const target = line.replyToId ? all.find((message) => message.id === line.replyToId) : undefined;
  const said = lastSaid(path, index);
  const branch = target && (line.typed === false || ASKS.has(target.kind)) ? [...branchBefore(all, target), target]
    : line.typed === false && line.pressedOn ? named(line.pressedOn)
    : suggests(said, line) ? path.slice(0, path.indexOf(said) + 1)
    : line.typed === false ? path.slice(0, index) : [];
  const drew = branch.at(-1);
  if (!drew) return false;
  const opened = branch.findLast((message) => message.role === "user");
  return Boolean(drew.fromOutside || (opened && notOnlyTheirs(opened)));
}

/** A confined turn wrote among the lines before `end`, since the last one that opened an ordinary turn. `there`: one of
 * that conversation, not what a run showed in it. */
function leftByConfined(path: any[], end = path.length, there = false): boolean {
  for (let at = end - 1; at >= 0 && path[at].confinedOpening !== false; at -= 1) if (path[at].role === "bot" && (there ? path[at].confinedTurn === true : path[at].confinedTurn)) return true;
  return false;
}

/** The turn that line opened went no further than the run or the card that held the conversation: the person's own
 * message beside it. */
const goesNoFurther = (opened: any): boolean => opened.confinedOpening === "held" && opened.typed !== false && !opened.peerAsk;

/** The newest answer among the lines before `end`: the moment a card took it, the line that carries it, or the line
 * of a turn that opened confined by it. Null: none. */
function lastAnswer(read: Read, end = read.path.length): number | null {
  let from = read.inherited ? -Infinity : null;
  const later = (at: unknown) => { from = Math.max(from ?? -Infinity, instant(at)); };
  for (const card of read.cards) if (card.confinedFrom !== undefined) later(card.confinedFrom);
  if (!read.all.some((message) => message.confinedTurn || message.confinedOpening || message.pressedOn)) return from;
  for (let index = 0; index < end; index += 1) {
    const line = read.path[index];
    if (line.confinedOpening === undefined ? answersConfined(read, line, index) : line.confinedOpening === true) later(line.at);
  }
  return from;
}

/** The line a turn being prepared opens with. `recorded`: the verdict saved on it, when it is started again. */
interface Opening { read: Read; line: any; index: number; recorded?: boolean }

/** The branch a line sits on, before it. */
function branchBefore(all: any[], line: any): any[] {
  const byId = new Map(all.map((message) => [message.id, message]));
  const path: any[] = [];
  for (let at = byId.get(line.parentId); at; at = byId.get(at.parentId)) path.push(at);
  return path.reverse();
}

/** One already written (a drained queue, the same turn started again, an edit), else the one its admission writes.
 * Null: a warm-up and a continuation open nothing. */
function openingLine(read: Read, turn: any, text?: string): Opening | null {
  if (!turn || turn.warmOnly || turn.cardContinuation) return null;
  if (turn.userMessage) {
    const index = read.path.findIndex((message) => message.id === turn.userMessage.id);
    if (index < 0) return null;
    const line = read.path[index];
    return { read, line, index, ...(line.confinedOpening !== undefined ? { recorded: line.confinedOpening !== false } : {}) };
  }
  const edited = turn.editedMessageId ? read.all.find((message) => message.id === turn.editedMessageId) : undefined;
  if (turn.editedMessageId && !edited) return null;
  if (!edited) return { read, index: read.path.length, line: { role: "user", text, replyToId: turn.replyTo?.id, ...writtenOf(turn) } };
  // the line opens its own branch: nothing said on another one is before it
  const path = branchBefore(read.all, edited);
  const { confinedOpening, ...line } = edited;
  // sent again by a bot for a line nothing proves the sender of, the person's own words are that line's
  const again = edited.text === text && turn.provenance !== "unproven";
  return { read: { ...read, path, cards: path }, index: path.length, line: { ...line, text, typed: undefined, pressedOn: undefined, unproven: undefined, unprovenBy: undefined, provenance: undefined, own: undefined, application: undefined, ...writtenOf(again ? edited : turn) },
    // the line a run itself opened, sent again once that run is over: no verdict of its own
    ...(again && confinedOpening !== undefined && confinedOpening !== "run" ? { recorded: confinedOpening !== false } : {}) };
}

/** Whether that turn opens on a new request: not one more turn of a run, nor a bot's words, nor a press; a line already
 * written opens one only from the queue (any other start on it goes on with the turn it already had). */
function opensNewRequest({ read, line, index }: Opening, turn: any): boolean {
  if (turn.continuesRun || turn.peerAsk || turn.commsDepth || turn.coordination || line.typed === false) return false;
  if (turn.userMessage && (!line.queueId || line.steered || line.peerAsk)) return false;
  if (answersConfined(read, line, index)) return false;
  const from = lastAnswer(read, index);
  return from === null || read.path.some((message, at) => at < index && message.role === "bot" && message.at > from);
}

/** Whose words the line a turn opens with is, once and for good (Message.provenance, read by ownWords): what its writer
 * said, or what came of a line nothing proves the sender of. A line no writer spoke for is the server's own start on
 * what went before it. `source`: where what is asked here comes from, when nothing proves its sender. There, the
 * person's words are what they typed and what answers nothing drawn there (an older app does not say what was typed),
 * nor, anywhere, what a turn drew that works from what came in from outside (pressesOutside); a
 * bot hands on what was theirs; and the server's own start is, beside a card that waits (`held`). `outside`: a bot hands
 * it on from a turn that works from what came in from outside. */
function provenanceOf({ read, line, index }: Opening, turn: any, source: string | null, held: boolean, outside: boolean): LineProvenance {
  if (unprovenSource(turn.confined)) return "unproven";
  const said: LineProvenance = line.provenance ?? "handed";
  if (said === "handed" && outside) return "unproven";
  if (said === "person" && pressesOutside(read, line, index)) return "unproven";
  const own = source === null || line.typed === true
    || (line.provenance === "person" ? !answersConfined(read, line, index) : line.provenance === "handed" || held);
  return own ? said : "unproven";
}

/** What `botmailConfined.opening` says is not on the line yet. */
export const openingChanges = (line: Record<string, unknown>, opening: Record<string, unknown>): boolean =>
  Object.keys(opening).some((field) => line[field] !== opening[field]);

/** Its trigger confines that run, whatever its owner granted it. */
const byTrigger = (host: Host, run: any, authorizedFull = false): boolean =>
  botmailRunConfined(run, (id) => host.webhooks.list().find((hook) => hook.id === id) ?? null, authorizedFull);

/** One run, by itself: its trigger confines it, unless the owner's own grant for THIS run lifts it at Full. */
function runConfined(host: Host, run: any, threadId: string): boolean {
  // 2026-10-30: a proactive wake an email started is confined the same way; so is a run a confined one set off
  if (run.proactive?.confined || run.confined) return true;
  const bot = host.botForThread(run.botId, threadId);
  const authorizedFull = Boolean(bot && host.approvalModeFor(bot) === "full" && !host.orgDeniesFull(bot)
    && host.supportsApprovalMode(bot.modelSelection, "full") && host.routineOwnerAuthorizationFor(bot, threadId, run)?.runId === run.id);
  return byTrigger(host, run, authorizedFull);
}

/** From an answer, no turn has opened on a new request since. */
function goesOn(read: Read): boolean {
  const from = lastAnswer(read);
  return from !== null && !read.path.some((message) => message.confinedOpening !== undefined && message.confinedOpening !== true && message.at > from);
}

/** A confined run or the card of a confined turn holds the conversation. `besides`: leave this run out. */
function held(host: Host, threadId: string, all: any[], besides?: { id: string } | null): boolean {
  return host.routines.activeRunsForThread(threadId).some((run) => run.id !== besides?.id && runConfined(host, run, threadId))
    || all.some((message) => message.confinedTurn === true && waits(message));
}

/** The turn under way there works for a line nothing proves the sender of, whatever its conversation says of it (a
 * room's turn, a hand-off's): start-turn-prepare-claim.ts and group-member-turn-prepare.ts write it. */
function runningUnproven(host: Host, threadId: string): string | undefined {
  const running = host.unprovenTurns?.get(threadId);
  return running && host.guestDrivenTurns?.get(threadId) === running.generation ? running.source : undefined;
}

/** The lines since the last ordinary turn opened, and the verdict the conversation was opened with when none ever did. */
function sinceOrdinary(host: Host, threadId: string, read: Read): { lines: any[]; openedBy?: ConfinedBy; wentOn: (string | null)[] } {
  const ordinary = read.path.findLastIndex((message) => message.confinedOpening === false);
  const owner = ordinary < 0 ? host.store.botByThread(threadId) : undefined;
  const task = owner ? host.store.taskByThread(owner.id, threadId) : undefined;
  return { lines: read.path.slice(ordinary + 1), openedBy: task?.parallelOf?.confined ?? task?.openedBy?.confined,
    // the lines a confined turn with none of its own went on from, that ordinary one included: each its source, null an email's
    wentOn: read.path.slice(Math.max(0, ordinary)).map((line) => line.confinedSource).filter((source) => source !== undefined) };
}

/** The line that opened the root of that hand-off, however deep. */
function rootLine({ coordinator, store }: Host, nodeId: string | undefined): any {
  const node = nodeId ? coordinator?.node?.(nodeId) : undefined;
  const root = node && node.id !== node.rootId ? coordinator.node(node.rootId) : node;
  return root?.request ? store.messagesFor(root.threadId).find((line: any) => line.id === root.request) : undefined;
}

/** The line of words that join the turn under way, as it will be written. */
const joinedLine = (turn: any, text = turn.text): any => ({ role: "user", text, replyToId: turn.replyTo?.id ?? turn.replyToId, ...queuedLineMarks(turn) });

const REDRAWN = ["card", "signIn", "widget", "text", "followUpSuggestions", "tool", "attention", "inputRequest"];
/** What the person may press, drawn by a turn that works from what came in from outside: no one's word, once and for good. */
function outsideMark<T extends Record<string, any>>(message: T, before: any, outside: () => boolean): T {
  if (message.fromOutside) return message;
  if (!drawn(message) || (before && !REDRAWN.some((field) => before[field] !== message[field]))) return message;
  return outside() ? { ...message, fromOutside: true } : message;
}

/** The conversation goes on confined from now (`at`), in a turn that writes no line of its own. One with no line yet is
 * opened confined instead (TaskOpenedBy.confined). `source`: where what it works from comes from, when nothing proves its
 * sender: the turns that go on from it, and the answers to its cards, ask the same way. */
function goesOnConfined({ store }: Host, threadId: string, source: string | undefined, at = Date.now()): void {
  const last = store.activePath(threadId).findLast((message: any) => message.kind !== "options" && message.kind !== "signin");
  if (last) store.patchMessage(threadId, last.id, { confinedFrom: at, confinedSource: source ?? null });
}

/** Whether this conversation's turn is the work of a routine that runs
 * without the saved secrets (server/routines/routine-origin.ts `withheld`):
 * its own run, whatever started it and at any approval level, or work that
 * run handed on, which its speaker says (index-leaves/peerSpeaker.ts). */
function runsWithheld(host: Host, threadId: string): boolean {
  if (host.turnSpeakers?.get(threadId)?.withoutSecrets === true) return true;
  const run = host.activeRoutineRunForThread(threadId);
  return Boolean(run?.routineId && host.routines?.getRoutine(run.routineId)?.withheld);
}
/** The same for a room's turn, by the hand-off it answers. */
function handoffWithheld(host: Host, nodeId: string | undefined): boolean {
  const { coordinator } = host;
  let node = nodeId ? coordinator?.node(nodeId) : undefined;
  for (let steps = 0; node && steps < 32; steps += 1) {
    if (node.id !== nodeId && runsWithheld(host, node.threadId)) return true;
    if (node.id === node.rootId) return false;
    node = coordinator.node(node.parentId ?? node.rootId);
  }
  return false;
}

const triggerKind = (host: Host, run: any): string => String(run.webhookId).startsWith(MAIL_TAG_TRIGGER) ? "botmail" : host.webhooks.list().find((hook: any) => hook.id === run.webhookId)?.source?.type ?? "unknown";

/** The kinds of what woke the work of that conversation: of the runs at work there, or of the one that handed it its work;
 * else of every such run since the last ordinary turn opened (an answer to a card goes on after its run); else of what the
 * conversation was opened from. "unknown": something did, and nothing says what. */
function kindsBehind(host: Host, threadId: string, steps = 0): string[] {
  const woken = (runs: any[]): string[] => runs.filter((run) => run.webhookId && (host.botmailConfined.ran(run) || byTrigger(host, run))).map((run) => triggerKind(host, run));
  const speaker = host.turnSpeakers?.get(threadId)?.routineOwnerAuthorization?.runId;
  const handed = speaker ? listedRun(host.routines, speaker) : undefined;
  const now = [...woken(host.routines.activeRunsForThread(threadId)), ...(handed ? woken([handed]) : [])];
  if (now.length) return now;
  const every: any[] = host.routines.listRuns(), path: any[] = host.store.activePath(threadId);
  const since = path.findLast((message) => message.confinedOpening === false)?.at ?? -Infinity;
  const before = woken(every.filter((run) => run.threadId === threadId && (run.finishedAt ?? Infinity) >= since));
  if (before.length) return before;
  // the reception of a phone line writes the caller's words in no run
  if (path.some((message) => message.confinedTurn && message.via === "call")) return ["telephony"];
  const owner = host.store.botByThread(threadId), task = owner ? host.store.taskByThread(owner.id, threadId) : undefined;
  if (task?.parallelOf?.confined && steps < 8) return kindsBehind(host, task.parallelOf.threadId, steps + 1);
  const opened = task?.openedBy;
  return opened?.confined && opened.source ? opened.source.split("+") : ["unknown"];
}

function openingSource(getHost: () => Host, by: SetOffBy): string | undefined {
  try {
    const host = getHost();
    const kinds = by.runs?.length ? by.runs.map((run) => triggerKind(host, run))
      : by.threadId ? kindsBehind(host, by.threadId) : ["unknown"];
    return kinds.includes("unknown") ? undefined : [...new Set(kinds)].sort().join("+");
  } catch { return undefined; }
}

/** What the trigger of a routine's email tag is named with. */
const MAIL_TAG_TRIGGER = mailTagTriggerId("");
const MAIL_KINDS: ReadonlySet<string> = new Set(["botmail", "telephony"]);
/** Which way what confines that conversation came, when it is no unproven line, as an "Always allow" given there keeps it.
 * An email and a phone message are the email channel. Several kinds are one of their own, and what cannot be told is that
 * conversation's alone: neither an email's always nor another kind's answers it. */
function channelOf(getHost: () => Host, threadId: string): string {
  let kinds = ["unknown"];
  try { kinds = [...new Set(kindsBehind(getHost(), threadId))].sort(); } catch { /* it cannot be told */ }
  return kinds.every((kind) => MAIL_KINDS.has(kind)) ? MAIL_SOURCE : eventSource(kinds.includes("unknown") ? `unknown:${threadId}` : kinds.join("+"));
}

/** Whether what reaches out from there asks the person whatever the bot's level, Full access included: a message to a
 * colleague, a file of this machine, a call [D-20261226-003]. It is confined; or a run such a trigger woke works in it, or
 * handed it its work, at the Full access its owner granted, which lifts the rest. What cannot be read asks. */
function reachAsks(getHost: () => Host, threadId: string, confined: (threadId: string) => boolean): boolean {
  try {
    const host = getHost();
    const handed = host.turnSpeakers?.get(threadId)?.routineOwnerAuthorization?.runId;
    return confined(threadId) || host.routines.activeRunsForThread(threadId).some((run: any) => byTrigger(host, run))
      || Boolean(handed && byTrigger(host, listedRun(host.routines, handed)));
  } catch { return true; }
}

function withSummaryNote<T extends Record<string, any>>(message: T): T {
  if (message.card?.heldCode !== "approval.held.confined" || !heardSource(message.unprovenBy)) return message;
  const heldCode = "approval.held.heard";
  return { ...message, card: { ...message.card, heldCode, held: HELD_NOTE[heldCode] } };
}

export function createBotmailConfined(getHost: () => Host): any {
/** What a confined turn shows is being written (botmailConfined.shownFor), and the conversation it comes from: one
 * write, no wait. */
let showing: { from: string; confined: boolean; outside: boolean; unprovenBy?: string | null } | null = null;

/** The words being steered into the turn under way, by conversation: an engine may act on them before it says it took
 * them, and their lines are written only then. */
const joiningLines = new Map<string, Set<any[]>>();

/** The conversation's lines, and whether it was started from a confined one: a parallel task, or the conversation the
 * server opens for the bot to look into a confined run that failed. */
function saved(host: Host, threadId: string): Read {
  const owner = host.store.botByThread(threadId);
  const all = host.store.messagesFor(threadId);
  const named: Read["named"] = (on) => {
    const lines = on.threadId === threadId ? all : host.store.messageById(on.threadId, on.messageId) ? host.store.messagesFor(on.threadId) : [];
    const message = lines.find((line: any) => line.id === on.messageId);
    return message ? [...branchBefore(lines, message), message] : [];
  };
  const task = owner ? host.store.taskByThread(owner.id, threadId) : undefined;
  // last, and with no moment of their own yet: nothing has been written after them
  const joining = [...joiningLines.get(threadId) ?? []].flat();
  const withJoining = (lines: any[]) => joining.length ? [...lines, ...joining] : lines;
  return { path: withJoining(host.store.activePath(threadId)), cards: all, all: withJoining(all), named, inherited: Boolean(task?.parallelOf?.confined || task?.openedBy?.confined) };
}

/** The turn is confined by what it answers or goes on with, whatever holds the conversation. */
function byItself(read: Read, opening: Opening | null, turn: any): boolean {
  if (turn?.confined || turn?.unproven) return true; // what set it off was (setOff), or nothing proves who wrote it
  if (turn && handedOn(turn.coordination?.id) !== null) return true; // work the turn of such a line handed on
  if (!opening) return goesOn(read);
  if (opening.line.unproven) return true;
  if (opening.recorded === true) return true;
  // the same words sent again open the ordinary turn they had; a turn under way started again keeps what joined it
  if (opening.recorded === false && !turn.userMessage) return false;
  return answersConfined(opening.read, opening.line, opening.index) || (goesOn(opening.read) && !opensNewRequest(opening, turn));
}

/** The rule. `besides`: leave this run out (what confines the conversation apart from it). */
function confined(threadId: string, besides?: { id: string } | null, turn?: any, text?: string): boolean {
  const host = getHost();
  try {
    const read = saved(host, threadId);
    return held(host, threadId, read.all, besides) || runningUnproven(host, threadId) !== undefined || byItself(read, openingLine(read, turn, text), turn);
  } catch {
    return true;
  }
}

/** Where the request that work answers came from, when nothing proves the sender of it: the line that opened the root of
 * that hand-off, however deep. */
function handedOn(nodeId: string | undefined): string | null {
  return sourceOf(rootLine(getHost(), nodeId)) ?? null;
}

/** Whether a line this server writes for a bot, now or from a hand-off that waited, is made of what came in from outside:
 * the turn that asks works from it. A run says so itself, by its own record (routines/routine-turn-options.ts). */
function madeOfOutside(turn: any): boolean {
  if (turn.automationSource) return false;
  const root = rootLine(getHost(), turn.coordination?.id);
  return root ? notOnlyTheirs(root) : lineSource() !== undefined;
}
/** The conversations whose turn goes on, with no line of its own, from what came in from outside (what people said in a
 * meeting, on a call or at the reception of a line) or from a hand-off of such work: until a line opens a turn there. */
const outsideTurns = new Set<string>();

/** Where what is asked in this conversation comes from, when it is confined by a line nothing proves the sender of; null
 * when it is not. `turn`, `text`: a turn being prepared. */
function unprovenBy(threadId: string, turn?: any, text?: string): string | null {
  try {
    if (!confined(threadId, null, turn, text)) return null;
    const host = getHost();
    const read = saved(host, threadId);
    const { lines, openedBy, wentOn } = sinceOrdinary(host, threadId, read);
    const asked = turn ? [sourceOf(turn), unprovenSource(turn.confined), handedOn(turn.coordination?.id), sourceOf(openingLine(read, turn, text)?.line)] : [];
    const runs = host.routines.activeRunsForThread(threadId).map((run: any) => unprovenSource(run.confined));
    const written = lines.filter((line) => line.role === "user").map(sourceOf);
    return oneSource(new Set([runningUnproven(host, threadId), ...runs, ...asked, unprovenSource(openedBy), ...wentOn, ...written].filter((source): source is string => Boolean(source))));
  } catch {
    return "unknown";
  }
}

/** Whether an email's rule holds there too: its run is at work, its card waits or was answered, or it opened one of the
 * turns since the last ordinary one. */
function mailToo(threadId: string, turn?: any): boolean {
  const host = getHost();
  const read = saved(host, threadId);
  const { lines, openedBy, wentOn } = sinceOrdinary(host, threadId, read);
  if (openedBy === true || wentOn.includes(null) || turn?.confined === true) return true;
  if (host.routines.activeRunsForThread(threadId).some((run: any) => runConfined(host, run, threadId) && !unprovenSource(run.confined))) return true;
  const since = lines[0]?.at ?? Infinity;
  if (read.all.some((message) => message.confinedTurn && !message.unprovenBy
    && ((message.confinedTurn === true && waits(message)) || (message.confinedFrom !== undefined && instant(message.confinedFrom) >= since)))) return true;
  return lines.some((line) => line.role === "user" && line.confinedOpening && !sourceOf(line));
}

function botmailConfined(threadId: string, turn?: any, text?: string): boolean {
  return confined(threadId, null, turn, text);
}
botmailConfined.besides = confined;

/** Whether words may join the turn under way: an answer to what a confined turn drew joins only a turn that runs
 * confined, which is read from the turn itself (guestDrivenTurns) and not from the conversation: that one may have become
 * confined since; a press that is no one's word, only a turn that is not the person's. Refused, they wait for their own. */
botmailConfined.mayJoin = (threadId: string, turn: any, text?: string): boolean => {
  const host = getHost();
  try {
    // a line nothing proves the sender of joins only a turn that already asks before each action
    if (turn.unproven) return Boolean(host.guestDrivenTurns?.has(threadId)) && botmailConfined.asks(threadId);
    if (host.guestDrivenTurns?.has(threadId)) return true;
    if (turn.confined) return false;
    const read = saved(host, threadId), line = joinedLine(turn, text), at = read.path.length;
    return !answersConfined(read, line, at) && (!pressesOutside(read, line, at) || botmailConfined.writes(threadId) !== undefined);
  } catch {
    return false;
  }
};

/** Whether every action asks the person here, at Full access too: the conversation is confined since a line nothing
 * proves the sender of opened a turn in it (or in the one that handed it this work), with no ordinary turn opened after. */
botmailConfined.asks = (threadId: string, turn?: any, text?: string): boolean => unprovenBy(threadId, turn, text) !== null;
botmailConfined.unprovenBy = unprovenBy;
botmailConfined.handedOn = handedOn;

/** Where what is asked here comes from, as "Always allow" keeps it: that source, or the channel an email or an event came
 * by; null in a turn of the person's own (M-20261224-016). */
botmailConfined.askedBy = (threadId: string): string | null => unprovenBy(threadId) ?? (confined(threadId) ? channelOf(getHost, threadId) : null);

/** Whether what an email's turn is refused is a card in the app here: such a line confines the conversation, and no
 * email's work does. What cannot be read answers no. */
botmailConfined.cards = (threadId: string, turn?: any, text?: string): boolean => {
  try { return unprovenBy(threadId, turn, text) !== null && !mailToo(threadId, turn); } catch { return false; }
};

botmailConfined.reachAsks = (threadId: string): boolean => reachAsks(getHost, threadId, confined);
botmailConfined.openingSource = (by: SetOffBy) => openingSource(getHost, by);
/** Where that is asked from, as "Always allow" keeps it: a run its owner's grant lifts says it as any other does. */
botmailConfined.reachSource = (threadId: string): string => botmailConfined.askedBy(threadId) ?? channelOf(getHost, threadId);

/** The source what that conversation's turn draws or hands on is asked by; null, an email or nothing. */
function drawnBy(threadId: string): string | null {
  try { return mailToo(threadId) ? null : unprovenBy(threadId); } catch { return null; }
}
/** The verdict work handed on from there carries, taken now. */
botmailConfined.verdict = (threadId: string): ConfinedBy | undefined => {
  if (!confined(threadId)) return undefined;
  const source = drawnBy(threadId);
  return source ? confinedByUnproven(source) : true;
};

/** These words are being steered into the turn under way: from now on the rule reads their lines as if they were
 * written. Every steer of a line calls it before the engine is handed the words, and what it returns once the engine has
 * answered, with no wait between that and the write: no moment is left when the engine has the words and the rule does
 * not. Refused, they never joined, and nothing is left of them. */
botmailConfined.joining = (threadId: string, turns: readonly any[]): (() => void) => {
  const lines = turns.map((turn) => joinedLine(turn));
  const here = joiningLines.get(threadId) ?? new Set<any[]>();
  joiningLines.set(threadId, here.add(lines));
  return () => { here.delete(lines); if (!here.size && joiningLines.get(threadId) === here) joiningLines.delete(threadId); };
};

/** What the line a turn opens with is saved with, asked as the turn is admitted: whether the person wrote it (or what
 * they pressed), and the verdict. Confined by the run or the card that holds the conversation, it goes no further than they do ("held", and
 * "run" on the line the run itself opens). Nothing confined was ever here: no verdict, which reads as an ordinary one. */
botmailConfined.opening = (threadId: string, turn: any, text?: string): WrittenBy & { confinedOpening?: boolean | "held" | "run" } => {
  if (!turn || turn.warmOnly) return {};
  if (turn.cardContinuation) {
    if (turn.provenance === "unproven" || madeOfOutside(turn)) outsideTurns.add(threadId);
    else if (turn.coordination) outsideTurns.delete(threadId);
    return {};
  }
  outsideTurns.delete(threadId);
  const host = getHost();
  let wrote = writtenOf(turn);
  try {
    const read = saved(host, threadId);
    const opening = openingLine(read, turn, text);
    if (!opening) return {};
    wrote = writtenOf(opening.line);
    const holds = held(host, threadId, read.all);
    if (holds && turn.userMessage && opening.line.confinedOpening) return wrote; // started again while it is still held
    // the line of every such turn names the source, so what the turn hands on is known for its own (handedOn)
    const source = unprovenBy(threadId, turn, text);
    if (source !== null && !wrote.unproven) wrote = { ...wrote, unprovenBy: source };
    const itself = byItself(read, opening, turn);
    const verdict = itself || (holds && (turn.automationSource || turn.speaker?.origin === "owner-routine" ? "run" : "held"));
    wrote = { ...wrote, provenance: provenanceOf(opening, turn, source, verdict === "held", madeOfOutside(turn)) };
    if (verdict) return { ...wrote, confinedOpening: verdict };
    const ever = read.inherited || read.all.some((message) => message.confinedTurn || message.confinedFrom !== undefined || message.confinedOpening);
    return ever ? { ...wrote, confinedOpening: false } : wrote;
  } catch {
    return { ...wrote, provenance: wrote.typed ? wrote.provenance ?? "handed" : "unproven", confinedOpening: true };
  }
};

/** Where what the turn under way there writes in the person's name, or makes for later, comes from (WorkSource): undefined
 * when that turn answers their own words, so that it is theirs too (`handed`); else the verdict that names the text or the
 * call it answers, or "unproven" when it works from what came in from outside. Words that joined the turn since count as
 * the line that started it. What cannot be read answers unproven. */
botmailConfined.writes = (threadId: string): WorkSource | undefined => {
  try {
    const host = getHost();
    const source = unprovenBy(threadId);
    const started = host.directRequestOwners?.get(threadId)?.messageId;
    const read = saved(host, threadId);
    const lines = read.all;
    const from = started ? lines.findIndex((line) => line.id === started) : -1;
    if (source === null) {
      if (outsideTurns.has(threadId)) return "unproven";
      // a turn that goes on with no line of its own works for the last one written there
      const turn = from >= 0 ? lines.slice(from) : read.path.slice(Math.max(0, read.path.findLastIndex((line) => line.role === "user")));
      return turn.some((line) => line.role === "user" && notOnlyTheirs(line)) ? "unproven" : undefined;
    }
    // a press that joined is read by the conversation, which asks
    const turn = from >= 0 ? lines.slice(from).filter((line) => line.role === "user") : [];
    if (!turn.length || !turn.every((line) => ownWords(line) && !(line.steered && line.typed === false))) return confinedByUnproven(source) as WorkSource;
    return turn.some(notOnlyTheirs) ? "unproven" : undefined;
  } catch {
    return "unproven:unknown";
  }
};

/** The verdict each thing that set a turn off gives, an email's over any other. */
function handedVerdict(by: SetOffBy): ConfinedBy {
  const verdicts: (string | null | undefined)[] = [];
  if (by.confined) verdicts.push(unprovenSource(by.confined));
  for (const run of by.runs ?? []) if (botmailConfined.ran(run)) verdicts.push(unprovenSource((run as any)?.confined));
  for (const message of by.messages ?? []) if (message?.confinedTurn) verdicts.push(message.unprovenBy);
  if (by.threadId !== undefined && leftConfined(getHost(), by.threadId)) verdicts.push(drawnBy(by.threadId));
  const source = verdicts.every(Boolean) ? oneSource(new Set(verdicts as string[])) : null;
  return source ? confinedByUnproven(source) : true;
}

/** The source that verdict names; none when it cannot be read, which is an email's rule. */
function sourceOfVerdict(by: SetOffBy): string | undefined {
  try { return unprovenSource(handedVerdict(by)); } catch { return undefined; }
}

/** What the last turn of that conversation wrote, or left, is a confined turn's: it is confined now, a confined turn
 * has written there since the last ordinary one opened, or its last turn opened confined. */
function leftConfined(host: Host, threadId: string): boolean {
  if (confined(threadId)) return true;
  const path = host.store.activePath(threadId);
  const opened = path.findLast((message) => message.confinedOpening !== undefined);
  return leftByConfined(path, path.length, true) || Boolean(opened?.confinedOpening && !goesNoFurther(opened));
}

/** THE ONE PLACE that decides whether a turn no gesture of the person started is confined by what set it off. The answer
 * is carried by whatever starts it (SetOff). `into`: a conversation the turn goes on in without a line of its own, which
 * is then confined from now, until the person writes. `at`: that moment, when the caller dates what it writes there by it.
 * What cannot be read answers confined. */
botmailConfined.setOff = (by: SetOffBy, into?: string, at?: number): SetOff => {
  let follows: boolean;
  try {
    follows = Boolean(by.confined) || Boolean(by.runs?.some(botmailConfined.ran)) || Boolean(by.messages?.some((message) => message?.confinedTurn))
      || (by.threadId !== undefined && leftConfined(getHost(), by.threadId));
  } catch { follows = true; }
  if (follows && into !== undefined) goesOnConfined(getHost(), into, sourceOfVerdict(by), at);
  if (!follows) return by.threadId !== undefined && botmailConfined.writes(by.threadId) ? { provenance: "unproven" } : {};
  try { return { confined: handedVerdict(by) }; } catch { return { confined: true }; }
};

/** The same, for a turn that goes on with the one before it in its own conversation, with no word from the person ("do
 * not finish until", a goal at work, a turn cut by a restart or left unfinished). Confined, it stays so until the person
 * writes: the line that opened the turn before says so from its own moment, so one new message is enough even if the new
 * turn never wrote. The person's own message beside a run or a card that held the conversation went no further than they
 * do, nor does what goes on from it. `line`: the line that opened the turn it goes on with, when that may not be the last
 * one (work handed out comes back). */
botmailConfined.goesOn = (threadId: string, line?: string): void => {
  const store = getHost().store;
  const opened = store.activePath(threadId).findLast((message) => line === undefined ? message.confinedOpening !== undefined : message.id === line);
  if (!opened?.confinedOpening || opened.confinedOpening === true || opened.confinedFrom !== undefined || goesNoFurther(opened)) return;
  store.patchMessage(threadId, opened.id, { confinedFrom: opened.at });
};

/** The run's own trigger confined it, whatever became of it. */
botmailConfined.ran = (run: any): boolean => {
  try { return runConfined(getHost(), run, run.threadId); } catch { return true; }
};

/** What `write` puts in ANOTHER conversation for a run, or for the turn of a conversation (its id), under way or just
 * ended: its question or its result, an item only the person can do, a widget, a keyed card found there. The answer to
 * it is confined; that conversation is not held while it waits. `write` never yields. */
botmailConfined.shownFor = <T>(source: any, write: () => T): T => {
  const before = showing;
  const from = typeof source === "string" ? source : source?.threadId;
  try {
    const host = getHost();
    const outside = Boolean(from) && botmailConfined.writes(from) !== undefined;
    showing = (source && typeof source !== "string" && runConfined(host, source, from))
      || (from && (leftConfined(host, from) || leftByConfined(host.store.activePath(from)))) ? { from, confined: true, outside, unprovenBy: unprovenSource(source?.confined) ?? drawnBy(from) } : outside ? { from, confined: false, outside } : null;
  } catch { showing = { from, confined: true, outside: true }; }
  try { return write(); } finally { showing = before; }
};

/** The marks of the rule, set by the store on every message it writes (Store.confinedMark): what the person may act
 * on, drawn or redrawn (`before`: the row it replaces) while its conversation is confined, is a confined turn's, and
 * the store keeps it one whatever rewrites it. The moment it takes an answer is written beside the mark, once, for the
 * turn that answers it; an answer taken back (its turn could not start) drops it. */
botmailConfined.mark = <T extends Record<string, any>>(threadId: string, message: T, before?: any): T => {
  const words = () => getHost().ruleWordsFor?.(threadId);
  // what "Always allow" keeps there, whatever wrote the card and however wide its rule is on any other turn (D-20261222-102)
  const narrowed = offersWider(message) ? exactCard(message, keptBy(threadId, before), words) : message;
  // an email's card offers its whole tool too, said apart (M-20261224-016)
  return withSummaryNote(marked(threadId, withMailTool(narrowed, words), before));
};
/** The source of the card written there. An ordinary turn's card already drawn stays as it was offered while an email's
 * work goes on beside it. What a turn that is not confined shows elsewhere is read by the conversation it is written in. */
function keptBy(threadId: string, before?: any): string | null | undefined {
  const source = showing?.confined && showing.from !== threadId ? showing.unprovenBy ?? channelOf(getHost, showing.from) : botmailConfined.askedBy(threadId);
  return (source === MAIL_SOURCE || fromEvent(source ?? undefined)) && before && !before.confinedTurn ? null : source;
}
function marked<T extends Record<string, any>>(threadId: string, written: T, before?: any): T {
  const message = outsideMark(written, before, () => showing && showing.from !== threadId ? showing.outside : botmailConfined.writes(threadId) === "unproven");
  const redrawn = !before || REDRAWN.some((field) => before[field] !== message[field]);
  const kept = before?.confinedTurn ?? message.confinedTurn;
  const shown = Boolean(showing?.confined && showing.from !== threadId);
  const mark = kept !== true && redrawn && drawn(message) ? (shown ? "shown" : confined(threadId) || kept) : kept;
  if (!mark) return message;
  // which of them drew it, taken once with the mark
  const source = before?.confinedTurn ? before.unprovenBy : message.confinedTurn === mark ? message.unprovenBy : (shown ? showing!.unprovenBy : drawnBy(threadId)) ?? undefined;
  const asks = message.kind === "options" || message.kind === "signin";
  // the server carries out that card's yes by itself (server/approvals/confined-writes.ts): no turn answers it
  if (asks && message.card?.confinedRequest) return message.confinedTurn === mark ? message : { ...message, confinedTurn: mark };
  const from = !asks ? message.confinedFrom : !settled(message) ? undefined : !before ? message.confinedFrom
    : settled(before) ? before.confinedFrom : closed(message) ? undefined : Date.now();
  if (message.confinedTurn === mark && message.confinedFrom === from && message.unprovenBy === source) return message;
  const { confinedFrom: _from, unprovenBy: _source, ...rest } = message;
  return { ...rest, confinedTurn: mark, ...(source ? { unprovenBy: source } : {}), ...(from !== undefined ? { confinedFrom: from } : {}) } as unknown as T;
}

const withheld = (threadId: string): boolean => runsWithheld(getHost(), threadId);
const withheldHandoff = (nodeId: string | undefined): boolean => handoffWithheld(getHost(), nodeId);
/** Whether anything but its own trigger confines the turn that trigger opened, so far: what set the run off, another
 * confined run at work here, the verdict its line was opened with, a confined turn's card that was here before it and
 * waits or was answered since, words that joined it to answer what a confined turn drew. The cards this turn drew itself
 * say nothing more than its trigger does. */
function besidesItsTrigger(host: Host, threadId: string, run: any): boolean {
  if (run.confined || run.proactive?.confined) return true;
  if (host.routines.activeRunsForThread(threadId).some((other) => other.id !== run.id && runConfined(host, other, threadId))) return true;
  const read = saved(host, threadId);
  const at = read.path.findLastIndex((message) => message.confinedOpening !== undefined);
  const opened = read.path[at];
  if (opened?.confinedOpening !== "run") return true;
  const own = (message: any) => (message.kind === "options" || message.kind === "signin") && message.confinedTurn === true && message.at >= opened.at;
  return read.all.some((message) => !own(message) && ((message.confinedTurn === true && waits(message)) || (message.confinedFrom !== undefined && instant(message.confinedFrom) >= opened.at)))
    || read.path.some((line, index) => index > at && answersConfined(read, line, index));
}
/** Whether this turn reads no saved secret: the work of a routine that runs
 * without them, or a confined turn, except the one
 * the trigger of a registered routine started while that routine's creator
 * owns the bot (server/routines/routine-origin.ts). `turn`: the calling
 * turn's own identifier, named by every caller; a caller that cannot name
 * it is refused, never taken for the turn under way on the conversation.
 * `reader`: whose secrets the caller is about to read, when it names them
 * itself; they must be the turn's own. The exception answers for that
 * routine's trigger and nothing else: what confines the turn besides it
 * still does (`besidesItsTrigger`). Every fact is read now, from the
 * server's records; a doubt keeps it confined. */
function secretsConfined(threadId: string, turn: string | undefined, reader?: string | null) {
  try {
    if (withheld(threadId)) return true;
  } catch {
    return true;
  }
  if (!botmailConfined(threadId)) return false;
  const host = getHost();
  try {
    const currentTurn = host.directTurnGenerationByThread.get(threadId);
    const asking = typeof turn === "string" && turn ? turn : undefined;
    if (!asking) return true;
    const origin = routineTurnOrigins.of(asking);
    if (!origin) return true;
    const run = listedRun(host.routines, origin.runId) ?? null;
    if (!run || besidesItsTrigger(host, threadId, run)) return true;
    // the stored bot, never a turn's snapshot: its owner as of now
    const bot = run ? host.store.bot(run.botId) : null;
    const hook = run?.webhookId ? host.webhooks.list().find((entry) => entry.id === run.webhookId) : undefined;
    return !ownerRoutineKeepsSecrets({
      turn: asking,
      currentTurn,
      currentCapabilityTurn: host.activeInternalGenerationByThread.get(threadId),
      threadId,
      botId: bot?.id,
      origin,
      run,
      routine: run ? host.routines?.getRoutine(run.routineId) ?? null : null,
      triggerRoutineId: hook?.routineId,
      queuedFrom: routineRunDefinitions.of(run?.id),
      owner: bot ? host.effectiveBotOwner(bot) : "",
      secretsOf: reader === undefined || (reader && reader.trim().toLowerCase() === host.vaultPrincipalForThread(threadId)?.trim().toLowerCase())
        ? host.vaultPrincipalForThread(threadId) : null,
    });
  } catch {
    return true;
  }
}
  return Object.assign(botmailConfined, { secrets: secretsConfined, withheld, withheldHandoff });
}
