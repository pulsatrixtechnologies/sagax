// The tool list a chat turn sends (D-20261209-059, M-20261209-045).
//
// The list rides at the head of every request. A server that reads its
// prompt slowly pays for each tool before its first word: 39 tools were
// 49 KB, about 13,000 tokens, most of a cold read. Two things are done
// here, for any OpenAI-compatible server and by what the server shows,
// never by its name or address:
//
// 1. A shorter list. A compact turn (compact-prompt.ts) already lists the
//    agents core and leaves every other tool one search_tools / call_tool
//    away. A bot with no recorded use got the wide core; the chat-turn core
//    (chatTurnCore, what a bot with recorded use and a small window already
//    get) is listed instead, unless the server has been measured reading its
//    prompt fast: at FAST_PROMPT_READ_TOKENS_PER_SECOND the tools the wide
//    core adds cost less than the one extra round trip a search takes.
//    Nothing is removed from the bot: every tool stays one search away, and
//    a tool it uses becomes a pin of its own list (tool-keep.ts).
//
// 2. A fixed order. A tool keeps the place it had the first time the
//    conversation listed it; a tool that arrives later (a server mounted in
//    the middle of a conversation) goes after the ones already listed. The
//    bytes a server has cached for the head of the list stay the same.
import type { SendTurnInput } from "../contracts.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import { chatTurnCore } from "./chat-size-limit.ts";
import type { createChatCompletions } from "./openai-chat-completion.ts";
import { MAX_DELIVERED_THREADS } from "./openai-chat-shared.ts";

/** A server that reads this many prompt tokens a second or more keeps the
 * wide core: the 8 tools it adds (about 2,700 tokens) are read in half a
 * second, the time of the one extra model call a search costs. */
export const FAST_PROMPT_READ_TOKENS_PER_SECOND = 5_000;
/** Fewer tokens read than this say nothing about speed: the wait is then
 * the network and the queue, not the reading. */
export const MIN_READ_SAMPLE_TOKENS = 2_000;
/** Tool names remembered for one conversation's order. */
const MAX_ORDERED_NAMES = 4_096;

type ChatComplete = ReturnType<typeof createChatCompletions>["complete"];

export function createChatToolList(now: () => number = Date.now) {
  /** The fastest prompt reading this server has shown, in tokens a second.
   * A wait in its queue only makes a reading look slower, so the fastest is
   * the nearest to its real speed. Undefined until one is measured. */
  let fastest: number | undefined;
  /** Whether a conversation lists the chat-turn core, decided at its first
   * turn here and kept: its list never changes under it. */
  const short = new Map<string, boolean>();
  /** The order a conversation first listed each tool in. */
  const order = new Map<string, string[]>();
  const remember = <T>(map: Map<string, T>, key: string, value: T) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > MAX_DELIVERED_THREADS) map.delete(map.keys().next().value!);
  };

  /** One streamed answer: the prompt tokens the server read (the ones it did
   * not serve from its cache) and the time before its first token. A server
   * that does not say what it cached gives no measure. */
  const noteRead = (sample: { input: number; cachedInput?: number; firstTokenMs: number }) => {
    if (typeof sample.cachedInput !== "number") return;
    const read = sample.input - sample.cachedInput;
    if (!(read >= MIN_READ_SAMPLE_TOKENS) || !(sample.firstTokenMs > 0)) return;
    const rate = read / (sample.firstTokenMs / 1000);
    if (fastest === undefined || rate > fastest) fastest = rate;
  };

  /** The tools in the order this conversation first listed them, new ones
   * after. The same array when nothing moves. */
  const ordered = (threadId: string | undefined, tools: ChatToolDefinition[]): ChatToolDefinition[] => {
    if (!threadId || !tools.length) return tools;
    const known = order.get(threadId) ?? [];
    const rank = new Map(known.map((name, index) => [name, index]));
    for (const tool of tools) if (!rank.has(tool.function.name)) rank.set(tool.function.name, rank.size);
    if (rank.size > known.length) remember(order, threadId, [...rank.keys()].slice(0, MAX_ORDERED_NAMES));
    const sorted = tools.map((tool, index) => ({ tool, index }))
      .sort((a, b) => (rank.get(a.tool.function.name)! - rank.get(b.tool.function.name)!) || (a.index - b.index))
      .map(({ tool }) => tool);
    return sorted.every((tool, index) => tool === tools[index]) ? tools : sorted;
  };

  return {
    noteRead,
    ordered,
    /** Tokens a second, once measured. */
    get promptReadRate(): number | undefined { return fastest; },
    /** The turn with the list this server gets: the chat-turn core for a
     * compact turn on the wide core, unless the server reads fast. */
    forTurn(turn: SendTurnInput): SendTurnInput {
      const compact = turn.compactPrompt;
      if (!compact || compact.agents.core !== "default") return turn;
      const decided = short.get(turn.threadId) ?? !(fastest !== undefined && fastest >= FAST_PROMPT_READ_TOKENS_PER_SECOND);
      remember(short, turn.threadId, decided);
      return decided ? { ...turn, compactPrompt: chatTurnCore(compact) } : turn;
    },
    /** `complete` with the list in its fixed order, and each streamed answer measured. */
    measured(complete: ChatComplete): ChatComplete {
      return async (messages, model, stream, signal, onDelta, tools = [], onUsage, maxTokens, apiKey, effort, conversationId, background) => {
        const started = now();
        let first: number | undefined;
        const completion = await complete(messages, model, stream, signal,
          onDelta ? (delta, kind) => { first ??= now(); onDelta(delta, kind); } : undefined,
          ordered(conversationId, tools), onUsage, maxTokens, apiKey, effort, conversationId, background);
        if (stream && first !== undefined && completion.usage) {
          noteRead({ input: completion.usage.input, cachedInput: completion.usage.cachedInput, firstTokenMs: first - started });
        }
        return completion;
      };
    },
  };
}
