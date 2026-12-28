import type { OpenAIChatMessage } from "./openai-chat-message.ts";
import type { DriverCreateInput, ModelCatalog, SendTurnInput } from "../contracts.ts";
import { type ChatToolDefinition, type ChatToolSession } from "./chat-mcp-tools.ts";
import { type ChatToolCall } from "./openai-chat-protocol.ts";
import type { EffortLevel } from "../../shared/model-selection.ts";
import type { ModelEffortFacts } from "../../shared/model-capabilities.ts";

export interface Usage {
  input: number;
  output: number;
  cachedInput?: number;
  /** The provider's own dollars for this call, when it reported one. */
  costUsd?: number;
}

export interface Completion {
  text: string;
  reasoning: string;
  usage: Usage | null;
  toolCalls: ChatToolCall[];
  finishReason: string | null;
  protocolReasoning: string;
  protocolReasoningDetails: Record<string, unknown>[];
}

export interface CompletionJson {
  model?: string;
  choices?: Array<{
    index?: number;
    message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown; reasoning_details?: unknown; tool_calls?: unknown; function_call?: unknown };
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown; reasoning_details?: unknown; tool_calls?: unknown; function_call?: unknown };
    finish_reason?: string | null;
  }>;
  error?: unknown;
  base_resp?: { status_code?: unknown; status_msg?: unknown };
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    cost?: number;
    /** xAI: 10_000_000_000 ticks per dollar (chat-usage-cost.ts). */
    cost_in_usd_ticks?: number;
  };
  /** Groq reports streaming usage in its final x_groq envelope. */
  x_groq?: { usage?: CompletionJson["usage"] };
}

export interface NativeLog {
  source: string;
  outgoing(turn: SendTurnInput, messages: OpenAIChatMessage[], model: string, tools: ChatToolDefinition[]): unknown;
  incoming(completion: Completion): unknown;
}

export interface RuntimeOptions<Config> {
  input: DriverCreateInput<Config>;
  driverKind: string;
  /** A string is the key captured for this instance. A function is read at
   * the start of each turn, so a key saved after launch is the one that
   * pays for that turn. */
  apiKey: string | ((turn?: SendTurnInput) => string);
  apiUrl: string;
  /** Keep warm probes on the same identity check as discovery. */
  fetchCatalog?: (url: string, init: RequestInit) => Promise<Response>;
  allowNoKey?: boolean;
  /** Another wire protocol can reuse the same tool loop and transcript. */
  chatRequest?(payload: string, key: string, signal: AbortSignal): Promise<Response>;
  /** How the key is sent; default `Authorization: Bearer`. Azure takes
   * `api-key` on every route (shared/azure-openai.ts). */
  requestHeaders?: Record<string, string>;
  authHeaders?: (apiKey: string) => Record<string, string>;
  models: () => ModelCatalog;
  requestBody(model: string, messages: OpenAIChatMessage[], stream: boolean): Record<string, unknown>;
  /** Extra JSON fields for one chat-completions call, such as Grok's
   * `reasoning_effort`. Absent on engines whose chat path must not carry it. */
  chatEffortBody?: (model: string, effort: EffortLevel | undefined) => Record<string, unknown>;
  /** What a model says its reasoning takes, when the server announces it
   * per model (an OpenAI-compatible server's `reasoning.efforts`). A helper
   * call on such a model runs at its lowest reasoning effort instead of the
   * server's default, so a title or a summary does not think at length. */
  modelEffort?: (model: string) => ModelEffortFacts | undefined;
  /** Headers that pin one conversation to one cache server. Grok HTTP sends
   * `x-grok-conv-id`. Absent on engines that do not route a cache that way. */
  conversationHeaders?: (threadId: string) => Record<string, string>;
  httpErrorLabel: string;
  missingKeyError: string;
  unavailableReason: string;
  timeoutMs: number;
  nativeLog: NativeLog;
  refreshModels?: () => Promise<void>;
  /** #4416: the models another key's account offers (an organization
   * person's own key), read live; the runtime passes the key an access
   * resolves to, never the instance's own. */
  modelsForKey?: (apiKey: string) => Promise<ModelCatalog>;
  generateModel?: () => string;
  reasoning?: boolean;
  /** Field the provider reads replayed reasoning from; Cerebras rejects
   * `reasoning_content` and takes `reasoning`. */
  reasoningReplayField?: "reasoning_content" | "reasoning";
  contentText?: (content: unknown) => string;
  billing?: "metered";
  includeUsageInCompleted?: boolean;
  noBodyError?: string;
  retryScale?: number;
  /** Explicit text-only mode for endpoints/models that cannot accept tools. */
  tools?: boolean;
  /** Most tools the provider takes in one request, when it differs from
   * PROVIDER_TOOL_LIMITS (chat-mcp-tools.ts). */
  toolLimit?: number;
  /** Isolated permission review (lot A1b). Same completion as generateText,
   * with no tools, and never inferred from generateText itself. */
  permissionReview?: boolean;
  /** Opt-in structured images and harness-authorized computer/browser MCP. */
  computerUse?: boolean;
  /** Whether a model accepts image parts (default: every model does). A
   * text-only model keeps the computer and browser tools, whose snapshots
   * and page reads are text, but never receives a screenshot or attachment. */
  imageInput?: (model: string) => boolean;
  /** Whether a model listens (takes the recording in). Default: none does,
   * so a model whose row says nothing keeps the transcript it had. When
   * set, a turn's `audios` ride as structured audio parts to the models
   * that answer true (openai-compat reads the row's modalities). */
  audioInput?: (model: string) => boolean;
  /** Smaller models sometimes announce a step ("Checking the page first —")
   * and end the turn without calling a tool. When set, such a reply gets one
   * nudge per turn to act; a question, or anything longer, ends the turn. */
  nudgeAnnouncedAction?: boolean;
  /** A model on this machine or network: read a tool call it wrote as text,
   * stop it repeating itself, send it back to fix a failed call instead of
   * ending the turn on it, end its reply on its chat template's end markers
   * (CHAT_STOP_SEQUENCES), and watch its wait from the first byte of the
   * answer, inside `localFirstByteTimeoutMs` before that byte (#5915). Hosted
   * models stay unchanged. Such a model also gets the one announced-action
   * retry (`nudgeAnnouncedAction`), even when its driver left that flag unset. */
  localModel?: boolean;
  /** How long a local server may take to start its answer: its own queue and a
   * cold prompt run inside this bound, while `timeoutMs` only watches the
   * answer itself (#5915). Only read when `localModel` is set. */
  localFirstByteTimeoutMs?: number;
  /** GET /models keep-alive for HTTP grok voice calls. Off for other
   * OpenAI-compatible hosts: they did not opt into that ping. */
  warmSession?: boolean;
  /** Models this endpoint serves on /responses (openai-responses.ts):
   * OpenAI's own API, whose newer models take tools with reasoning only
   * there. A model /responses refuses goes back to /chat/completions. */
  responsesApi?: (model: string) => boolean;
  /** Whether a model reasons (OpenAI's o-series and gpt-5 on): only such a
   * model is sent `reasoning.effort` and asked for its encrypted reasoning. */
  reasoningModel?: (model: string) => boolean;
  /** Effort levels the engine passes as `reasoning.effort`. */
  effortLevels?: readonly EffortLevel[];
  /** A model the provider refuses for this kind of request (not a chat
   * model, no tools with reasoning) leaves the catalog, and the same turn
   * goes on at once on another model of the catalog, without a word in the
   * chat (#1668's rule). Off: the turn fails in plain words. */
  modelFallback?: boolean;
  /** Told when a model is refused that way, so the catalog drops it. */
  onModelUnsupported?: (model: string) => void;
}

export type OpenAIChatTurnState = {
  tools: ChatToolSession | undefined;
  mountIntegrations: SendTurnInput["integrations"] | undefined;
  toolsFp: string;
  toolsReused: boolean;
  usage: Usage;
  hasUsage: boolean;
  /** Sum of the provider's own per-call costs. Null when none reported one. */
  costUsd: number | null;
  /** Sum of cached input tokens, once any call reported the split. */
  cachedInput?: number;
  ok: boolean;
  stopReason: string | null;
  failure: string | undefined;
  toolFailed: boolean;
  toolStopped: boolean;
  /** The tool-error stop was only steps the gate refused beside the reply (refused-beside-reply.ts). */
  refusedAfterReply: boolean;
  correctiveRounds: number;
  denials: string[];
  seenCalls: Set<string>;
  nudged: boolean;
  repeatedRejection: boolean;
  unread: Array<{ text: string; steerId?: string }>;
  /** Steering texts delivered into this turn, for the cap handoff. */
  deliveredAsides: string[];
  model: string;
};
