// Replaying a turn exactly as it was sent (D-20261209-059, M-20261209-045).
//
// A server that keeps a prefix cache reads again everything after the first
// byte that differs from a request it already read. The stored transcript
// holds what the person typed and what the bot answered, so a replay built
// from it alone dropped two things the previous request carried: the
// automatic recall block in front of the person's message, and the tool
// rounds of the turn (the assistant's tool calls and their results). The
// cache then stopped at the previous user message on every turn.
//
// What was sent is kept here, beside the record of the user message that
// carried it (openai-chat.ts `delivered`), and replayed as it was: the next
// request starts with the bytes of the previous one and only adds to them.
// In memory only, like those records: after a restart, a compaction or a
// window that moved past the turn, the turn replays as stored, once.
//
// It applies to a server that has reported prompt tokens served from its
// cache (`usage.prompt_tokens_details.cached_tokens`): there a stable prefix
// is read from the cache. A server that reports none keeps the shorter
// replay, where the same bytes would only be read again in full, and no tool
// round is kept for it.
//
// A kept form goes back only where it already went: the same bot, model,
// account and speaker (SentTo). Anyone else's turn replays that turn as
// stored. It leaves memory with its thread (createSentTurns `forget`).
import { createHmac, randomBytes } from "node:crypto";
import type { OpenAIChatMessage } from "./openai-chat-message.ts";

/** Bytes the turns replayed as sent may add to one request, beside the bytes
 * the notes already add (MAX_REPLAY_EXTRA_BYTES). Spent oldest first, so a
 * turn keeps its form for as long as it stays in the window; a turn that
 * does not fit replays as stored and the ones after it are still tried. */
export const MAX_SENT_TURN_BYTES = 24_000;

/** The same bound for a model whose window is known: a quarter of it, at
 * the four bytes a token the fold counts (context-budget.ts), so the replay
 * never pushes a small window into a cut on every turn. */
export function sentTurnBudget(window: number | undefined): number {
  return typeof window === "number" && Number.isFinite(window) && window > 0
    ? Math.min(MAX_SENT_TURN_BYTES, Math.floor(window))
    : MAX_SENT_TURN_BYTES;
}

/** Where a turn went and for whom. What it sent is replayed as sent only to
 * a turn with the same four; every other turn gets the stored form. */
export interface SentTo {
  /** The bot the turn ran for: a room runs every member on one thread, and
   * one bot's tool rounds are not another's. */
  botId: string | undefined;
  /** The model that read it. Another model has no cache of it and may refuse
   * the first one's reasoning fields, so it gets the stored form. */
  model: string;
  /** The account that received it, as a mark of the key the turn resolved
   * (accountOf): the tool results one account read are not sent to another,
   * after a change of account under the same model name included. */
  account: string;
  /** The person the turn acted for (SendTurnInput.principalId). A room runs
   * several people on one thread and one bot, each maybe on their own key:
   * what one person's turn sent is not sent again on another person's. */
  speaker: string | undefined;
}

const ACCOUNT_MARK_KEY = randomBytes(32);
/** A one-way mark of a key, to tell two accounts apart: an HMAC under a
 * value this process drew at start. Never the key, and only ever held in
 * memory beside what the turn sent: not written, logged or sent anywhere. */
export const accountOf = (key: string): string => createHmac("sha256", ACCOUNT_MARK_KEY).update(key).digest("base64url");

export function sentTo(turn: { botId?: string; principalId?: string }, model: string, key: string): SentTo {
  return { botId: turn.botId, model, account: accountOf(key), speaker: turn.principalId };
}

const sameSentTo = (a: SentTo, b: SentTo) => a.botId === b.botId && a.model === b.model && a.account === b.account && a.speaker === b.speaker;

export interface SentTurn extends SentTo {
  /** The user message as it went out, when it differs from the form the
   * notes replay (it carried automatic recall). */
  user?: string;
  /** The tool rounds after it in the turn's last request, as sent. */
  rounds?: OpenAIChatMessage[];
  /** The text those rounds' assistant messages carried. The transcript holds
   * each as a message of its own, which the replay then leaves out. */
  texts?: string[];
  /** Bytes this form adds to the request over the stored one. */
  bytes: number;
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** The record of a turn that just went out: its user message as sent. Tool
 * rounds are added when the turn ends (keepSentRounds). Undefined for a
 * message with pictures, which never replays as sent. */
export function sentTurn(input: { to: SentTo; content: OpenAIChatMessage["content"]; replayed: string }): SentTurn | undefined {
  if (typeof input.content !== "string") return undefined;
  const differs = input.content !== input.replayed;
  return {
    ...input.to,
    ...(differs ? { user: input.content } : {}),
    bytes: differs ? Buffer.byteLength(input.content) - Buffer.byteLength(input.replayed) : 0,
  };
}

/** Keep the tool rounds of a finished turn on its record. Only the plain
 * shape is kept: assistant messages that call tools, each followed by its
 * text results. A turn that also carried a steered message, a corrective
 * note, a nudge or a screenshot replays as stored, as before. */
export function keepSentRounds(sent: SentTurn, rounds: readonly OpenAIChatMessage[], model: string): void {
  sent.model = model;
  if (!rounds.length) return;
  const open = new Set<string>();
  for (const message of rounds) {
    if (message.role === "assistant" && message.tool_calls?.length && (message.content === null || typeof message.content === "string")) {
      if (open.size) return;
      for (const call of message.tool_calls) open.add(call.id);
    } else if (message.role === "tool" && typeof message.content === "string" && message.tool_call_id && open.delete(message.tool_call_id)) {
      continue;
    } else {
      return;
    }
  }
  if (open.size) return;
  const bytes = bytesOf(rounds);
  if (sent.bytes + bytes > MAX_SENT_TURN_BYTES) return;
  sent.rounds = [...rounds];
  sent.texts = rounds.flatMap((message) => message.role === "assistant" && typeof message.content === "string" && message.content.trim() ? [message.content.trim()] : []);
  sent.bytes += bytes;
}

/** Let go of a turn's kept tool rounds: it replays its rounds as stored from now on. */
export function dropSentRounds(sent: SentTurn | undefined): void {
  if (!sent?.rounds) return;
  sent.bytes -= bytesOf(sent.rounds);
  delete sent.rounds;
  delete sent.texts;
}

/** Where the sent forms go in a replay: the user content by transcript
 * index, the rounds to put after it, and the transcript entries those rounds
 * already carry. */
export interface SentReplay {
  user: Map<number, string>;
  rounds: Map<number, OpenAIChatMessage[]>;
  skipped: Set<number>;
}

export function emptySentReplay(): SentReplay {
  return { user: new Map(), rounds: new Map(), skipped: new Set() };
}

/** Place one turn's sent form at its user message, when the budget holds it.
 * Returns the budget left. A turn is placed whole or not at all: when a text
 * its kept rounds carry is no longer among the stored replies of the turn
 * (the stored copy was edited, redacted, cut short or removed), nothing of
 * the kept form is placed and the turn replays as stored, so no text goes
 * out twice and nothing the transcript dropped comes back. */
export function placeSentTurn(
  replay: SentReplay,
  transcript: ReadonlyArray<{ role: "user" | "assistant"; text: string }>,
  index: number,
  sent: SentTurn,
  budget: number,
): number {
  if (sent.bytes > budget) return budget;
  if (sent.rounds?.length) {
    const texts = [...(sent.texts ?? [])];
    const carried: number[] = [];
    for (let at = index + 1; at < transcript.length && texts.length && transcript[at]!.role === "assistant"; at++) {
      if (transcript[at]!.text.trim() !== texts[0]) continue;
      carried.push(at);
      texts.shift();
    }
    if (texts.length) return budget;
    replay.rounds.set(index, sent.rounds);
    for (const at of carried) replay.skipped.add(at);
  }
  if (sent.user !== undefined) replay.user.set(index, sent.user);
  return budget - sent.bytes;
}

/** The messages of a request: the system half, the transcript with each turn
 * in the form the replay chose for it, then this turn's own message. */
export function replayedMessages(
  system: string | undefined,
  transcript: ReadonlyArray<{ role: "user" | "assistant"; text: string }>,
  content: ReadonlyMap<number, string>,
  sent: SentReplay,
  request: OpenAIChatMessage,
): OpenAIChatMessage[] {
  return [
    ...(system ? [{ role: "system" as const, content: system }] : []),
    ...transcript.flatMap((message, index): OpenAIChatMessage[] => sent.skipped.has(index) ? [] : [
      { role: message.role, content: sent.user.get(index) ?? content.get(index) ?? message.text },
      ...(sent.rounds.get(index) ?? []),
    ]),
    request,
  ];
}

/** Turns in a row that could have read from the cache and reported nothing
 * read from it, after which the server is taken to have lost its cache and
 * gets the shorter replay again. This number is the author's choice, not a
 * measured one. One such turn is ordinary on a working cache (an entry that
 * expired during a pause, a slot the server gave to another conversation, a
 * restart), so one must not end the replay; three in a row with nothing
 * served back is a server that no longer keeps the prefix, and until then
 * each costs at most one request's sent forms (MAX_SENT_TURN_BYTES) read in
 * full. The first cached token reported afterwards turns the replay back on. */
export const CACHE_LOST_AFTER_TURNS = 3;

/** One runtime's memory of what its running turns sent, and of whether its
 * server has served prompt tokens from its cache: the measured sign that a
 * request starting with the previous one's bytes is read from it. `delivered`
 * is the runtime's record of each thread's user messages (openai-chat.ts),
 * which carries the kept forms: they are let go there, with no second list. */
export function createSentTurns(delivered: Pick<Map<string, Array<{ exact?: SentTurn }>>, "get" | "delete" | "values">) {
  const running = new WeakMap<OpenAIChatMessage, { sent: SentTurn | undefined; follows: boolean }>();
  let cacheSeen = false;
  let unread = 0;
  return {
    get cacheSeen() { return cacheSeen; },
    /** Which turns this turn replays as sent, and the bytes they may add: none until the server has read from its cache. */
    asSent(to: SentTo, window: number | undefined): { applies: (sent: SentTurn) => boolean; budget: number } | undefined {
      return cacheSeen ? { applies: (sent) => sameSentTo(sent, to), budget: sentTurnBudget(window) } : undefined;
    },
    /** The user message a turn is about to send, with its record. `follows`: the request starts with an earlier turn
     * of the thread this runtime sent, so a server with a cache has bytes of it to read back. */
    sent(request: OpenAIChatMessage, sent: SentTurn | undefined, follows: boolean): OpenAIChatMessage {
      running.set(request, { sent, follows });
      return request;
    },
    /** A turn ended: note a cache read or a run of turns without one, and keep the tool rounds of a turn that ended
     * well on a server that reads from its cache. No round is kept for any other server. */
    ended(input: { request: OpenAIChatMessage; rounds: readonly OpenAIChatMessage[]; model: string; ok: boolean; cachedInput?: number }): void {
      const turn = running.get(input.request);
      if ((input.cachedInput ?? 0) > 0) {
        cacheSeen = true;
        unread = 0;
      } else if (cacheSeen && input.ok && (turn?.follows || input.rounds.length > 0) && ++unread >= CACHE_LOST_AFTER_TURNS) {
        // A later request of the turn started with its first one, a turn that follows another with that one's:
        // nothing read back, CACHE_LOST_AFTER_TURNS times in a row. The rounds kept so far go with the replay.
        cacheSeen = false;
        unread = 0;
        for (const records of delivered.values()) for (const record of records) dropSentRounds(record.exact);
      }
      if (!turn?.sent || !input.ok) return;
      if (cacheSeen) keepSentRounds(turn.sent, input.rounds, input.model);
      else turn.sent.model = input.model;
    },
    /** A thread no longer holds what its turns sent. `thread`: it was deleted, or its engine sessions are forgotten
     * (it or a thread it carried turned confidential): every record of it goes, and its next turn replays as stored,
     * as after a restart. `message`: one of its messages was removed: the kept sent forms go, so nothing of the
     * removed message is sent again, and the notes its user messages carried stay. */
    forget(threadId: string, gone: "thread" | "message"): void {
      if (gone === "thread") delivered.delete(threadId);
      else for (const record of delivered.get(threadId) ?? []) delete record.exact;
    },
  };
}
