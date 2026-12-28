import { compactBudget } from "../context/context-budget.ts";
import { prefixBytes } from "../context/context-rebuild.ts";
import { isContextFullText } from "../context/context-renewal.ts";
import type { ChatContentPart } from "./chat-images.ts";
import type { OpenAIChatMessage } from "./openai-chat-message.ts";
import { object } from "./openai-chat-protocol.ts";

/** nginx's "413 Request Entity Too Large" page, Express's "request entity too large", "Payload Too Large", and
 * OpenAI's "Request too large for <model>". */
const TOO_LARGE = /\b(?:request entity|payload|request) too large\b/i;
/** Counts that live only in the refusal sentence: "prompt (N tokens) ... in the context (M)". */
const PROMPT_TOKENS = /prompt \((\d+) tokens\)/;
const CONTEXT_TOKENS = /in the context \((\d+)\)/;
/** "maximum context length is N tokens. However, you requested M" (or "your prompt contains M").
 * "at least N" is not a finished count, and a max_tokens complaint has no "However". */
const WINDOW_IN_SENTENCE = /\bmaximum context length is (\d+) tokens\. However, (?:you requested|your prompt contains)\b/i;
const ASKED_IN_SENTENCE = /\byour prompt contains (\d+)|\byou requested (?:about )?(\d+) tokens/i;
/** Room left for the answer when the provider counted the prompt against its window. */
const RESEND_WINDOW_SHARE = 0.8;

function refusalRecord(body: string): Record<string, unknown> | undefined {
  try {
    const answer = object(JSON.parse(body));
    return object(answer?.error) ?? (answer?.object === "error" ? answer : undefined);
  } catch {
    return undefined;
  }
}

function counted(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function countedIn(text: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(text)?.slice(1).find((group) => group !== undefined);
  if (match === undefined) return undefined;
  const value = Number(match);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Share of the refused request that fits the window the provider counted. Structured fields win (n_ctx of
 * n_prompt_tokens). Otherwise the counts in the message text do, including "maximum context length is N tokens.
 * However, you requested M". Undefined when the prompt is already under the window or the counts are missing, so
 * the caller keeps half the bytes. */
export function shareThatFits(body: string): number | undefined {
  const error = refusalRecord(body);
  const message = typeof error?.message === "string" ? error.message : "";
  const window = counted(error?.n_ctx) ?? countedIn(message, CONTEXT_TOKENS) ?? countedIn(message, WINDOW_IN_SENTENCE);
  const prompt = counted(error?.n_prompt_tokens) ?? countedIn(message, PROMPT_TOKENS) ?? countedIn(message, ASKED_IN_SENTENCE);
  if (window === undefined || prompt === undefined || prompt < window) return undefined;
  return window / prompt * RESEND_WINDOW_SHARE;
}

export function refusesRequestSize(status: number, body: string): boolean {
  if (status === 413 || TOO_LARGE.test(body)) return true;
  // An HTTP 400 for a prompt past the model's window: its error's code, type or message in the words isContextFullText
  // reads. OpenAI's code context_length_exceeded (upstream #4548), llama.cpp's server type exceed_context_size_error
  // (older builds: invalid_request_error, "the request exceeds the available context size"), vLLM's BadRequestError
  // "This model's maximum context length is N tokens. However, ...", whose fields vLLM up to 0.9 sent at the top level.
  if (status !== 400) return false;
  try {
    const answer = object(JSON.parse(body));
    const error = object(answer?.error) ?? (answer?.object === "error" ? answer : undefined);
    return [error?.code, error?.type, error?.message].some((said) => typeof said === "string" && isContextFullText(said));
  } catch {
    return false;
  }
}

export class RequestTooLargeError extends Error {
  readonly bytes: number;
  /** Share of `bytes` the next send should aim at, when the refusal named its window. */
  readonly fits: number | undefined;
  constructor(message: string, bytes: number, fits?: number) {
    super(message);
    this.bytes = bytes;
    this.fits = fits;
  }
}

export const IMAGE_OMITTED = "[image omitted to fit the provider's size limit]";
export const TOOL_OUTPUT_SHORTENED = "\n[tool output shortened to fit the provider's size limit]";
const omittedHistory = (count: number) =>
  `[${count} earlier message${count === 1 ? "" : "s"} omitted to fit the provider's size limit; full history remains in the app.]`;
const LONG_TOOL_OUTPUT_BYTES = 4_000;
const SHORT_TOOL_OUTPUT_BYTES = 1_000;

export interface RequestSize {
  bytes: number;
  messages: number;
  images: number;
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const isImage = (part: ChatContentPart) => part.type === "image_url";
const imagesIn = (message: OpenAIChatMessage) => Array.isArray(message.content) ? message.content.filter(isImage).length : 0;

export function requestSize(messages: readonly OpenAIChatMessage[], overheadBytes = 0): RequestSize {
  return {
    bytes: bytesOf(messages) + overheadBytes,
    messages: messages.length,
    images: messages.reduce((total, message) => total + imagesIn(message), 0),
  };
}

function withoutImages(message: OpenAIChatMessage): OpenAIChatMessage {
  if (!Array.isArray(message.content)) return message;
  return { ...message, content: message.content.map((part) => isImage(part) ? { type: "text" as const, text: IMAGE_OMITTED } : part) };
}

function shortenedToolOutput(message: OpenAIChatMessage): OpenAIChatMessage {
  const content = typeof message.content === "string" ? message.content : "";
  const shorten = (text: string) => prefixBytes(text, SHORT_TOOL_OUTPUT_BYTES) + TOOL_OUTPUT_SHORTENED;
  let envelope: Record<string, unknown> | undefined;
  try { envelope = object(JSON.parse(content)); } catch { envelope = undefined; }
  return { ...message, content: typeof envelope?.result === "string" ? JSON.stringify({ ...envelope, result: shorten(envelope.result) }) : shorten(content) };
}

/** Aims at half of `refusedBytes`, or at `targetBytes` for the whole request; null when nothing but the system prompt
 * and `request` could shrink. `newestLast` shortens the newest round's tool output, which the model has
 * not read yet, only once nothing else is left. */
export function smallerResend(
  messages: readonly OpenAIChatMessage[],
  request: OpenAIChatMessage,
  refusedBytes: number,
  targetBytes = Math.floor(refusedBytes / 2),
  { newestLast = false }: { newestLast?: boolean } = {},
): { messages: OpenAIChatMessage[]; before: RequestSize; after: RequestSize } | null {
  const requestAt = messages.indexOf(request);
  if (requestAt < 0) throw new Error("the turn's request is not among the messages to resend");
  const before = requestSize(messages);
  const overhead = Math.max(0, refusedBytes - before.bytes);
  const target = targetBytes - overhead;
  const out: Array<OpenAIChatMessage | null> = [...messages];
  const sizes = out.map(bytesOf);
  let total = sizes.reduce((sum, size) => sum + size, 0);
  const replace = (index: number, next: OpenAIChatMessage | null) => {
    const size = next ? bytesOf(next) : 0;
    total += size - sizes[index]!;
    sizes[index] = size;
    out[index] = next;
  };
  const shrinkable = messages.flatMap((message, index) => index === requestAt || message.role === "system" ? [] : [index]);
  const latestCalls = messages.findLastIndex((message) => message.role === "assistant" && Boolean(message.tool_calls?.length));
  const longOutputs = shrinkable.filter((index) => index > requestAt && messages[index]!.role === "tool" && sizes[index]! > LONG_TOOL_OUTPUT_BYTES);
  const unread = newestLast ? longOutputs.filter((index) => index > latestCalls) : [];
  const shorten = (index: number) => () => replace(index, shortenedToolOutput(out[index]!));
  const steps = [
    ...shrinkable.filter((index) => imagesIn(messages[index]!)).map((index) => () => replace(index, withoutImages(out[index]!))),
    ...longOutputs.filter((index) => !unread.includes(index)).map(shorten),
    ...shrinkable.filter((index) => index < requestAt).map((index) => () => replace(index, null)),
    ...unread.map(shorten),
  ];
  let taken = 0;
  for (; taken < steps.length && total > target; taken++) steps[taken]!();
  if (!taken) return null;
  // A turn replayed as sent keeps its tool rounds (openai-chat-replay.ts): a result whose call was dropped goes with it.
  for (let index = 0; index < requestAt; index++) {
    if (out[index]?.role !== "tool") continue;
    let call = index - 1;
    while (call >= 0 && messages[call]!.role === "tool") call--;
    if (call >= 0 && out[call] === null) replace(index, null);
  }
  const dropped = out.slice(0, requestAt).filter((message) => message === null).length;
  const firstDropped = out.indexOf(null);
  const kept = out.flatMap((message, index) => [
    ...(dropped && index === firstDropped ? [{ role: "assistant" as const, content: omittedHistory(dropped) }] : []),
    ...(message ? [message] : []),
  ]);
  return { messages: kept, before: { ...before, bytes: refusedBytes }, after: requestSize(kept, overhead) };
}

/** Bytes of what a cut cannot drop: the system prompt, the person's message, and the tool definitions. */
export function fixedPartBytes(messages: readonly OpenAIChatMessage[], request: OpenAIChatMessage, toolBytes: number): number {
  let bytes = toolBytes;
  for (const message of messages) {
    if (message === request || message.role === "system") bytes += Buffer.byteLength(JSON.stringify(message));
  }
  return bytes;
}

/** #6574: the fixed part leaves too little room when it alone is past the fold point of the window the model
 * announces (compactBudget). History would have to go, and the answer would have less than the room the fold keeps.
 * An unknown window keeps today's behavior. */
export function fixedPartPastFold(fixedBytes: number, window: number | undefined): boolean {
  if (typeof window !== "number" || !Number.isFinite(window) || window <= 0) return false;
  if (!Number.isFinite(fixedBytes) || fixedBytes < 0) return false;
  return fixedBytes > compactBudget(window) * 4;
}

/** The compact list's chat-turn core: the same pins, with every tool outside the core one search away. */
export function chatTurnCore<T extends { agents: { core: "default" | "used"; pinned: string[] } }>(compact: T): T {
  if (compact.agents.core === "used") return compact;
  return { ...compact, agents: { ...compact.agents, core: "used" } };
}

/** #6574: when the fixed part is past the fold, the compact list uses the chat-turn core. A list already on that
 * core, or a fixed part the fold can hold, stays as it is. */
export function narrowCompactForWindow<T extends { agents: { core: "default" | "used"; pinned: string[] } }>(
  compact: T,
  fixedBytes: number,
  window: number | undefined,
): T {
  return fixedPartPastFold(fixedBytes, window) ? chatTurnCore(compact) : compact;
}

/** Threads whose announced window could not hold the wide compact list. Keyed by the window it was decided for, so a
 * later larger window is measured again. */
const tightChatWindows = new Map<string, number>();

export function rememberTightChatWindow(threadId: string, window: number): void {
  tightChatWindows.set(threadId, window);
}

export function tightChatWindow(threadId: string, window: number | undefined): boolean {
  if (typeof window !== "number" || !Number.isFinite(window)) return false;
  const saved = tightChatWindows.get(threadId);
  return saved !== undefined && window <= saved;
}

export function forgetTightChatWindow(threadId: string): void {
  tightChatWindows.delete(threadId);
}

/** #6574: a request the window the model announces cannot take (tokens read as bytes / 4, as the fold reads them) is
 * cut before it is sent, by the steps of a refused one, down to the fold point of that window (compactBudget): room for
 * the answer and for the next turns to grow before another cut. A request that fits goes whole. Null when the window is
 * unknown, the request fits, or nothing could shrink. */
export function fittedToWindow(
  messages: readonly OpenAIChatMessage[],
  request: OpenAIChatMessage,
  overheadBytes: number,
  window: number | undefined,
): ReturnType<typeof smallerResend> {
  if (!window || !Number.isFinite(window) || window <= 0) return null;
  const bytes = requestSize(messages, overheadBytes).bytes;
  return bytes > window * 4 ? smallerResend(messages, request, bytes, compactBudget(window) * 4) : null;
}

export function sizeChange(before: RequestSize, after: RequestSize): string {
  return `${before.bytes} → ${after.bytes} bytes, ${before.messages} → ${after.messages} messages, ${before.images} → ${after.images} images`;
}
