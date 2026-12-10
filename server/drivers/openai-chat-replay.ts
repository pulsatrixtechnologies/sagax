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
// replay, where the same bytes would only be read again in full.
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

export interface SentTurn {
  /** The bot the turn ran for: a room runs every member on one thread, and
   * one bot's tool rounds are not another's. */
  botId: string | undefined;
  /** The model that read it. Another model has no cache of it and may refuse
   * the first one's reasoning fields, so it gets the stored form. */
  model: string;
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
export function sentTurn(input: { botId: string | undefined; model: string; content: OpenAIChatMessage["content"]; replayed: string }): SentTurn | undefined {
  if (typeof input.content !== "string") return undefined;
  const differs = input.content !== input.replayed;
  return {
    botId: input.botId,
    model: input.model,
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
 * Returns the budget left. */
export function placeSentTurn(
  replay: SentReplay,
  transcript: ReadonlyArray<{ role: "user" | "assistant"; text: string }>,
  index: number,
  sent: SentTurn,
  budget: number,
): number {
  if (sent.bytes > budget) return budget;
  if (sent.user !== undefined) replay.user.set(index, sent.user);
  if (sent.rounds?.length) {
    replay.rounds.set(index, sent.rounds);
    const texts = [...(sent.texts ?? [])];
    for (let at = index + 1; at < transcript.length && texts.length && transcript[at]!.role === "assistant"; at++) {
      if (transcript[at]!.text.trim() !== texts[0]) continue;
      replay.skipped.add(at);
      texts.shift();
    }
  }
  return budget - sent.bytes;
}

/** One runtime's memory of what its running turns sent, and of whether its
 * server has served prompt tokens from its cache: the measured sign that a
 * request starting with the previous one's bytes is read from it. */
export function createSentTurns() {
  const running = new WeakMap<OpenAIChatMessage, SentTurn>();
  let cacheSeen = false;
  return {
    get cacheSeen() { return cacheSeen; },
    /** Which turns this turn replays as sent, and the bytes they may add: none until the server has read from its cache. */
    asSent(botId: string | undefined, model: string, window: number | undefined): { applies: (sent: SentTurn) => boolean; budget: number } | undefined {
      return cacheSeen ? { applies: (sent) => sent.botId === botId && sent.model === model, budget: sentTurnBudget(window) } : undefined;
    },
    /** The user message a turn is about to send, with its record. */
    sent(request: OpenAIChatMessage, sent: SentTurn | undefined): OpenAIChatMessage {
      if (sent) running.set(request, sent);
      return request;
    },
    /** A turn ended: note a cache read, and keep the tool rounds of a turn that ended well. */
    ended(input: { request: OpenAIChatMessage; rounds: readonly OpenAIChatMessage[]; model: string; ok: boolean; cachedInput?: number }): void {
      if ((input.cachedInput ?? 0) > 0) cacheSeen = true;
      const sent = running.get(input.request);
      if (sent && input.ok) keepSentRounds(sent, input.rounds, input.model);
    },
  };
}
