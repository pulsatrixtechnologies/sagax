// The tool list a chat turn sends (D-20261209-059, M-20261209-045).
//
// The list rides at the head of every request. A server that reads its
// prompt slowly pays for each tool before its first word: 39 tools were
// 49 KB, about 12,300 tokens, most of a cold read. Two things are done
// here, for any OpenAI-compatible server:
//
// 1. A shorter list, for a server that reads its prompt slowly. A compact
//    turn (compact-prompt.ts) lists the agents core and leaves every other
//    tool one search_tools / call_tool away; a bot with no recorded use gets
//    the wide core. A slow reader is listed the chat-turn core instead
//    (chatTurnCore, what a bot with recorded use and a small window already
//    get) with every tool the turn's own prompt names (shortToolList): the
//    names are read in the text the turn sends, so a tool named by any
//    section, the phone-call instruction or the person's own lines stays
//    listed. A list that is already that core gains those named tools too,
//    so a call that starts after other tools were used still lists end_call.
//    Nothing is removed from the bot: every tool stays one search
//    away, and a tool it uses becomes a pin of its own list (tool-keep.ts).
//    Which server reads slowly, never by its name:
//    - measured: the median of a model's recent readings, in prompt tokens a
//      second before its first token, is under
//      FAST_PROMPT_READ_TOKENS_PER_SECOND. At that speed or above, the tools
//      the wide core adds cost less than the one extra round trip a search
//      takes, so the wide core stays.
//    - no usable reading yet: the `localModel` flag (openai-chat-types.ts),
//      which openai-compat.ts derives from the server's address
//      (onThisNetwork: a model server on this machine or network, which
//      reads the whole request before its first token) and which already
//      makes a turn compact. A server elsewhere keeps the wide list it had,
//      until a reading shows it slow.
//
// 2. A fixed order. A tool keeps the place it had the first time the
//    conversation listed it; a tool that arrives later (a server mounted in
//    the middle of a conversation, a tool a later turn's prompt names: a
//    call that starts in a written conversation brings `end_call`) goes
//    after the ones already listed, and a tool once named stays. The bytes
//    a server has cached for the head of the list stay the same.
//
// Both are kept in memory: after a restart a conversation that continues is
// decided again, which can change its list once (one cache miss).
import { agentToolsNamedIn, guideNamedTools, turnPromptTexts } from "../context/prompt-named-tools.ts";
import type { CompactPromptInput, SendTurnInput } from "../contracts.ts";
import { catalogProfileFromEnv, compactListed } from "./agents-catalog.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import { chatTurnCore } from "./chat-size-limit.ts";
import type { createChatCompletions } from "./openai-chat-completion.ts";
import { MAX_DELIVERED_THREADS } from "./openai-chat-shared.ts";

/** A server that reads this many prompt tokens a second or more keeps the
 * wide core: the tools it adds to the short list are read in a fraction of a second, less than the one
 * extra model call a search costs. */
export const FAST_PROMPT_READ_TOKENS_PER_SECOND = 5_000;
/** Fewer tokens read than this say nothing about speed: the wait is then
 * the network and the queue, not the reading. */
export const MIN_READ_SAMPLE_TOKENS = 2_000;
/** Readings kept for one model; its speed is their median. Five is this
 * file's own choice, no decision sets it: one wait in the server's queue or
 * one cold start does not decide alone, and a server that changed (another
 * load, another machine behind the same address) is read again within a few
 * turns. */
export const READ_SAMPLES = 5;
/** Models whose readings are remembered. */
const MAX_MEASURED_MODELS = 64;
/** Tool names remembered for one conversation's order. */
const MAX_ORDERED_NAMES = 4_096;
const NO_PINS: ReadonlySet<string> = new Set();

type ChatComplete = ReturnType<typeof createChatCompletions>["complete"];

/** What the runtime knows about its server (RuntimeOptions). */
export interface ChatToolListServer {
  /** A model server on this machine or network (`localModel`, from its address). */
  localModel?: boolean;
  /** The model of a turn that names none. */
  defaultModel?: () => string;
  now?: () => number;
}

const GUIDE_SEARCH = "If a guide names a Sagax tool missing from your list, use agents_search_tools with its name, then agents_call_tool to run it.";

/** Add only names the wide core would have listed. The window fallback
 * restores the original pins if even this list exceeds the fold. */
export function shortToolList<T extends CompactPromptInput>(compact: T, agentsEnv?: Record<string, string | undefined>, named: Iterable<string> = []): T {
  const coordinating = agentsEnv ? catalogProfileFromEnv(agentsEnv).coordinating : false;
  const kept = [...named].filter((name) =>
    compactListed(name, { core: "default", pinned: NO_PINS, coordinating }) && !compactListed(name, { core: "used", pinned: NO_PINS, coordinating }));
  const core = chatTurnCore(compact);
  return { ...core, agents: { ...core.agents, pinned: [...new Set([...compact.agents.pinned, ...kept])].sort() } };
}

export function createChatToolList(server: ChatToolListServer = {}) {
  const now = server.now ?? Date.now;
  /** Each model's recent usable readings, in prompt tokens a second, the
   * newest last; a reading that says nothing is not kept (noteRead). */
  const reads = new Map<string, number[]>();
  /** Whether a conversation lists the short list, decided at its first
   * turn here and kept: its list never changes under it. */
  const short = new Map<string, boolean>();
  /** The order a conversation first listed each tool in. */
  const order = new Map<string, string[]>();
  /** The tools the prompts of a conversation's turns named so far: one
   * named once stays listed, so a later turn never takes a tool out of the
   * middle of the list. */
  const named = new Map<string, ReadonlySet<string>>();
  const remember = <T>(map: Map<string, T>, key: string, value: T, max = MAX_DELIVERED_THREADS) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > max) map.delete(map.keys().next().value!);
  };

  /** One streamed answer of a model: the prompt tokens the server read (the
   * ones it did not serve from its cache) and the time before its first
   * token. A server that does not say what it cached is counted as reading
   * its whole prompt: the most it can have read, so the fastest it can be.
   * Such a reading can show a server slow; when it looks fast it says
   * nothing (the cache may have served it). */
  const noteRead = (model: string, sample: { input: number; cachedInput?: number; firstTokenMs: number }) => {
    const exact = typeof sample.cachedInput === "number";
    const read = sample.input - (exact ? sample.cachedInput! : 0);
    if (!(read >= MIN_READ_SAMPLE_TOKENS) || !(sample.firstTokenMs > 0)) return;
    const rate = read / (sample.firstTokenMs / 1000);
    if (!exact && rate >= FAST_PROMPT_READ_TOKENS_PER_SECOND) return;
    remember(reads, model, [...(reads.get(model) ?? []), rate].slice(-READ_SAMPLES), MAX_MEASURED_MODELS);
  };

  /** Tokens a second for this model: the median of its last usable
   * readings (the slower of the middle two for an even count). Undefined
   * when it has none. */
  const promptReadRate = (model: string): number | undefined => {
    const usable = [...(reads.get(model) ?? [])].sort((a, b) => a - b);
    return usable.length ? usable[(usable.length - 1) >> 1] : undefined;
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

  /** A compact list already on the chat-turn core keeps the same turn when
   * this prompt names nothing new, so its bytes stay. A tool the instruction
   * names is pinned, and one named once stays for the conversation. Guides
   * stay one search away (D-20261212-010): only the turn's own text counts. */
  const pinNamedOnUsedCore = (turn: SendTurnInput, compact: CompactPromptInput): SendTurnInput => {
    const kept = new Set([...(named.get(turn.threadId) ?? []), ...agentToolsNamedIn(turnPromptTexts(turn))]);
    if (kept.size) remember(named, turn.threadId, kept);
    const next = shortToolList(compact, turn.integrations?.agents?.env, kept);
    const before = new Set(compact.agents.pinned);
    if (next.agents.pinned.every((name) => before.has(name))) return turn;
    return { ...turn, compactPrompt: next };
  };

  return {
    noteRead,
    ordered,
    promptReadRate,
    /** The turn with the list this server gets: the short list for a compact
     * turn on the wide core when the server reads slowly. A conversation
     * keeps the list its first turn got; a tool a later turn's prompt names
     * is added to it (`ordered` lists it after the others). A list already
     * on the chat-turn core gains a tool this turn's prompt names too. */
    forTurn(turn: SendTurnInput): SendTurnInput {
      const compact = turn.compactPrompt;
      if (!compact) return turn;
      if (compact.agents.core !== "default") return pinNamedOnUsedCore(turn, compact);
      const rate = promptReadRate(turn.model || server.defaultModel?.() || "");
      const decided = short.get(turn.threadId) ?? (rate === undefined ? server.localModel === true : rate < FAST_PROMPT_READ_TOKENS_PER_SECOND);
      remember(short, turn.threadId, decided);
      if (!decided) return turn;
      const kept = new Set([...(named.get(turn.threadId) ?? []), ...agentToolsNamedIn(turnPromptTexts(turn))]);
      remember(named, turn.threadId, kept);
      // D-20261212-010: local turns search for tools named only by a guide.
      // Keep the online union even when a measured slow reader gets a short list.
      const names = server.localModel ? kept : new Set([...guideNamedTools(), ...kept]);
      const compactPrompt = shortToolList(compact, turn.integrations?.agents?.env, names);
      if (!server.localModel || !turn.integrations?.agents) return { ...turn, compactPrompt };
      const system = [turn.system, GUIDE_SEARCH].filter(Boolean).join("\n\n");
      return {
        ...turn, compactPrompt, system,
        ...(turn.systemStable !== undefined ? { systemStable: [turn.systemStable, GUIDE_SEARCH].filter(Boolean).join("\n\n") } : {}),
      };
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
          noteRead(model, { input: completion.usage.input, cachedInput: completion.usage.cachedInput, firstTokenMs: first - started });
        }
        return completion;
      };
    },
  };
}
