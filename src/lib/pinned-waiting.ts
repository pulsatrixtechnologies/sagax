// What the pinned row over the composer draws (#3214, #3512, #3543): the
// server's own list of what waits on the person (GET /api/approvals?waiting=1,
// shared/waiting-items.ts), the one list Today and the organization's
// connector read, so the three surfaces cannot disagree.
//
// Before #3543 the app used that list only to choose which conversations to
// read, then rebuilt the items from their transcripts: an item in a
// conversation it had not loaded, or of a kind it did not know, was missing
// from the pinned row while Today and the connector listed it. Now each
// server item is drawn as it is served, with its message (as the
// conversation shows it) given to the conversation's own card for its kind.
// An item of a kind this app version does not know, or without its message,
// is still drawn: its text, and its conversation opens.
//
// The list is read again when a card, a question in words or an offer opens
// or closes in one of the conversations (their live frames), after missed
// frames, and on a slow safety timer (#3542).
import { createContext, use, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, type Message } from "@/state/store";
import { listenLiveFrames } from "@/lib/live-events";
import { pendingApprovals, type Pending } from "@/components/PendingApproval";
import { inputRequestCard, pendingOffers, pendingQuestions, type PinnedItem } from "@/lib/pending-question";
import { widgetActions, widgetFields } from "../../shared/widget";
import { waitingChangeFrame, type ServedWaitingItem } from "../../shared/waiting-items";
import type { PersonAttentionCard } from "../../shared/person-attention";

/** #3542: the safety net only; live frames read the list when it changes. */
export const WAITING_ITEMS_POLL_MS = 10 * 60_000;

/** Frames that come together (a card and its notice) read the list once. */
const WAITING_RELOAD_DELAY_MS = 400;

type Drawn =
  | { kind: "approval"; pending: Pending }
  | { kind: "question" | "offer"; message: Message }
  | { kind: "request"; message: Message; card: NonNullable<Message["attention"]> }
  | "settled"
  | null;

const cardClosed = (message: Message): boolean => Boolean(message.card && (message.card.answered || message.card.dismissed || message.card.expired));

/** The conversation's card for one server item, read from its message:
 * null when this app cannot draw it with one (drawn as `other`), "settled"
 * when the message says it is already answered. */
function drawnAs(item: ServedWaitingItem, message: Message | undefined, threadId: string, live: Pending | undefined): Drawn {
  if (!message) return null;
  const asApproval = (): Drawn => {
    // the composer's own copy of a live approval (a parallel task's, a
    // bot-to-bot conversation's) knows who asked; the decision goes to the
    // thread the server says it waits in
    if (live) return pendingApprovals([message]).length ? { kind: "approval", pending: { ...live, message } } : null;
    const pending = pendingApprovals([message])[0];
    if (!pending) return null;
    return { kind: "approval", pending: pending.threadId || item.threadId === threadId ? pending : { ...pending, threadId: item.threadId } };
  };
  const asQuestion = (): Drawn => (pendingQuestions([message], true).length ? { kind: "question", message } : null);
  switch (item.kind) {
    case "approval":
    case "question":
    case "proposal": {
      if (item.kind === "proposal" && item.proactiveId) {
        if (pendingOffers([message]).length) return { kind: "offer", message };
        return cardClosed(message) ? "settled" : null;
      }
      const drawn = item.kind === "question" ? asQuestion() ?? asApproval() : asApproval() ?? asQuestion();
      if (drawn) return drawn;
      return cardClosed(message) ? "settled" : null;
    }
    case "request": {
      if (message.inputRequest) {
        const request = message.inputRequest;
        if (request.answered || request.expired) return "settled";
        const card = inputRequestCard(message);
        return card ? { kind: "request", message, card } : null;
      }
      if (message.attention) return message.attention.handledAt ? "settled" : { kind: "request", message, card: message.attention };
      return null;
    }
    default:
      return null;
  }
}

const NO_KEYS: ReadonlySet<string> = new Set();

/** #4438: the keys answered here that the server's list still carries:
 * once the list drops one, it is forgotten (the server said so). */
export function stillListed(answered: ReadonlySet<string>, items: readonly ServedWaitingItem[]): ReadonlySet<string> {
  if (!answered.size) return answered;
  const listed = new Set(items.map((item) => `${item.threadId}:${item.id}`));
  const kept = [...answered].filter((key) => listed.has(key));
  return kept.length === answered.size ? answered : new Set(kept);
}

/** The pinned row's items: the server's items, in the server's order, each
 * drawn with its card. `fresh` is the transcript the store holds for the
 * conversation on screen: an item whose message it holds is drawn from that
 * newer copy, and one it shows settled (just answered here) leaves at once,
 * before the list is read again. `approvals` are the composer's own live
 * approvals (this turn's, its parallel tasks'): they add who asked to the
 * server's item of the same request, and one the list does not carry yet
 * is pinned after the server's items (#3615). `answered`: the keys answered
 * on this device whose answer is on its way (#4438). */
export function pinnedItemsFrom(items: readonly ServedWaitingItem[], threadId: string, fresh: readonly Message[] = [], approvals: readonly Pending[] = [], answered: ReadonlySet<string> = NO_KEYS): PinnedItem[] {
  const matches = (item: ServedWaitingItem, pending: Pending) => item.threadId === (pending.threadId ?? threadId)
    && (item.messageId ? pending.message.id === item.messageId : pending.requestId === item.id);
  const byId = new Map(fresh.map((message) => [message.id, message]));
  const out: PinnedItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.threadId}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // #4438: answered here a moment ago: it leaves at once, the count goes
    // down and the next one moves up, wherever its card lives (a topic of
    // the conversation the store has not loaded, another conversation)
    if (answered.has(key)) continue;
    const served = item.message && typeof item.message === "object" ? item.message as Message : undefined;
    const local = item.threadId === threadId && item.messageId ? byId.get(item.messageId) : undefined;
    // the store's copy lacks what the server adds to an input request row
    // (its card), so it only says whether the row is settled
    const live = approvals.find((pending) => matches(item, pending));
    const message = local && served ? { ...served, ...local, ...(served.attention && !local.attention ? { attention: served.attention } : {}) } : local ?? served ?? live?.message;
    const drawn = drawnAs(item, message, threadId, live);
    if (drawn === "settled") continue;
    const base = { key, at: item.at, item, ...(item.threadId !== threadId ? { threadId: item.threadId } : {}) };
    if (!drawn) out.push({ ...base, kind: "other" });
    else if (drawn.kind === "approval") out.push({ ...base, kind: "approval", pending: drawn.pending });
    else if (drawn.kind === "request") out.push({ ...base, kind: "request", message: drawn.message, card: drawn.card });
    else out.push({ ...base, kind: drawn.kind, message: drawn.message });
  }
  // #3615: a live approval of this conversation the server's list does not
  // carry yet (the list is read again a moment after the card opens, or could
  // not be read) is pinned as it is: the card that waits on the person right
  // now never waits for the list to show over the box. Once the list carries
  // it, the server's item is the one drawn (matched above).
  const listed = (pending: Pending) => items.some((item) => matches(item, pending));
  for (const pending of approvals) {
    if (listed(pending)) continue;
    const where = pending.threadId ?? threadId;
    const key = `${where}:${pending.requestId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const title = pending.message.card?.title || pending.detail || pending.tool;
    const item: ServedWaitingItem = {
      id: pending.requestId, kind: "approval", botId: pending.message.from?.botId ?? "", botName: pending.askedBy ?? "",
      threadId: where, messageId: pending.message.id, at: pending.message.at, ageMs: 0, title, text: pending.detail || title,
      options: pending.message.card?.options ?? [], answerWith: "decision", freeText: false, skippable: true,
    };
    // a parallel task's approval carries its own thread, where the decision goes
    out.push({ key, at: item.at, item, kind: "approval", pending });
  }
  // #3681: a question of this conversation the list does not carry yet is
  // pinned the same way: the conversation leaves it to the pinned card from
  // its first frame, never drawn there for a moment and then taken away.
  for (const message of pendingQuestions(fresh, true)) {
    if (items.some((item) => item.threadId === threadId && (item.messageId === message.id || item.id === message.card?.requestId))) continue;
    const key = `${threadId}:${message.card?.requestId ?? message.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const first = message.card?.questionRequest?.questions[0];
    const title = first?.question || message.card?.title || "";
    const options = first ? (first.options ?? []).map((option) => option.label) : message.card?.options ?? [];
    const item: ServedWaitingItem = {
      id: message.card?.requestId ?? message.id, kind: "question", botId: message.from?.botId ?? "", botName: message.from?.name ?? "",
      threadId, messageId: message.id, at: message.at, ageMs: 0, title, text: title,
      options, answerWith: options.length ? "option" : "text", freeText: first?.custom !== false, skippable: true,
    };
    out.push({ key, at: item.at, item, kind: "question", message });
  }
  return out;
}

/** #4440: where an item the pinned card draws without its conversation's
 * card (`other`) is answered in words or skipped: a routine run's form or a
 * question in words, both settled by the server's one route for them
 * (POST /api/approvals/handled). Undefined for a kind this app has no route
 * for: that one is answered in its conversation. */
export function servedItemPlace(item: ServedWaitingItem): { botId: string; threadId: string; messageId: string } | undefined {
  if ((item.kind !== "form" && item.kind !== "request") || !item.messageId) return undefined;
  return { botId: item.botId, threadId: item.threadId, messageId: item.messageId };
}

/** #4440 (a form card stayed pinned eleven hours with its text and no
 * control): what the server allows on such an item, drawn as the standard
 * question in words. Its text is the question, its options one-tap rows and
 * the field in words always there; null when the server allows neither words
 * nor an option, or this app has no route for it. */
export function servedWordsCard(item: ServedWaitingItem): PersonAttentionCard | null {
  const place = servedItemPlace(item);
  if (!place || (!item.freeText && !item.options.length)) return null;
  return {
    kind: "question",
    items: [{ text: item.text || item.title }],
    ...(item.options.length ? { choices: item.options } : {}),
    botId: item.workBotId ?? item.botId,
    botName: item.botName,
    threadId: item.workThreadId ?? item.threadId,
    ...(item.threadTitle ? { threadTitle: item.threadTitle } : {}),
    ...(item.routineName ? { routineName: item.routineName } : {}),
    sourceMessageId: place.messageId,
  };
}

/** A routine run's form as the server lists it carries the widget row the
 * conversation draws (checkboxes, fields, its actions). The pinned card
 * draws that same row with the same component, never words and a text box:
 * a checklist must be answered with its own controls. Undefined for a
 * form whose row has no control (it reads as its words, servedWordsCard). */
export function servedWidgetMessage(item: ServedWaitingItem): Message | undefined {
  if (item.kind !== "form" || !item.message || typeof item.message !== "object") return undefined;
  const message = item.message as Message;
  const root = message.widget?.root;
  if (message.kind !== "widget" || !root || typeof root !== "object" || typeof root.type !== "string") return undefined;
  // a tree with nothing to press or fill reads as its words
  return widgetActions(root).length || widgetFields(root).length ? message : undefined;
}

/** #3681, the owner's rule (2026-11-11): while an ask waits and the pinned
 * card of the view holds it, the conversation draws no card for it; once it
 * is answered, skipped or expired its record is back at its place. These
 * are the messages the pinned card holds: every item it draws with the
 * conversation's own card. An item of a kind this app does not know
 * (`other`) is only its text up there, so its card stays in the
 * conversation. The conversation reads this set, never a second rule. */
export function pinnedHeldIds(items: readonly PinnedItem[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const item of items) {
    if (item.kind === "other") {
      // a form's widget is drawn up here, so its row is not drawn twice
      // (one card, one state); so is a meeting's or a call's consent card
      // (#10167: the pinned card draws it with its buttons)
      const widget = servedWidgetMessage(item.item);
      if (widget) out.add(widget.id);
      else {
        const consent = item.item.message && typeof item.item.message === "object" ? (item.item.message as Message) : undefined;
        if (consent?.card?.meetingRequest || consent?.card?.phoneCallConsent) out.add(consent.id);
      }
      continue;
    }
    out.add(item.kind === "approval" ? item.pending.message.id : item.message.id);
  }
  return out;
}

/** Where "See in the conversation" lands for an ask the conversation does
 * not draw while it waits (#3681): the nearest message before it that the
 * conversation draws as words (the bot's own words that led to the ask, or
 * the person's message before them). The ask itself when nothing is. */
export function pinnedJumpTarget(messages: readonly Message[], askId: string, held: ReadonlySet<string>): string {
  const at = messages.findIndex((message) => message.id === askId);
  for (let index = at - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (held.has(message.id)) continue;
    if (message.kind === "text" && (message.text ?? "").trim()) return message.id;
  }
  return askId;
}

type InlineQuestion = Extract<PinnedItem, { kind: "question" }>;
const NO_QUESTIONS: readonly InlineQuestion[] = [];

/** The pinned card's hold, shared by one view's composer (which writes it)
 * and its conversation (which reads it). A view with no pinned card (no
 * composer, a read-only conversation, a side panel, the Approvals page)
 * provides none, and its conversation draws every card as before. */
export interface PinnedHold {
  nearby: () => ReadonlySet<string>;
  earlier: () => ReadonlySet<string>;
  mountRows: (live: boolean, ids: string[]) => () => void;
  questions: () => readonly InlineQuestion[];
  setQuestions: (items: readonly InlineQuestion[]) => void;
  get: () => ReadonlySet<string>;
  set: (ids: ReadonlySet<string>) => void;
  subscribe: (listener: () => void) => () => void;
}

const NOTHING_HELD: ReadonlySet<string> = new Set();

// #4204: what the pinned cards on screen hold, all views together. A surface
// beside the chat with no pinned card of its own (the bot panel's task
// page, its "Waiting on you" head) reads it: the card pinned over the box
// next to it is the one copy.
const heldOnScreen = new Map<PinnedHold, ReadonlySet<string>>();
let onScreen: ReadonlySet<string> = NOTHING_HELD;
const onScreenListeners = new Set<() => void>();

function showHeld(hold: PinnedHold, ids: ReadonlySet<string>): void {
  if (ids.size) heldOnScreen.set(hold, ids);
  else heldOnScreen.delete(hold);
  const all = new Set<string>();
  for (const held of heldOnScreen.values()) for (const id of held) all.add(id);
  onScreen = all.size ? all : NOTHING_HELD;
  for (const listener of onScreenListeners) listener();
}

export function createPinnedHold(): PinnedHold {
  let held = NOTHING_HELD;
  let questions = NO_QUESTIONS;
  const listeners = new Set<() => void>();
  let nearby = NOTHING_HELD;
  let earlier = NOTHING_HELD;
  let liveLists = 0;
  const publish = () => {
    nearby = liveLists && questions.length ? new Set([...held, ...questions.map(q => q.message.id)]) : held;
    showHeld(hold, nearby);
    for (const listener of listeners) listener();
  };
  const hold: PinnedHold = {
    nearby: () => nearby,
    earlier: () => earlier,
    mountRows: (live, ids) => {
      // A loaded earlier topic owns its questions. Only the live list
      // fills in missing rows. A task window without a list keeps its head.
      if (live) liveLists++;
      else earlier = new Set([...earlier, ...ids]);
      publish();
      return () => {
        if (live) liveLists--;
        else earlier = new Set([...earlier].filter(id => !ids.includes(id)));
        publish();
      };
    },
    get: () => held,
    questions: () => questions,
    setQuestions: (next) => {
      if (questions.length === next.length && next.every((item, i) =>
        item.key === questions[i]!.key && item.message === questions[i]!.message)) return;
      questions = next;
      publish();
    },
    set: (ids) => {
      if (ids.size === held.size && [...ids].every((id) => held.has(id))) return;
      held = ids.size ? ids : NOTHING_HELD;
      publish();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return hold;
}

/** One per view with a composer (the chat, a room, a task's coding window
 * over the chat, #4204): a window nested in the chat that brings its own
 * composer provides its own, so it never writes into the chat's hold. */
export const PinnedHoldContext = createContext<PinnedHold | null>(null);

const noSubscribe = () => () => undefined;
const nothingHeld = () => NOTHING_HELD;
const subscribeOnScreen = (listener: () => void) => {
  onScreenListeners.add(listener);
  return () => onScreenListeners.delete(listener);
};
const getOnScreen = () => onScreen;

/** The messages this view's pinned card holds right now (empty without one). */
export function usePinnedHeld(): ReadonlySet<string> {
  const hold = use(PinnedHoldContext);
  return useSyncExternalStore(hold?.subscribe ?? noSubscribe, hold?.get ?? nothingHeld, hold?.get ?? nothingHeld);
}

const noQuestions = () => NO_QUESTIONS;
export function useInlineWaitingQuestions() {
  const hold = use(PinnedHoldContext);
  return useSyncExternalStore(hold?.subscribe ?? noSubscribe, hold?.questions ?? noQuestions, noQuestions);
}

/** A parallel task or an older topic can ask outside the mounted window.
 * Keep the original message where present and route each answer to its asker. */
export function useQuestionRows(windowRows: Message[], live = true) {
  const hold = use(PinnedHoldContext);
  const questions = useInlineWaitingQuestions();
  const earlier = useSyncExternalStore(hold?.subscribe ?? noSubscribe, hold?.earlier ?? nothingHeld, nothingHeld);
  const key = live || !questions.length ? "" : questions.filter(q =>
    windowRows.some(row => row.id === q.message.id)).map(q => q.message.id).join("\0");
  useLayoutEffect(() => {
    if (live || key) return hold?.mountRows(live, key ? key.split("\0") : []);
  }, [hold, live, key]);
  return useMemo(() => {
    const threads = new Map<string, string>();
    if (!live || !questions.length) return { messages: windowRows, threads };
    const seen = new Set(windowRows.map(row => row.id));
    const extra: Message[] = [];
    for (const { message, threadId } of questions) {
      if (threadId) threads.set(message.id, threadId);
      if (seen.has(message.id) || earlier.has(message.id)) continue;
      seen.add(message.id);
      extra.push(message);
    }
    if (!extra.length) return { messages: windowRows, threads };
    const messages = [...windowRows];
    for (const row of extra) {
      const index = messages.findIndex(other => other.at > row.at);
      messages.splice(index < 0 ? messages.length : index, 0, row);
    }
    return { messages, threads };
  }, [questions, windowRows, earlier, live]);
}

/** #4204: what a "Waiting on you" head leaves to a pinned card. Inside a
 * view (a window over the chat, whose composer and pinned card stay below
 * it, or a window with its own composer), the view's own hold; beside the
 * chat with no view of its own (the bot panel), every pinned card on
 * screen. The same set the conversation reads (pinnedHeldIds), never a
 * second rule. */
export function usePinnedHeldNearby(): ReadonlySet<string> {
  const hold = use(PinnedHoldContext);
  const own = useSyncExternalStore(hold?.subscribe ?? noSubscribe, hold?.nearby ?? nothingHeld, nothingHeld);
  const anywhere = useSyncExternalStore(subscribeOnScreen, getOnScreen, getOnScreen);
  return hold ? own : anywhere;
}

/** The composer tells its view what its pinned card holds; nothing once it
 * is gone (the view then draws its cards again). Before paint, so the card
 * never shows twice for a frame. */
export function usePublishPinnedHold(items: readonly PinnedItem[], questions = NO_QUESTIONS): void {
  const hold = use(PinnedHoldContext);
  const ids = pinnedHeldIds(items);
  const key = [...ids].join("\u0000");
  useLayoutEffect(() => {
    hold?.set(key ? new Set(key.split("\u0000")) : NOTHING_HELD);
  }, [hold, key]);
  useLayoutEffect(() => hold?.setQuestions(questions), [hold, questions]);
  useLayoutEffect(() => () => {
    hold?.set(NOTHING_HELD);
    hold?.setQuestions(NO_QUESTIONS);
  }, [hold]);
}

/** What makes a bot's or a room's waiting list worth reading again: its
 * topics, their activity and what it waits on (useServerWaitingItems'
 * `stamp`; the composer's pinned row and the bot panel's Suggestions). */
export function waitingStamp(owner: { threadId: string; tasks?: ReadonlyArray<{ threadId: string; activity?: string | null; unread?: boolean }>; waitingOn?: { threadId?: string } | null } | undefined): string {
  if (!owner) return "";
  const tasks = (owner.tasks ?? []).map((task) => `${task.threadId}:${task.activity ?? ""}:${task.unread ? 1 : 0}`).join(",");
  return `${owner.threadId}|${owner.waitingOn?.threadId ?? ""}|${tasks}`;
}

/** #4438: the waiting list's query; `opening`, the first read of a chat's
 * list (the person opened the chat or its pinned card): the bots re-check
 * their cards whose facts are old. A poll or a frame's reload never says so. */
export function waitingQuery(query: string, opening: boolean): string {
  return opening ? `${query}&opened=1` : query;
}

/** The server's items that wait on the person in one bot's conversations
 * (`botId`), or in a room's threads (`threads`, no bot). `stamp` changes
 * when the bot's waiting state or topics change: the list is read again. */
export function useServerWaitingItems(botId: string | undefined, threads: readonly string[], stamp: string, room = false): ServedWaitingItem[] {
  const [items, setItems] = useState<ServedWaitingItem[]>([]);
  const waitingNow = useRef<Set<string>>(new Set());
  waitingNow.current = new Set(items.map((item) => item.threadId));
  const threadsKey = threads.join("\u0000");
  const active = Boolean(botId) || (room && threads.length > 0);
  const openedPlace = useRef<string | null>(null);
  useEffect(() => {
    if (!active) {
      setItems([]);
      return;
    }
    let live = true;
    let soon: number | undefined;
    const own = new Set(threadsKey ? threadsKey.split("\u0000") : []);
    const query = botId && !room ? `/api/approvals?waiting=1&botId=${encodeURIComponent(botId)}` : "/api/approvals?waiting=1";
    // #4438: the first read of this chat's list is the person opening it
    const place = `${botId ?? ""}\u0000${room ? 1 : 0}\u0000${threadsKey}`;
    const load = () => {
      const opening = openedPlace.current !== place;
      openedPlace.current = place;
      api<{ waiting?: ServedWaitingItem[] }>(waitingQuery(query, opening))
        .then((body) => {
          if (!live) return;
          const all = Array.isArray(body.waiting) ? body.waiting.filter((item) => item && typeof item.id === "string" && typeof item.threadId === "string") : [];
          setItems(room ? all.filter((item) => own.has(item.threadId)) : all);
        })
        .catch(() => undefined);
    };
    const loadSoon = () => {
      if (soon !== undefined) return;
      soon = window.setTimeout(() => {
        soon = undefined;
        load();
      }, WAITING_RELOAD_DELAY_MS);
    };
    load();
    const stop = listenLiveFrames({
      onFrame: (frame) => {
        if (waitingChangeFrame(frame as Parameters<typeof waitingChangeFrame>[0], own, waitingNow.current)) loadSoon();
      },
      onMissedFrames: loadSoon,
    });
    const timer = window.setInterval(load, WAITING_ITEMS_POLL_MS);
    return () => {
      live = false;
      stop();
      if (soon !== undefined) window.clearTimeout(soon);
      window.clearInterval(timer);
    };
  }, [active, botId, room, stamp, threadsKey]);
  return items;
}
