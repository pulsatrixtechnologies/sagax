// Structured chat-completions calls. Assistant content is never parsed as a tool.
export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Gemini's thought signature (`{ google: { thought_signature } }`): sent back with the call, or Gemini rejects the
   * next round with "Function call is missing a thought_signature". */
  extra_content?: Record<string, unknown>;
}

/** Calls one model reply may carry (its index bound). The person's action setting applies across replies. */
const MAX_REPLY_TOOL_CALLS = 32;
const MAX_TOOL_ID_CHARS = 64 * 1024; // Providers can embed a thought signature in the opaque ID.
const MAX_ARGUMENT_CHARS = 256_000;

export class ChatProtocolError extends Error {}

export function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

/** Opaque provider reasoning blocks must keep their original order/signatures.
 * OpenRouter streams the sequence as arrays of blocks, not tool-call deltas. */
/** One completion's reasoning blocks, as JSON. Streamed blocks repeat their
 * type/format/index on every delta, so this counts many times the reasoning
 * text itself; a long tool chain on a reasoning model can pass 256 KB.
 * Upstream #4802. */
export const MAX_REASONING_DETAIL_CHARS = 4_000_000;

/** What names a streamed reasoning block: fragments of one block agree on each of these they carry. */
const BLOCK_IDENTITY = ["index", "id", "format"] as const;

/** The text field a streamed fragment of this block continues, when it has one. */
const fragmentField = (block: Record<string, unknown>) =>
  block.type === "reasoning.text" ? "text" : block.type === "reasoning.summary" ? "summary" : undefined;

/** `previous` with a streamed fragment of the same block joined to it, or
 * undefined when `block` starts another one: a different type or identity,
 * an opaque block, or a previous block its signature already closed. */
function joinedFragment(previous: Record<string, unknown> | undefined, block: Record<string, unknown>): Record<string, unknown> | undefined {
  const field = fragmentField(block);
  if (!field || !previous || previous.type !== block.type || previous.signature) return undefined;
  if (![previous[field], block[field]].every((part) => part == null || typeof part === "string")) return undefined;
  if (!BLOCK_IDENTITY.every((key) => previous[key] == null || block[key] == null || previous[key] === block[key])) return undefined;
  const joined: Record<string, unknown> = { ...previous, ...block, [field]: `${previous[field] ?? ""}${block[field] ?? ""}` };
  for (const key of [...BLOCK_IDENTITY, "signature"]) {
    if (block[key] == null && previous[key] != null) joined[key] = previous[key];
  }
  return joined;
}

/** A completion's reasoning blocks, in the order and with the signatures the
 * service gave: it checks them when they come back with a tool result. A
 * stream sends a text or summary block a fragment at a time; those are put
 * back together (upstream #8906). Opaque blocks stay as they came. */
export class ChatReasoningDetails {
  readonly blocks: Record<string, unknown>[] = [];
  private chars = 0;

  add(value: unknown, streaming = false): void {
    if (value === undefined || value === null) return;
    if (!Array.isArray(value) || value.some((block) => !object(block))) {
      throw new ChatProtocolError("provider returned invalid reasoning details");
    }
    this.chars += JSON.stringify(value).length;
    if (this.chars > MAX_REASONING_DETAIL_CHARS) throw new ChatProtocolError("provider reasoning details exceeded the size limit");
    // One push per block: spreading a huge array into push() can pass the engine's argument limit.
    for (const block of value as Record<string, unknown>[]) {
      const joined = streaming ? joinedFragment(this.blocks.at(-1), block) : undefined;
      if (joined) this.blocks[this.blocks.length - 1] = joined;
      else this.blocks.push(block);
    }
  }
}

/** One accumulator per completion: indexes identify deltas; IDs correlate results. */
export class ChatToolCalls {
  private calls = new Map<number, ChatToolCall>();
  private argumentChars = 0;

  add(value: unknown, streaming: boolean): void {
    if (value === undefined || value === null) return;
    if (!Array.isArray(value)) throw new ChatProtocolError("provider returned invalid tool_calls");
    // Streamed continuation chunks may repeat a field as null, or as "" (some
    // servers send the id only on a call's first chunk).
    const omitted = (field: unknown) => field === undefined || (streaming && (field === null || field === ""));
    for (const [position, raw] of value.entries()) {
      const delta = object(raw);
      const index = !streaming ? position : delta?.index ?? this.slotOf(delta?.id);
      if (!delta || !Number.isInteger(index) || Number(index) < 0 || Number(index) >= MAX_REPLY_TOOL_CALLS) {
        throw new ChatProtocolError("provider returned an invalid tool-call index");
      }
      const call = this.calls.get(Number(index)) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
      if (!omitted(delta.type) && delta.type !== "function") throw new ChatProtocolError("unsupported tool-call type");
      if (!omitted(delta.id)) {
        if (typeof delta.id !== "string" || !delta.id || delta.id.length > MAX_TOOL_ID_CHARS || (call.id && call.id !== delta.id)) {
          throw new ChatProtocolError("provider changed or omitted a tool-call ID");
        }
        call.id = delta.id;
      }
      if (delta.function !== undefined) {
        const fn = object(delta.function);
        if (!fn) throw new ChatProtocolError("provider returned an invalid tool-call function");
        for (const field of ["name", "arguments"] as const) {
          if (omitted(fn[field])) continue;
          if (typeof fn[field] !== "string") throw new ChatProtocolError("provider returned invalid tool-call arguments or name");
          call.function[field] += fn[field];
          if (field === "arguments") this.argumentChars += fn[field].length;
        }
      }
      const extra = object(delta.extra_content);
      if (extra) {
        // A later chunk replaces the earlier value, so count only the size change.
        const previous = call.extra_content ? JSON.stringify(call.extra_content).length : 0;
        call.extra_content = extra;
        this.argumentChars += JSON.stringify(extra).length - previous;
      }
      if (call.function.name.length > 64 || this.argumentChars > MAX_ARGUMENT_CHARS) {
        throw new ChatProtocolError("provider tool calls exceeded the size limit");
      }
      this.calls.set(Number(index), call);
    }
  }

  /** Gemini's OpenAI-compatible endpoint streams each call whole, with an id and no index: the slot of the call with
   * that id, else the one after the last. */
  private slotOf(id: unknown): number | undefined {
    if (typeof id !== "string" || !id) return undefined;
    for (const [slot, call] of this.calls) if (call.id === id) return slot;
    return this.calls.size ? Math.max(...this.calls.keys()) + 1 : 0;
  }

  finish(reason: string | null, malformedFrame: boolean): ChatToolCall[] {
    const calls = [...this.calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
    if (malformedFrame) throw new ChatProtocolError("provider stream contained a malformed completion frame");
    if (reason === "function_call") throw new ChatProtocolError("legacy function_call is unsupported; use structured tool_calls");
    if (reason === "tool_calls" && !calls.length) throw new ChatProtocolError("provider ended for tool calls without a complete call");
    if (!calls.length) return calls;
    if (reason !== null && reason !== "tool_calls" && reason !== "stop") {
      throw new ChatProtocolError("provider tool calls were truncated or malformed");
    }
    const ids = new Set<string>();
    for (const call of calls) {
      if (!call.id || ids.has(call.id) || !/^[A-Za-z0-9_-]{1,64}$/.test(call.function.name)) {
        throw new ChatProtocolError("provider returned an incomplete or duplicate tool call");
      }
      ids.add(call.id);
    }
    return calls;
  }
}
