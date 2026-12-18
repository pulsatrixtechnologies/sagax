// Reading the stable prefix once, ahead of the first turn (D-20261210-013,
// M-20261209-045).
//
// A model server on this machine or network reads a request from its first
// byte to its last before it writes a word. What it has read it keeps, and
// a later request that starts with the same bytes is read from there on.
// After an update that changes the text of one tool, nothing of the list is
// kept: the first conversation reads all of it, about fourteen seconds for
// sixteen thousand tokens on the machine it was measured on.
//
// So the server is asked to read that prefix once, with nobody waiting: a
// warm (`warmOnly` with `cachePrime`, server/contracts.ts) of a bot sends the
// request a first turn of that bot would send, minus the person's words, and
// asks for one token at most. Two requests at most per warm, one after the
// other: first the part every bot of the server shares (the tool list and
// the head of the system prompt, up to the first section that is a bot's
// own), then the bot's whole stable prefix. The first leaves a point the
// server can start again from for any bot; the second, for this bot.
//
// Nothing is shown and nothing is kept: no event leaves the runtime, no
// usage is reported, no record is written for the thread. A request that
// fails changes nothing: the first turn reads what was not read.
//
// It only ever goes to a server on this network (`RuntimeOptions.localModel`,
// set from the server's address): the runtime of a hosted provider never
// creates this object, so no request of this kind can draw on an account
// (M-20261128-331). Among those servers, it goes to one that has not answered
// yet in this run, or that reports how many prompt tokens it served from its
// cache. A server that answered without that count keeps no prefix, and one
// that put a price on an answer bills someone: either is left alone from then
// on.
//
// Why a separate read of the shared part (measured on one engine, 2026-12-10):
// such a server resumes a prompt only from a point it saved, at the end of a
// prompt it read or where a prompt stopped matching an earlier one. The read
// of a bot's prefix stops matching the shared read where the bot's own text
// starts, so the server saves a point there that every bot of it resumes from.
//
// A turn always goes first. This runtime does not put its requests in a
// line: each one is posted as it comes, and the server's own queue orders
// them. So a read carries the background mark that queue knows
// (`x-gate-priority`, #5928), and the moment a turn starts here the read in
// flight is aborted and the ones waiting are dropped: the turn then reads
// the prefix itself, as it always did.
import { createHash } from "node:crypto";
import type { SendTurnInput } from "../contracts.ts";
import { COMPACT_BOT_LAST } from "../context/compact-prompt.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import type { OpenAIChatMessage } from "./openai-chat-message.ts";
import type { Completion } from "./openai-chat-types.ts";

/** The chat contract wants a user message after the system one. This is the
 * only byte of a read that a real first turn does not start with. */
export const PREFIX_READ_USER = ".";

/** Prefixes remembered as read, per runtime. Past it the oldest goes, and
 * would be read again when asked: a read of a prefix the server still holds
 * costs it a few tokens. */
const MAX_READ_PREFIXES = 64;

/** The head of the stable half that every bot of the server sends: its
 * leading sections, up to the first one that is a bot's own
 * (COMPACT_BOT_LAST, server/context/compact-prompt.ts). Undefined when the
 * sections do not describe the half, or when nothing of it is shared. */
export function sharedPromptHead(turn: Pick<SendTurnInput, "systemStable" | "systemStableSections">): string | undefined {
  const stable = turn.systemStable;
  if (typeof stable !== "string" || !turn.systemStableSections?.length) return undefined;
  let head = "";
  for (const section of turn.systemStableSections) {
    if (COMPACT_BOT_LAST.includes(section.id)) break;
    head += section.text;
  }
  return head.trim() && head.length < stable.length && stable.startsWith(head) ? head : undefined;
}

/** How a read ended: the server holds the prefix (`read`); it failed or a turn took its place (`not-read`); the server
 * keeps no prefix, so none is asked of it any more (`unwanted`). */
export type PrefixReadOutcome = "read" | "not-read" | "unwanted";

export interface PrefixWarmDeps {
  /** One completion, as a turn sends it (openai-chat-completion.ts `complete`). */
  complete: (
    messages: OpenAIChatMessage[], model: string, stream: boolean, signal: AbortSignal | undefined, onDelta: undefined,
    tools: ChatToolDefinition[], onUsage: undefined, maxTokens: number, apiKey: string, effort: SendTurnInput["effort"],
    conversationId: string, background: boolean,
  ) => Promise<Completion>;
  /** A turn is running on this runtime. */
  busy: () => boolean;
}

/** Whether a server's answer says a read is worth asking of it: it counts what it served from its cache, and puts no price on it. */
const worthReading = (cachedInput: number | undefined, costUsd: number | undefined) =>
  typeof cachedInput === "number" && !(typeof costUsd === "number" && costUsd > 0);

export interface PrefixRead {
  model: string;
  key: string;
  /** The conversation the read pre-reads. Its tool list goes out in the fixed order of that conversation
   * (openai-chat-tool-list.ts `ordered`), the very bytes its turns send (#8286). */
  conversation: string;
  effort: SendTurnInput["effort"];
  tools: ChatToolDefinition[];
  /** The request of a first turn of this bot with nothing typed (openai-chat.ts `messagesFor`). */
  messages: OpenAIChatMessage[];
  /** sharedPromptHead of the same turn. */
  sharedHead?: string;
}

export function createPrefixWarm(deps: PrefixWarmDeps) {
  /** Fingerprints of the prefixes this runtime's server was asked to read and answered. */
  const read = new Set<string>();
  /** Whether reads are worth asking of this server (worthReading): unknown until it answers once. */
  let worth: boolean | undefined;
  let tail: Promise<void> = Promise.resolve();
  let inFlight: AbortController | null = null;
  /** Moves on each time a turn starts: a read asked for before then is dropped. */
  let epoch = 0;
  /** How the last read asked for ended. */
  let last: PrefixReadOutcome = "not-read";

  const print = (model: string, tools: ChatToolDefinition[], messages: OpenAIChatMessage[]) =>
    createHash("sha256").update(JSON.stringify([model, tools, messages])).digest("base64url");

  const send = async (job: PrefixRead, messages: OpenAIChatMessage[], asked: number): Promise<void> => {
    const id = print(job.model, job.tools, messages);
    last = worth === false ? "unwanted" : read.has(id) ? "read" : "not-read";
    if (last !== "not-read" || asked !== epoch || deps.busy()) return;
    const abort = new AbortController();
    inFlight = abort;
    try {
      const reply = await deps.complete(messages, job.model, true, abort.signal, undefined, job.tools, undefined, 1, job.key, job.effort, job.conversation, true);
      worth = worthReading(reply.usage?.cachedInput, reply.usage?.costUsd);
      read.add(id);
      last = worth ? "read" : "unwanted";
      if (read.size > MAX_READ_PREFIXES) read.delete(read.values().next().value!);
    } catch {
      // Silent: a server still loading, a refusal, a turn that took the place. The first turn reads what was not read.
    } finally {
      if (inFlight === abort) inFlight = null;
    }
  };

  return {
    /** Whether a read may be asked of this server now: it has not answered yet in this run, or its answers are worth it. */
    get wanted() { return worth !== false; },
    /** What a turn's answer said: how much of its prompt came from the cache, and its price. */
    heard(cachedInput: number | undefined, costUsd?: number): void {
      worth = worthReading(cachedInput, costUsd);
    },
    /** Queue the reads of one bot's prefix: the shared part, then the whole. Never awaited by a turn. */
    ask(job: PrefixRead): void {
      if (worth === false) return;
      const asked = epoch;
      const system = job.messages[0]?.role === "system" ? job.messages[0] : undefined;
      const shared: OpenAIChatMessage[] | undefined = system && job.sharedHead
        ? [{ ...system, content: job.sharedHead }, { role: "user", content: PREFIX_READ_USER }]
        : undefined;
      tail = tail
        .then(() => (shared ? send(job, shared, asked) : undefined))
        .then(() => send(job, job.messages, asked));
    },
    /** A turn starts on this runtime: it goes first. */
    yield(): void {
      epoch += 1;
      inFlight?.abort();
    },
    /** Resolves once every read asked so far is over, with how the last one ended. */
    settled(): Promise<PrefixReadOutcome> {
      return tail.then(() => (worth === false ? "unwanted" : last));
    },
  };
}

export type PrefixWarm = ReturnType<typeof createPrefixWarm>;
