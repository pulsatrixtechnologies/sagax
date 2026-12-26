// Turn runner for createOpenAIChatRuntime (extracted for the #1383 function-size budget).
import type { SendTurnInput } from "../contracts.ts";
import { warmResourcePerson } from "../resources/warm-resources.ts";
import { newId } from "../contracts.ts";
import { ASK_USER_TOOL, ASK_USER_TOOL_DEFINITION, askQuestionSummary, parseAskQuestions, QUESTION_UNANSWERED_NOTE, questionChoices } from "../../shared/ask-question.ts";
import { allowsTool, parseToolScope, type ToolScope } from "../../shared/tool-scope.ts";
import { redactSecretsInText } from "../redact.ts";
import { maskValues } from "../../shared/redact.ts";
import { cwToolResult, toolDetailPreview, toolFailurePreview } from "../tools/tool-summary.ts";
import { isPhoneToolCallName, PHONE_TOOL_OUTPUT_NOT_KEPT } from "../../shared/phone-tools.ts";
import { ChatToolSessionError, mountChatTools, type ChatToolSession, type ChatToolResult } from "./chat-mcp-tools.ts";
import { assertImageTransport, chatImageBudget, chatToolImages, type ChatContentPart } from "./chat-images.ts";
import { createChatToolApproval } from "./chat-tool-approval.ts";
import { tellCallArguments } from "../harness/call-arguments.ts";
import { callLineTurn } from "../voice/call-line-check.ts";
import { ChatProtocolError, object } from "./openai-chat-protocol.ts";
import { appendNative } from "./native.ts";
import { classifyError, computeBackoff, interruptibleDelay, isGatewayWait, RETRY_MAX_ATTEMPTS } from "./retry.ts";
import { localModelFailureLine, outOfCreditsMessage } from "./engine-errors.ts";
import { toolSchemaProfileFor } from "../tool-schema-profile.ts";
import { chatTurnCore, fittedToWindow, fixedPartBytes, narrowCompactForWindow, rememberTightChatWindow, RequestTooLargeError, sizeChange, smallerResend, tightChatWindow } from "./chat-size-limit.ts";
import { endsWithAnnouncement } from "../turns/unfinished-turn.ts";
import { REASONING_CONTINUE_NUDGE } from "./reasoning-continuation.ts";
import { createReplyRoom, CUT_OFF_NOTE, serverOutOfRoom } from "./chat-reply-room.ts";
import { requestTooLargeMessage } from "../../shared/request-too-large.ts";
import { providerReplyCutMessage, providerReplyCutReason } from "../../shared/provider-reply-cut.ts";
import { classifyContinuable, writeTurnHandoff } from "../turns/turn-continuation.ts";

import { ModelUnsupportedError, UnsupportedChatToolsError, UnsupportedReasoningReplayError, RejectedToolCallError, StreamTruncatedError } from "./openai-chat-completion.ts";
import type { Completion, RuntimeOptions, Usage } from "./openai-chat-types.ts";
import type { OpenAIChatMessage } from "./openai-chat-message.ts";
import {
  MAX_CHAT_ROUNDS,
  MAX_DELIVERED_THREADS,
  MAX_MODEL_SWITCHES,
  CORRECTIVE_ROUND,
  NUDGE_ANNOUNCED_ACTION,
  TEXT_ONLY_SCREENSHOT_NOTE,
  announcesAction,
  asError,
  noModelLeftMessage,
  refusedToolCallFailure,
  stoppedAfter,
} from "./openai-chat-shared.ts";
import { ChatRepeatGuard } from "./chat-repeat-guard.ts";
import { gateRefusal, RefusedBesideReply } from "./refused-beside-reply.ts";
import { TextCallHoldback, textToolCalls } from "./chat-text-tool-calls.ts";
import { turnTrace } from "../turns/turn-trace.ts";
import { chatToolsFingerprint, chatToolsTurnLimit, withWarmTokens, type WarmToolSessions } from "./openai-chat-tools-warm.ts";
import { reportBackgroundError } from "../background-error.ts";
import { PREFIX_READ_USER, sharedPromptHead, type PrefixWarm } from "./openai-chat-prefix-warm.ts";
import { PERMISSION_DENIED_NOT_EXECUTED } from "../../shared/refused-call-notes.ts";

const UNREADABLE_CALL = "[Sagax: your last tool call could not be read, so nothing ran. Call the tool again using only the tools you were given, with valid JSON arguments.]";
const LOCAL_CORRECTIVE_ROUNDS = 2;

export type OpenAIChatActiveTurn = {
  abort: AbortController;
  turnId: string;
  done: Promise<void>;
  approval: ReturnType<typeof createChatToolApproval>;
  asides: Array<{ text: string; steerId?: string }>;
  ending: boolean;
};

export type OpenAIChatSendTurnDeps<Config> = {
  forTurn: (turn: SendTurnInput) => SendTurnInput;
  resolveKey: (turn?: SendTurnInput) => string;
  options: RuntimeOptions<Config>;
  pingModels: (turn?: SendTurnInput) => Promise<boolean>;
  rememberWarm: (threadId: string) => void;
  releaseWarm: (threadId: string) => void;
  active: Map<string, OpenAIChatActiveTurn>;
  warmThreads: Set<string>;
  warmToolSessions: WarmToolSessions;
  /** The request of a turn; `apiKey` is the key its calls go out under, the account a later replay is matched on.
   * `readAhead`: the same request built for a read ahead of the turn, with nothing kept for the thread. */
  messagesFor: (turn: SendTurnInput, apiKey: string, readAhead?: boolean) => OpenAIChatMessage[];
  /** Reads of the stable prefix ahead of a first turn; only a server on this network has it (openai-chat-prefix-warm.ts). */
  prefixWarm?: PrefixWarm;
  unsupportedModels: Set<string>;
  nextModel: (tried: ReadonlySet<string>) => string | undefined;
  sessionGrants: Map<string, Set<string>>;
  emit: (event: any) => void;
  base: (threadId: string, turnId: string) => any;
  complete: (...args: any[]) => Promise<Completion>;
  reasoningReplayRejected: Set<string>;
  refuseModel: (model: string) => void;
  seesImages: (turn: SendTurnInput) => boolean;
  /** The fresh time for this model call, a trailing line sent once and never kept (openai-chat.ts). */
  clockLine?: (turn: SendTurnInput) => OpenAIChatMessage | null;
  /** How the turn ended and what its last request carried after the person's message (openai-chat-replay.ts). */
  turnEnded?: (input: { request: OpenAIChatMessage; rounds: readonly OpenAIChatMessage[]; model: string; ok: boolean; cachedInput?: number; costUsd?: number }) => void;
};

/** The runtime's one built-in tool rides the same list as the mounted ones: ask_user is how a chat-completions engine
 * reaches a person. An MCP server that squats the name cannot shadow it (dispatch intercepts the name before validate),
 * but the definition is then skipped so the list never advertises two. */
function listAskUser(definitions: ChatToolSession["definitions"], allowed: boolean): void {
  if (allowed && !definitions.some((definition) => definition.function.name === ASK_USER_TOOL)) definitions.push(ASK_USER_TOOL_DEFINITION);
}

/** D-20261210-013: a warm that asks for it (`cachePrime`) has a server on this network read, with nobody waiting, the
 * request a first turn of this bot would send: the tools the warm just mounted, listed as a turn lists them, and the
 * messages `messagesFor` builds for a conversation with nothing typed yet. Never awaited; a turn drops it. */
function askPrefixRead<Config>(deps: OpenAIChatSendTurnDeps<Config>, turn: SendTurnInput, apiKey: string): void {
  const { options, prefixWarm, warmToolSessions } = deps;
  if (!prefixWarm?.wanted || turn.warmSignal?.aborted) return;
  const scope = parseToolScope(turn.toolScope);
  if (!scope.ok) return;
  const mounts = options.tools !== false && Boolean(turn.integrations);
  const mounted = mounts ? warmToolSessions.waiting(turn.threadId) : undefined;
  // The tools could not be listed (a mount refused or failed): the prefix is not known, so nothing is read.
  if (mounts && !mounted) return;
  const tools = [...(mounted?.definitions ?? [])];
  listAskUser(tools, options.tools !== false && allowsTool(scope.scope, { kind: "native", name: ASK_USER_TOOL }));
  const { images: _images, recalled: _recalled, turnClock: _clock, ...first } = turn;
  const messages = deps.messagesFor({ ...first, text: "", transcript: [], mentionTurn: false }, apiKey, true);
  const request = messages.at(-1)!;
  if (!request.content) request.content = PREFIX_READ_USER;
  prefixWarm.ask({ model: turn.model || options.models().default, key: apiKey, conversation: turn.threadId, effort: turn.effort, tools, messages, sharedHead: sharedPromptHead(turn) });
}

/** One OpenAI-compatible chat-completions turn (tools, steers, model fallback). */
type OpenAIChatTurnCtx = {
  deps: OpenAIChatSendTurnDeps<any>;
  turn: SendTurnInput;
  originalCompact: SendTurnInput["compactPrompt"];
  turnId: string;
  apiKey: string;
  abort: AbortController;
  approval: ReturnType<typeof createChatToolApproval>;
  turnEntry: OpenAIChatActiveTurn;
  resolveDone: () => void;
  model: string;
  requested: string;
  messages: OpenAIChatMessage[];
  secrets: string[];
  triedModels: Set<string>;
  request: OpenAIChatMessage;
  retainImages: (content: OpenAIChatMessage["content"]) => void;
  preview: (value: unknown) => string | undefined;
  native: (dir: "out" | "in", msg: unknown) => void;
  safeText: (text: string) => string;
};

type OpenAIChatTurnState = {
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

function chatWindow<Config>(options: RuntimeOptions<Config>, turn: SendTurnInput, model?: string) {
  if (!options.localModel) return undefined;
  if (turn.contextWindow != null) return turn.contextWindow;
  const models = options.models();
  return models.options.find((option) => option.id === (model || turn.model || models.default))?.contextWindow;
}

async function mountOpenAIChatTurnTools(ctx: OpenAIChatTurnCtx): Promise<{
  tools: ChatToolSession;
  mountIntegrations: SendTurnInput["integrations"] | undefined;
  toolsFp: string;
  toolsReused: boolean;
  questionAllowed: boolean;
  optionalQuestionOnly: boolean;
  scope: ToolScope | undefined;
}> {
  const { turn, abort, safeText } = ctx;
  const { options, warmToolSessions } = ctx.deps;
  const parsed = parseToolScope(turn.toolScope);
  if (!parsed.ok) throw new Error(parsed.error);
  const scope = parsed.scope;
  const questionAllowed = options.tools !== false && allowsTool(scope, { kind: "native", name: ASK_USER_TOOL });
  // Never name more tools than the provider takes: past its limit the
  // session defers the rest behind a search (chat-mcp-tools.ts), and
  // ask_user, added below, keeps its place within the limit. Same
  // formula as warmOnly prewarm (chatToolsTurnLimit) so fingerprints match.
  const limit = chatToolsTurnLimit({
    toolsEnabled: options.tools !== false,
    toolLimit: options.toolLimit,
    driverKind: options.driverKind,
    toolScope: turn.toolScope,
  });
  if (!limit.ok) throw new Error(limit.error);
  const toolLimit = limit.toolLimit;
  turnTrace(turn.threadId, "tools-mount-start");
  // Per-turn tokens ride files (spawn-contract warmCommsEnv) so a kept
  // agents MCP process serves the next turn of this thread without a
  // cold spawn before first token (#1953). A warmOnly prewarm (#1975)
  // lands in the same cache under the same fingerprint.
  const warmTurn = options.tools === false ? turn : withWarmTokens(turn, turn.threadId);
  const mountIntegrations = options.tools === false ? undefined : warmTurn.integrations;
  const schemaProfile = toolSchemaProfileFor({ url: options.apiUrl, model: ctx.model });
  // #5927: a model server of this network gets the compact list a local
  // model gets on pi (start-turn-prompt.ts usesCompactPrompt).
  // #6574: a thread whose window already could not hold that list mounts the chat-turn core directly.
  const window = chatWindow(options, turn, ctx.model);
  let compact = options.tools === false ? undefined : turn.compactPrompt;
  // A short list already uses the chat-turn core but can carry extra guide and prompt pins.
  const original = ctx.originalCompact;
  const tight = tightChatWindow(turn.threadId, window);
  if (compact && original && tight) compact = chatTurnCore(original);
  let toolsFp = chatToolsFingerprint(mountIntegrations, {
    computerUse: Boolean(options.computerUse),
    toolScope: turn.toolScope,
    toolLimit,
    callTimeoutMs: turn.mcpCallTimeoutMs,
    schemaProfile: schemaProfile?.id,
    ...(compact ? { compact } : {}),
  });
  let tools: ChatToolSession;
  let toolsReused = false;
  const resultFolder = turn.cwd ?? turn.toolResultFolder;
  const cached = mountIntegrations ? warmToolSessions.get(turn.threadId, toolsFp, warmResourcePerson(turn)) : undefined;
  if (cached) {
    tools = cached;
    toolsReused = true;
    // A new generation starts with no selected account role, even
    // when the bridge process and parent account token stay warm.
    await tools.refresh?.(abort.signal);
    warmToolSessions.claim(turn.threadId);
    turnTrace(turn.threadId, "tools-reused");
  } else {
    tools = await mountChatTools(mountIntegrations, abort.signal, options.computerUse, scope, turn.mcpCallTimeoutMs, toolLimit, resultFolder, safeText, schemaProfile, compact);
    if (mountIntegrations) {
      warmToolSessions.set(turn.threadId, toolsFp, tools, { person: warmResourcePerson(turn), active: true });
      toolsReused = true; // The cache owns cleanup for new mounts too.
    }
  }
  // A prewarmed mount kept the previous turn's folder. This turn's folder and mask win before any call.
  tools.bindResultSave?.(resultFolder, safeText);
  turnTrace(turn.threadId, "tools-mounted");
  for (const { server, reason } of tools.skipped) {
    // A technical detail for the logs, never a row in the chat.
    console.warn(`[chat-tools] MCP server "${server}" was skipped for this turn: ${safeText(reason)}`);
  }
  let optionalQuestionOnly = questionAllowed && tools.definitions.length === 0;
  const addAskUser = () => listAskUser(tools.definitions, questionAllowed);
  addAskUser();
  // #6574: servers other than agents are part of the fixed part too. When that part is past the fold, mount the
  // chat-turn core once; the next turn of this window mounts it directly.
  const fallback = !tight && compact && original?.agents.core === "default" && turn.integrations?.agents && window
    ? narrowCompactForWindow(original, fixedPartBytes(ctx.messages, ctx.request, Buffer.byteLength(JSON.stringify(tools.definitions))), window)
    : undefined;
  if (fallback && fallback !== original && window) {
    const before = tools.definitions.length;
    rememberTightChatWindow(turn.threadId, window);
    if (toolsReused) await warmToolSessions.release(turn.threadId);
    else await tools.close();
    compact = fallback;
    toolsFp = chatToolsFingerprint(mountIntegrations, {
      computerUse: Boolean(options.computerUse),
      toolScope: turn.toolScope,
      toolLimit,
      callTimeoutMs: turn.mcpCallTimeoutMs,
      schemaProfile: schemaProfile?.id,
      compact,
    });
    tools = await mountChatTools(mountIntegrations, abort.signal, options.computerUse, scope, turn.mcpCallTimeoutMs, toolLimit, resultFolder, safeText, schemaProfile, compact);
    toolsReused = false;
    if (mountIntegrations) {
      warmToolSessions.set(turn.threadId, toolsFp, tools, { person: warmResourcePerson(turn), active: true });
      toolsReused = true;
    }
    tools.bindResultSave?.(resultFolder, safeText);
    optionalQuestionOnly = questionAllowed && tools.definitions.length === 0;
    addAskUser();
    console.info(`${options.driverKind}: ${ctx.model} announces a ${window}-token window; listing the chat-turn core (${before} → ${tools.definitions.length} tools)`);
  }
  return { tools, mountIntegrations, toolsFp, toolsReused, questionAllowed, optionalQuestionOnly, scope };
}

async function finalizeOpenAIChatTurn(ctx: OpenAIChatTurnCtx, state: OpenAIChatTurnState): Promise<void> {
  const { turn, turnId, abort, approval, turnEntry, resolveDone, messages, request } = ctx;
  const { options, emit, base, active, warmToolSessions } = ctx.deps;
  let { tools, mountIntegrations, toolsFp, toolsReused, usage, hasUsage, costUsd, cachedInput, ok, stopReason, failure, seenCalls, denials, unread, deliveredAsides, model } = state;
  turnEntry.ending = true;
  approval.close();
  let cleanupFailed = false;
  try {
    if (tools) {
      // Keep the mount for the next turn of this thread when the
      // fingerprint still matches (warmCommsEnv already rewrote the
      // token files). An interrupted turn drops it so a half-dead
      // MCP child is never reused.
      if (!abort.signal.aborted && mountIntegrations) {
        warmToolSessions.keep(turn.threadId, tools, toolsFp, { person: warmResourcePerson(turn), prewarmed: false });
      } else if (toolsReused) {
        await warmToolSessions.release(turn.threadId);
      } else {
        await tools.close();
      }
    }
  } catch {
    ok = false;
    stopReason = "error";
    cleanupFailed = true;
    failure = "Tool processes could not be stopped; their execution state is uncertain.";
    await warmToolSessions.release(turn.threadId).catch(reportBackgroundError);
  }
  if (abort.signal.aborted) { ok = false; stopReason = "interrupted"; }
  if (!ok && (unread.length || turnEntry.asides.length)) {
    emit({
      ...base(turn.threadId, turnId), type: "runtime.notice",
      message: "This turn ended before the model read a message sent while it ran. Send that message again.",
    });
  }
  if (failure && (!abort.signal.aborted || cleanupFailed)) {
    // "upstream" (an OpenAI-compatible URL) names no provider, and the Cloud trial credit reads its raw line.
    // A server on this machine or network has no usage limit, so its failure says what to
    // fix there (a busy queue, a wrong key, a model not loaded, a computer asleep), with
    // the server's own words behind it. One helper writes that line for every driver
    // (engine-errors.ts, from shared/local-model-failure-words.ts), and a reader gets it
    // back in their language from the catalog.
    const local = options.localModel ? localModelFailureLine(failure) : null;
    const message = local ?? (options.httpErrorLabel === "upstream" ? failure : outOfCreditsMessage(options.httpErrorLabel, failure));
    emit({ ...base(turn.threadId, turnId), type: "runtime.error", message, terminal: !abort.signal.aborted });
  }
  // Automatic continuity: a resumable terminal (the step or tool-call
  // cap) persists a handoff and raises cap.exhausted so the harness
  // can start a `Continue:` thread. Interruptions, tool errors and
  // provider errors (a rate limit included) are excluded by
  // classifyContinuable.
  if (!ok && !abort.signal.aborted) {
    const continuable = classifyContinuable(stopReason, failure);
    if (continuable) {
      const handoffPath = writeTurnHandoff({
        threadId: turn.threadId, turnId, model,
        usage, hasUsage, failure, toolCalls: seenCalls.size,
        task: turn.text, updates: deliveredAsides,
        messages: messages.slice(messages.indexOf(request) + 1),
      });
      if (handoffPath) emit({ ...base(turn.threadId, turnId), type: "cap.exhausted", handoffPath, reason: continuable });
    }
  }
  ctx.deps.turnEnded?.({ request, rounds: messages.slice(messages.indexOf(request) + 1), model, ok, ...(cachedInput !== undefined ? { cachedInput } : {}), ...(costUsd !== null ? { costUsd } : {}) });
  if (active.get(turn.threadId) === turnEntry) active.delete(turn.threadId);
  // After a turn that answered (M-20261217-007): ask the read of the bot's stable prefix in the background. Not
  // every conversation warms by typing (a phone, a watch, a routine, an API starts one cold), and the server keeps
  // no point at the place such a conversation diverges from what this turn read: it reads that part again. The read
  // asked here leaves it. Never awaited; a turn that starts drops it, as any read (openai-chat-prefix-warm.ts).
  if (ok) askPrefixRead(ctx.deps, turn, ctx.apiKey);
  emit({ ...base(turn.threadId, turnId), type: "turn.completed", ok, stopReason, cost: costUsd,
    ...(hasUsage && (options.includeUsageInCompleted || seenCalls.size) ? {
      usage: { input: usage.input, output: usage.output, ...(cachedInput !== undefined ? { cachedInput } : {}) },
    } : {}),
    ...(denials.length ? { denials } : {}),
    ...(options.localModel && state.repeatedRejection ? { answerFailure: "rejected" as const } : {}),
    ...(options.localModel && state.nudged ? { actionNudged: true } : {}),
    ...(!ok && stopReason === "tool_error" && state.refusedAfterReply ? { refusedAfterReply: true } : {}),
  });
  resolveDone();
}

async function executeOpenAIChatTurn(ctx: OpenAIChatTurnCtx): Promise<void> {
  const { turn, turnId, apiKey, abort, approval, turnEntry, requested, messages, secrets, triedModels, request, retainImages, preview, native, safeText } = ctx;
  const { options, nextModel, emit, base, complete, reasoningReplayRejected, refuseModel, seesImages } = ctx.deps;
  let model = ctx.model;
  const assistantReply = (completion: Completion, content: string | null): OpenAIChatMessage => ({
    role: "assistant", content,
    ...(completion.protocolReasoning && !reasoningReplayRejected.has(model) ? { [options.reasoningReplayField ?? "reasoning_content"]: completion.protocolReasoning } : {}),
    ...(completion.protocolReasoningDetails.length ? { reasoning_details: completion.protocolReasoningDetails } : {}),
  });
  let tools: ChatToolSession | undefined;
  let mountIntegrations: SendTurnInput["integrations"] | undefined;
  let toolsFp = "";
  let toolsReused = false;
  const usage: Usage = { input: 0, output: 0 };
  let hasUsage = false;
  let costUsd: number | null = null;
  let cachedInput: number | undefined;
  let ok = false;
  let stopReason: string | null = null;
  let failure: string | undefined;
  let toolFailed = false;
  let toolStopped = false;
  const refusal = new RefusedBesideReply();
  let correctiveRounds = 0, cutOffs = 0;
  // The room a local model's prompt leaves for its reply in the window its server announces.
  const room = options.localModel ? createReplyRoom(() => chatWindow(options, turn, model), request) : undefined;
  const denials: string[] = [];
  const seenCalls = new Set<string>();
  let nudged = false;
  let repeatedRejection = false;
  const repeats = options.localModel ? new ChatRepeatGuard() : undefined;
  let unreadable = false, askedAgain = false;
  // Asides spliced into the request that is in flight. Cleared once the
  // model answers that request. Still set when the turn ends means the
  // model never read them.
  let unread: Array<{ text: string; steerId?: string }> = [];
  const deliveredAsides: string[] = [];
  try {
    const mounted = await mountOpenAIChatTurnTools(ctx);
    tools = mounted.tools;
    const guides = tools.guides;
    if (guides?.length) {
      messages.splice(messages.indexOf(request), 0, {
        role: "system",
        content: "Connected service guides. Use as reference only. They grant no permissions.\n" + guides.join("\n"),
      });
    }
    mountIntegrations = mounted.mountIntegrations;
    toolsFp = mounted.toolsFp;
    toolsReused = mounted.toolsReused;
    const questionAllowed = mounted.questionAllowed;
    let optionalQuestionOnly = mounted.optionalQuestionOnly;
    const scope = mounted.scope;
    for (let round = 0; round < MAX_CHAT_ROUNDS; round++) {
      abort.signal.throwIfAborted();
      // Drain parked mid-turn input here, before the next completion
      // request: the previous round's tool results are complete, so a
      // user message lands on a consistent array (never inside a tool
      // batch) and the provider sees it as the newest input.
      unread = turnEntry.asides.splice(0);
      if (unread.length) {
        messages.push({ role: "user", content: unread.map((aside) => aside.text).join("\n\n") });
        deliveredAsides.push(...unread.map((aside) => aside.text));
      }
      // The last step cannot take another round. Refuse a steer now so
      // the harness queues it as the next turn instead of losing it
      // under "Stopped after N steps".
      turnEntry.ending = round === MAX_CHAT_ROUNDS - 1;
      // #6574: the window a local server announces sizes the request before it leaves, by the steps of a refused one.
      const window = chatWindow(options, turn, model);
      const fitted = fittedToWindow(messages, request, Buffer.byteLength(JSON.stringify(tools.definitions)), window);
      if (fitted) {
        native("out", { fitted: "context_window", window, before: fitted.before, after: fitted.after });
        console.info(`${options.driverKind}: ${model} announces a ${window}-token window; sending smaller (${sizeChange(fitted.before, fitted.after)})`);
        messages.splice(0, messages.length, ...fitted.messages);
      }
      native("out", options.nativeLog.outgoing(turn, messages, model, tools.definitions));
      let attempt = 0;
      let rejectedCalls = 0;
      let resized = false;
      let completion: Completion, cutOff = false, busyRetries = 0;
      for (;;) {
        // A prompt that fits the window can still leave the reply no room: earlier tool output is shortened first.
        const trimmed = resized ? null : room?.fit(messages, tools.definitions);
        if (trimmed) native("out", { trimmed: "reply_room", tokensBefore: trimmed.before, tokensAfter: trimmed.after });
        let streamed = false;
        let answerStreamed = false;
        let firstDeltaTraced = false;
        const holdback = options.localModel && tools.definitions.length ? new TextCallHoldback() : undefined;
        const pending = { assistant_text: "", reasoning_text: "" };
        const delta = (text: string, streamKind: keyof typeof pending, flush = false) => {
          let combined = pending[streamKind] + text;
          // Mask complete matches before holding a suffix: otherwise a key
          // such as "abab" could be split at its own repeated prefix.
          combined = maskValues(combined, secrets, "[redacted]");
          let hold = 0;
          // A configured credential can straddle chunks. Hold any suffix
          // that could be its prefix until the next chunk disambiguates it.
          if (!flush) for (const secret of secrets) {
            for (let length = Math.min(secret.length - 1, combined.length); length > hold; length--) {
              if (combined.endsWith(secret.slice(0, length))) { hold = length; break; }
            }
          }
          pending[streamKind] = hold ? combined.slice(-hold) : "";
          const visible = safeText(hold ? combined.slice(0, -hold) : combined);
          if (visible) {
            if (streamKind === "assistant_text" && !firstDeltaTraced) {
              firstDeltaTraced = true;
              turnTrace(turn.threadId, "first-delta-emit");
            }
            emit({ ...base(turn.threadId, turnId), type: "content.delta", streamKind, delta: visible });
          }
        };
        try {
          turnTrace(turn.threadId, "request-built");
          const clock = ctx.deps.clockLine?.(turn);
          completion = await complete(clock ? [...messages, clock] : messages, model, true, abort.signal, (text: string, streamKind: "assistant_text" | "reasoning_text") => {
            streamed = true;
            if (streamKind === "assistant_text") answerStreamed = true;
            const shown = holdback && streamKind === "assistant_text" ? holdback.feed(text) : text;
            if (shown) delta(shown, streamKind);
          }, tools.definitions, undefined, undefined, apiKey, turn.effort, turn.threadId);
          // A reply cut off at the token limit may be a call cut short, or the answer itself. Running half of a call is
          // worse than asking again. No tool list is required. Holdback stays only when tools are listed.
          const reasoningOnly = !completion.text.trim() && !completion.toolCalls.length &&
            (completion.protocolReasoning.trim() || completion.protocolReasoningDetails.length || completion.reasoning.trim());
          cutOff = completion.finishReason === "length" && Boolean(room || reasoningOnly);
          if (cutOff && holdback) completion = { ...completion, text: holdback.said() };
          const written = holdback && !completion.toolCalls.length && completion.finishReason !== "length" ? textToolCalls(completion.text, tools.definitions) : null;
          unreadable = written?.kind === "unreadable" && !askedAgain;
          if (written?.kind === "calls") {
            completion = { ...completion, text: written.text, toolCalls: written.calls, finishReason: "tool_calls" };
            native("in", { recovered: "text_tool_calls", calls: written.calls.map((call) => call.function.name) });
          } else if (unreadable) {
            completion = { ...completion, text: written!.text };
            native("in", { recovered: "unreadable_tool_call" });
          } else if (!cutOff) {
            const rest = holdback?.rest();
            if (rest) delta(rest, "assistant_text");
          }
          delta("", "assistant_text", true);
          delta("", "reasoning_text", true);
          break;
        } catch (value) {
          const error = asError(value);
          const verdict = classifyError(error);
          // A schema rejection of the echoed reasoning executed nothing
          // upstream, so the same transcript without that one property
          // repeats no operation. The error needs the field in the
          // request, so the stripped resend cannot loop.
          if (error instanceof UnsupportedReasoningReplayError && !streamed && !abort.signal.aborted) {
            reasoningReplayRejected.add(model);
            for (const message of messages) delete message.reasoning_content;
            continue;
          }
          // A provider refuses an oversized request before running
          // anything, so one smaller copy may go again: older pictures
          // first, then this round's long tool outputs, then the oldest
          // history (chat-size-limit.ts). Only once per round.
          if (error instanceof RequestTooLargeError && !abort.signal.aborted) {
            const resend = resized ? null : smallerResend(messages, request, error.bytes, error.fits === undefined ? undefined : Math.floor(error.bytes * error.fits));
            native("out", { refused: "request_too_large", bytes: error.bytes, ...(resend ? { before: resend.before, after: resend.after } : {}) });
            console.warn(`${options.driverKind}: ${model} refused a ${error.bytes}-byte request as too large; ${resend ? `resending smaller (${sizeChange(resend.before, resend.after)})` : "not resending"}`);
            if (!resend) throw new ChatProtocolError(requestTooLargeMessage(options.models().options.find((option) => option.id === model)?.label ?? model));
            messages.splice(0, messages.length, ...resend.messages);
            resized = true;
            emit({ ...base(turn.threadId, turnId), type: "turn.retrying", attempt: 1, delayMs: 0, reason: "request_too_large" });
            continue;
          }
          // A local server whose shared cache filled ran nothing of this
          // reply: only this model call goes again after a backoff, so no
          // finished tool runs twice. Never once answer text streamed.
          if (room && serverOutOfRoom(error) && !answerStreamed && !abort.signal.aborted && busyRetries < RETRY_MAX_ATTEMPTS - 1 && room.fitsWindow(messages, tools.definitions)) {
            const delayMs = computeBackoff(busyRetries++);
            emit({ ...base(turn.threadId, turnId), type: "turn.retrying", attempt: busyRetries, delayMs, reason: "overloaded" });
            await interruptibleDelay(delayMs * (options.retryScale ?? 1), abort.signal).promise;
            abort.signal.throwIfAborted();
            continue;
          }
          // A refused tool call ran nothing, so the same request goes
          // again; the model usually answers properly next time. Not once
          // answer text streamed: the phones' live bubble would join it to
          // the next attempt's. Streamed thinking stays thinking. Each
          // refusal, failed_generation included, goes to the native log.
          if (error instanceof RejectedToolCallError) {
            rejectedCalls++;
            native("in", { refused: "tool_use_failed", attempt: attempt + 1, error: error.refusal });
            if (!answerStreamed && !abort.signal.aborted && attempt < RETRY_MAX_ATTEMPTS - 1) {
              emit({ ...base(turn.threadId, turnId), type: "turn.retrying", attempt: ++attempt, delayMs: 0, reason: "tool_use_failed" });
              continue;
            }
            if (!abort.signal.aborted) {
              repeatedRejection = rejectedCalls >= 2;
              throw new ChatProtocolError(refusedToolCallFailure(error, seenCalls.size > 0));
            }
          }
          // Only our optional question changed a previously plain request.
          // A structured parameter rejection has executed nothing; never
          // downgrade mounted tools, streamed output or a handled call.
          if (optionalQuestionOnly && round === 0 && !streamed && !seenCalls.size && !abort.signal.aborted &&
              error instanceof UnsupportedChatToolsError && verdict.reason === "invalid_request") {
            optionalQuestionOnly = false;
            tools.definitions.length = 0;
            continue;
          }
          // The provider refused the model itself (not a chat model, no
          // tools with reasoning): nothing ran upstream, so the same
          // request goes on at once on another model of the catalog, and
          // the refused one leaves it. The chat shows nothing; the Events
          // lens says why (#1668's rule). Never once answer text streamed.
          const modelRefused = error instanceof ModelUnsupportedError ||
            (error instanceof UnsupportedChatToolsError && tools.definitions.length > 0);
          if (modelRefused && !answerStreamed && !abort.signal.aborted) {
            refuseModel(model);
            const next = triedModels.size <= MAX_MODEL_SWITCHES ? nextModel(triedModels) : undefined;
            native("in", { refused: "model_unsupported", model, ...(next ? { next } : {}) });
            if (!next) throw new ChatProtocolError(noModelLeftMessage(options.models().options.find((option) => option.id === model)?.label ?? model));
            console.warn(`${options.driverKind}: ${model} refused this conversation; continuing on ${next}`);
            emit({ ...base(turn.threadId, turnId), type: "runtime.notice",
              message: `${model} cannot answer this conversation: the same turn continues on ${next}.` });
            emit({ ...base(turn.threadId, turnId), type: "session.model-fallback", requested, actual: next });
            // Another model cannot read the refused one's reasoning.
            for (const message of messages) { delete message.reasoning_content; delete message.reasoning; delete message.reasoning_details; }
            model = next;
            triedModels.add(next);
            continue;
          }
          // Once a call has been handled, never replay it through a turn retry.
          // A stream closed before any completion marker ran nothing upstream, so
          // exactly that protocol error may resend, even where the caller never
          // opted into retries (upstream #5076).
          const truncation = error instanceof StreamTruncatedError;
          // A model server on this machine or network answers 429 when its
          // queue is full, and the gateway in front of it answers 502, 503 or
          // 504 when nothing is behind it or that queue gave up: all of them
          // clear in the seconds a backoff waits, so the same request goes
          // again on the shared short ladder (1 s, then 3 s), rather than the
          // person's message waiting on a limit that server does not have
          // (#5933, #5934). Only the plain refusal an HTTP error leaves the
          // completion layer with counts for 429: a 429 that names its own
          // problem (the model, the tools, the request's size) is that problem
          // and keeps its own path. Any other answer out there is the person's
          // to read, and a hosted URL keeps the retry rules of its own kind.
          const localBusy = options.localModel === true && verdict.reason === "rate_limited" &&
            Object.getPrototypeOf(error) === Error.prototype;
          const gateway = options.localModel === true && verdict.reason === "server_error" && isGatewayWait(error);
          const retryScale = truncation || localBusy || gateway ? options.retryScale ?? 1 : options.retryScale;
          if (retryScale === undefined || abort.signal.aborted || streamed || seenCalls.size ||
              (error instanceof ChatProtocolError && !truncation) || (!verdict.transient && !truncation) || attempt >= RETRY_MAX_ATTEMPTS - 1) throw error;
          const delayMs = computeBackoff(attempt++);
          emit({ ...base(turn.threadId, turnId), type: "turn.retrying", attempt, delayMs, reason: truncation ? "stream_truncated" : verdict.reason });
          await interruptibleDelay(delayMs * retryScale, abort.signal).promise;
          abort.signal.throwIfAborted();
        }
      }
      native("in", options.nativeLog.incoming(completion));
      // The completion that carried the parked words came back: the model
      // read them. Said so, the harness counts them received and never
      // offers them to the next turn as unseen, which answered them a
      // second time (2026-11-01).
      for (const aside of unread) {
        if (aside.steerId) emit({ ...base(turn.threadId, turnId), type: "steer.received", steerId: aside.steerId });
      }
      unread = [];
      if (completion.usage) {
        usage.input += completion.usage.input;
        usage.output += completion.usage.output;
        if (typeof completion.usage.cachedInput === "number") cachedInput = (cachedInput ?? 0) + completion.usage.cachedInput;
        if (typeof completion.usage.costUsd === "number") costUsd = (costUsd ?? 0) + completion.usage.costUsd;
        hasUsage = true;
        room?.measured(messages, tools.definitions, completion.usage.input);
        emit({
          ...base(turn.threadId, turnId), type: "thread.token-usage.updated",
          input: usage.input, output: usage.output, ...(cachedInput !== undefined ? { cachedInput } : {}),
        });
      }
      // Reasoning on a tool-call round belongs to the protocol, not a final reply.
      const reply = completion.text.trim() ? completion.text : completion.toolCalls.length || unreadable || cutOff ? "" : completion.reasoning;
      if (reply.trim()) emit({ ...base(turn.threadId, turnId), type: "item.completed", itemType: "assistant_text", text: safeText(reply) });
      abort.signal.throwIfAborted();
      // The window cut the reply off (a call or an answer): the prompt is shortened and the model asked to write in
      // smaller parts, once per step. A second cut in a row ends the turn on the cut line, the steps before it kept.
      if (cutOff) {
        if (cutOffs++) throw new ChatProtocolError(providerReplyCutMessage("length"));
        if (completion.text.trim()) messages.push({ role: "assistant", content: completion.text });
        const shrunk = room?.afterCutOff(messages, tools.definitions);
        native("in", { cutOff: "length", ...(shrunk ? { tokensBefore: shrunk.before, tokensAfter: shrunk.after } : {}) });
        messages.push({ role: "user", content: room ? CUT_OFF_NOTE : REASONING_CONTINUE_NUDGE });
        emit({ ...base(turn.threadId, turnId), type: "turn.retrying", attempt: 1, delayMs: 0, reason: "context_full" });
        continue;
      }
      if (unreadable) {
        askedAgain = true;
        messages.push({ role: "assistant", content: completion.text }, { role: "user", content: UNREADABLE_CALL });
        continue;
      }
      if (!completion.toolCalls.length) {
        const cut = providerReplyCutReason(completion.finishReason);
        if (!reply.trim()) {
          // A content filter or length stop with no text: the cut is the
          // cause, not a blank completion.
          if (cut) throw new ChatProtocolError(providerReplyCutMessage(cut));
          throw new ChatProtocolError("provider returned an empty response");
        }
        // Partial reply already emitted above. A cut is a readable line
        // (shared/provider-reply-cut.ts), not the raw finish_reason.
        if (cut) throw new ChatProtocolError(providerReplyCutMessage(cut));
        if (completion.finishReason && completion.finishReason !== "stop") {
          throw new ChatProtocolError(providerReplyCutMessage("generic"));
        }
        if (!nudged && tools.definitions.length && (
          (options.nudgeAnnouncedAction && announcesAction(completion.text)) ||
          (options.localModel && endsWithAnnouncement(completion.text, true))
        )) {
          // The last allowed step cannot take another round for a nudge.
          if (turnEntry.ending) {
            stopReason = "incomplete_action";
            throw new ChatProtocolError(`Stopped after ${MAX_CHAT_ROUNDS} steps without a verified final answer. Earlier operations may have taken effect; inspect their state and continue only the remaining work.`);
          }
          nudged = true;
          messages.push(assistantReply(completion, completion.text), { role: "user", content: NUDGE_ANNOUNCED_ACTION });
          continue;
        }
        if (toolFailed) {
          // A person's "no" is never answered with another attempt; a
          // failure may first get the configured corrective rounds.
          // Local models get at least LOCAL_CORRECTIVE_ROUNDS without being
          // configured. The stop is recorded on the turn (stopReason) and
          // the tool rows carry the detail; no banner is added to the chat.
          if (!denials.length && !turnEntry.ending && correctiveRounds < Math.max(turn.toolErrorCorrectiveRounds ?? 0, options.localModel ? LOCAL_CORRECTIVE_ROUNDS : 0)) {
            correctiveRounds += 1;
            messages.push({ role: "user", content: CORRECTIVE_ROUND });
            continue;
          }
          stopReason = "tool_error";
          toolStopped = true;
          break;
        }
        // Input parked while this final answer streamed: answer it in one
        // more round rather than end the turn with it unread.
        if (turnEntry.asides.length) {
          messages.push(assistantReply(completion, reply));
          continue;
        }
        ok = true;
        break;
      }
      if (!tools.definitions.length) throw new ChatProtocolError("provider returned tool calls, but no tools are available for this turn");
      // Validate IDs for the entire batch before executing any of its calls.
      for (const call of completion.toolCalls) {
        if (seenCalls.has(call.id)) throw new ChatProtocolError("provider reused a tool-call ID; refusing to repeat an operation");
        seenCalls.add(call.id);
      }
      // The whole batch is refused before any of it runs.
      if (turn.maxReplyActions != null && seenCalls.size > turn.maxReplyActions) {
        throw new ChatProtocolError(stoppedAfter(`${turn.maxReplyActions} tool calls`));
      }
      messages.push({ ...assistantReply(completion, completion.text || null), tool_calls: completion.toolCalls });
      cutOffs = 0;
      // A failure stays pending only until the bot runs tools again: one that went on to use more tools has read the error
      // and reacted (a wrong guess, a bad query, then the right call), so its turn is not failed for it, on any model. The
      // failed step still shows as failed; a failure in the last calls before the answer, or a person's no, still ends it.
      if (!denials.length) { toolFailed = false; refusal.reset(); }
      if (toolFailed && reply.trim()) refusal.spokeAfter();
      const screenshotParts: ChatContentPart[] = [];
      for (const call of completion.toolCalls) {
        abort.signal.throwIfAborted();
        let result: ChatToolResult;
        let started = false;
        let fatal: Error | undefined;
        let skipRepeatCount = false;
        let gateRefused = false;
        try {
          let args: unknown;
          // A tool with no parameters is often called with empty arguments.
          try { args = JSON.parse(call.function.arguments.trim() ? call.function.arguments : "{}"); }
          catch { throw new ChatProtocolError("tool arguments are not complete JSON"); }
          if (!object(args)) throw new ChatProtocolError("tool arguments must be a JSON object");
          const inputPreview = preview(args);
          if (call.function.name === ASK_USER_TOOL) {
            if (!questionAllowed || !allowsTool(scope, { kind: "native", name: ASK_USER_TOOL })) throw new Error("Tool selection excludes this tool");
            // A question is the person's card, not a permission, so it is
            // handled before the gate below: under Full access that gate
            // would auto-run an unanswered ask, and under Ask it would
            // render Allow/Deny over a question nobody can answer that way.
            const questions = parseAskQuestions(args);
            abort.signal.throwIfAborted();
            emit({ ...base(turn.threadId, turnId), type: "item.started", itemType: "tool", itemId: call.id,
              title: call.function.name, ...(inputPreview ? { input: inputPreview } : {}),
            });
            started = true;
            if (!questions) {
              denials.push(ASK_USER_TOOL);
              result = { ok: false, text: "The ask_user arguments are malformed: pass a JSON object with a questions array of one to six questions, each with a question string and at most twelve options carrying a label. Ask again with valid arguments." };
            } else {
              // The tool result is the card's Q:/A: reply verbatim — never
              // a summary, and never words the person did not send.
              const answer = await approval.question(ASK_USER_TOOL, askQuestionSummary(questions), questions);
              abort.signal.throwIfAborted();
              if (answer === null) {
                // An unanswered question is absence, not a "no": the card
                // timed out, was refused or the turn stopped. Keep the turn alive so the
                // model's final response stands; it reads the shared note
                // (#5032) and never chooses for the person. An explicit
                // deny of a permission stays terminal.
                result = { ok: true, text: QUESTION_UNANSWERED_NOTE };
              } else {
                result = { ok: true, text: answer };
              }
            }
          } else {
            const refused = repeats?.refuses(call.function.name, call.function.arguments);
            if (refused) { skipRepeatCount = true; throw new Error(refused); }
            tools.validate(call.function.name, args);
            // A searched server's call_tool is shown as the tool it runs;
            // its catalog reads ask nothing, as listing tools never did.
            const shown = tools.view(call.function.name, args as Record<string, unknown>);
            const shownPreview = shown.input === args ? inputPreview : preview(shown.input);
            // #1982 / #1977: an MCP ask always reaches Sagax's gate
            // (request.opened). Full is answered there unless an
            // organization or personal rule, the safety review or
            // isolation holds it; never auto-accept here with empty
            // facts (that skipped those holds). Reads with ask:false
            // still run without a card.
            // A phone call's turn asks for Messages too: its reads are the person's (voice/call-line-check.ts).
            // the call's id rides on the ask, so the card pairs with this row
            // by id, never by position (D-20261215-013)
            const asked = shown.ask || (callLineTurn(turn) && shown.mcpTool?.startsWith("messages__") === true) ? await approval.askWithSource(shown.title, shownPreview ?? "This tool has no arguments.", shown.grant, shown.mcpTool, call.id, shown.input) : undefined;
            const allowed = asked?.allowed ?? true;
            abort.signal.throwIfAborted();
            emit({ ...base(turn.threadId, turnId), type: "item.started", itemType: "tool", itemId: call.id,
              title: shown.title, ...(shown.toolId ? { tool: shown.toolId } : {}), ...(shownPreview ? { input: shownPreview } : {}),
            });
            started = true;
            if (allowed) {
              // #4837: a call sent again under the name the server serves now
              // gets the same approval decision as any call of that tool
              result = await tools.execute(call.function.name, args as Record<string, unknown>, abort.signal, async (renamed) => {
                const renamedPreview = renamed.input === args ? inputPreview : preview(renamed.input);
                const again = renamed.ask ? await approval.askWithSource(renamed.title, renamedPreview ?? "This tool has no arguments.", renamed.grant, renamed.mcpTool, call.id, renamed.input) : undefined;
                abort.signal.throwIfAborted();
                if (again?.allowed === false) { denials.push(renamed.title); gateRefused = gateRefusal(again.source); }
                return again?.allowed ?? true;
              }, turn.onMcpResult);
              if (result.images?.length && !seesImages(turn)) {
                const { images: _dropped, ...rest } = result;
                result = { ...rest, text: `${rest.text}\n${TEXT_ONLY_SCREENSHOT_NOTE}` };
              }
              if (result.images?.length) {
                try {
                  assertImageTransport(options.apiUrl);
                  retainImages(result.images);
                } catch (error) {
                  throw new ChatToolSessionError(asError(error).message);
                }
              }
            } else {
              denials.push(shown.title);
              gateRefused = gateRefusal(asked?.source);
              result = { ok: false, text: PERMISSION_DENIED_NOT_EXECUTED };
            }
          }
        } catch (error) {
          if (error instanceof ChatToolSessionError) fatal = error;
          result = { ok: false, text: abort.signal.aborted
            ? "Tool interrupted; an operation already dispatched may have taken effect. Verify its state before retrying."
            : safeText(asError(error).message).slice(0, 2_000) };
        }
        if (!started) emit({ ...base(turn.threadId, turnId), type: "item.started", itemType: "tool", itemId: call.id, title: call.function.name });
        const repeatNote = skipRepeatCount ? undefined : repeats?.noteAfter(call.function.name, call.function.arguments, result);
        const text = safeText(result.text);
        // a phone's answer reaches the model, never the event log or the chat (phone_tool)
        // a failure reads as its words, not the { ok, result } envelope the model gets
        const output = isPhoneToolCallName(call.function.name) ? PHONE_TOOL_OUTPUT_NOT_KEPT
          : result.ok ? preview({ ok: result.ok, result: text }) : toolFailurePreview(text) ?? preview({ ok: result.ok, result: text });
        emit({
          ...base(turn.threadId, turnId), type: "item.completed", itemType: "tool", itemId: call.id, ok: result.ok, output,
          ...(result.ok ? cwToolResult(call.function.name, text) : {}),
        });
        if (!result.ok) { toolFailed = true; refusal.failed(gateRefused, Boolean(reply.trim())); }
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ ok: result.ok, result: repeatNote ? `${text}\n\n${repeatNote}` : text }) });
        screenshotParts.push(...chatToolImages(call.id, result.images));
        abort.signal.throwIfAborted();
        if (fatal) throw fatal;
        if (repeats?.stopped) { stopReason = "incomplete_action"; throw new ChatProtocolError(repeats.stopped); }
      }
      if (screenshotParts.length) messages.push({ role: "user", content: screenshotParts });
    }
    if (!ok && !toolStopped) throw new ChatProtocolError(stoppedAfter(`${MAX_CHAT_ROUNDS} steps`));
  } catch (value) {
    stopReason = abort.signal.aborted ? "interrupted" : stopReason ?? "error";
    failure = safeText(asError(value).message).slice(0, 2_000);
  } finally {
    await finalizeOpenAIChatTurn(ctx, {
      tools, mountIntegrations, toolsFp, toolsReused, usage, hasUsage, costUsd, cachedInput, ok, stopReason, failure,
      toolFailed, toolStopped, refusedAfterReply: toolStopped && refusal.holds, correctiveRounds, denials, seenCalls, nudged, repeatedRejection, unread, deliveredAsides, model,
    });
  }
}

export async function runOpenAIChatTurn<Config>(deps: OpenAIChatSendTurnDeps<Config>, input: SendTurnInput) {
  const turn = deps.forTurn(input);
  const { resolveKey, options, pingModels, rememberWarm, releaseWarm, active, warmThreads, warmToolSessions, messagesFor, unsupportedModels, nextModel, sessionGrants, emit, base } = deps;
    const apiKey = resolveKey(turn);
    if (!apiKey && !options.allowNoKey) throw new Error(options.missingKeyError);
    if (turn.warmOnly === true) {
      if (!turn.warmSignal?.aborted) {
        if (await pingModels(turn)) rememberWarm(turn.threadId);
        // #1975: mount MCP now so a cold HTTP thread reuses them on the
        // first real turn (same fingerprint / warmCommsEnv as #1953).
        if (options.tools !== false && turn.integrations) {
          turnTrace(turn.threadId, "tools-prewarm-start");
          // Match the next mount even when a warm would otherwise restore extra pins.
          const warm = input.compactPrompt && tightChatWindow(turn.threadId, chatWindow(options, turn))
            ? { ...turn, compactPrompt: chatTurnCore(input.compactPrompt) } : turn;
          const outcome = await warmToolSessions.prewarm(warm, {
            computerUse: Boolean(options.computerUse),
            toolLimit: options.toolLimit,
            driverKind: options.driverKind,
            // The speaker is independent of the account paying for the turn.
            person: warmResourcePerson(turn),
            signal: turn.warmSignal,
          });
          if (outcome === "mounted" || outcome === "kept") {
            rememberWarm(turn.threadId);
            turnTrace(turn.threadId, "tools-prewarmed");
          }
        }
        turn.warmSignal?.addEventListener("abort", () => releaseWarm(turn.threadId), { once: true });
        if (turn.cachePrime === true) askPrefixRead(deps, turn, apiKey);
      }
      return { turnId: newId() };
    }
    // A turn goes first: the read of a prefix in flight is aborted, the ones waiting are dropped.
    deps.prefixWarm?.yield();
    if (active.has(turn.threadId)) throw new Error("a turn is already running on this thread");
    if (options.computerUse && (turn.images?.length || turn.integrations?.localComputer || turn.integrations?.browser)) assertImageTransport(options.apiUrl);

    const turnId = newId();
    const reused = warmThreads.has(turn.threadId);
    if (turn.keepWarm === true) rememberWarm(turn.threadId);
    const abort = new AbortController();
    const messages = messagesFor(turn, apiKey);
    // This turn's own request: a smaller resend (chat-size-limit.ts) keeps it whole.
    const request = messages.at(-1)!;
    const retainImages = chatImageBudget();
    for (const message of messages) retainImages(message.content);
    const requested = turn.model || options.models().default;
    let model = requested;
    /** Models this turn tried, the refused ones included. */
    const triedModels = new Set<string>([model]);
    // A model already refused for conversations is not sent again: the turn
    // starts on the next one, as the switch below does.
    if (options.modelFallback && unsupportedModels.has(model)) model = nextModel(triedModels) ?? model;
    triedModels.add(model);
    const secrets = [apiKey].filter((value): value is string => Boolean(value));
    for (const integration of Object.values(turn.integrations ?? {})) {
      const entries = object(integration);
      const specs = entries && "command" in entries ? [entries] : Object.values(entries ?? {}).map(object);
      for (const spec of specs) {
        for (const [key, value] of Object.entries(object(spec?.env) ?? {})) {
          if (/key|token|password|secret|authorization/i.test(key) && typeof value === "string" && value) secrets.push(value);
        }
      }
    }
    const safeText = (text: string) => {
      return redactSecretsInText(maskValues(text, secrets, "[redacted]"));
    };
    const preview = (value: unknown) => toolDetailPreview(JSON.parse(JSON.stringify(value, (_key, part) =>
      typeof part === "string" ? safeText(part) : part)));
    const native = (dir: "out" | "in", msg: unknown) => appendNative(turn.threadId, {
      dir, source: options.nativeLog.source,
      msg: JSON.parse(JSON.stringify(msg, (_key, part) => typeof part === "string" ? safeText(part) : part)),
    });
    const grantsKey = JSON.stringify([turn.threadId, turn.botId ?? null]);
    const granted = sessionGrants.get(grantsKey) ?? new Set<string>();
    sessionGrants.delete(grantsKey);
    sessionGrants.set(grantsKey, granted);
    if (sessionGrants.size > MAX_DELIVERED_THREADS) sessionGrants.delete(sessionGrants.keys().next().value!);
    const approval = createChatToolApproval({
      signal: abort.signal,
      // Session "Always allow this session" stays with the owner of the
      // conversation. A guest must not inherit or keep those grants (person
      // isolation). #2091's Always allow on every card still applies through
      // index.ts request.opened (ownerRule); this set is only the driver's
      // in-conversation memory.
      granted: turn.guestConfined || callLineTurn(turn) ? undefined : granted, // a phone line is asked before each operation: no session grant answers ahead of it
      // #1982: always emit; Full is answered in index.ts request.opened
      // (org/person rules, safety, isolation still hold). Never short-
      // circuit MCP asks in this driver the way Codex #1977 used to.
      open: (ask) => { tellCallArguments(turn.threadId, ask.id, ask.args); emit({
        // full-access: engine-bridge
        ...base(turn.threadId, turnId), type: "request.opened", requestType: "permission",
        requestId: ask.id, tool: ask.tool, summary: ask.summary, allowSession: ask.grant !== undefined,
        ...(ask.mcpTool ? { mcpTool: ask.mcpTool } : {}),
        // the call row this permission card holds (D-20261215-013)
        ...(ask.heldItemId ? { heldItemId: ask.heldItemId } : {}),
        ...(ask.inputDigest ? { inputDigest: ask.inputDigest } : {}),
      }); },
      resolved: (ask, allowed, source) => emit({
        ...base(turn.threadId, turnId), type: "request.resolved", requestId: ask.id,
        behavior: allowed ? "allow" : "deny", source,
      }),
      openQuestion: (ask, questions) => {
        const choices = questionChoices(questions);
        emit({
          ...base(turn.threadId, turnId), type: "request.opened", requestType: "question",
          requestId: ask.id, tool: ask.tool, summary: ask.summary,
          questions, ...(choices ? { choices } : {}),
        });
      },
      resolvedQuestion: (ask, answered, source) => emit({
        ...base(turn.threadId, turnId), type: "request.resolved", requestId: ask.id,
        behavior: answered ? "answer" : "deny", source,
      }),
    });
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => { resolveDone = resolve; });
    const turnEntry = { abort, turnId, done, approval, asides: [] as Array<{ text: string; steerId?: string }>, ending: false };
    active.set(turn.threadId, turnEntry);
    emit({ ...base(turn.threadId, turnId), type: "turn.started" });
    emit({ ...base(turn.threadId, turnId), type: "session.started", sessionId: null, model });
    if (model !== requested) emit({ ...base(turn.threadId, turnId), type: "session.model-fallback", requested, actual: model });

    void executeOpenAIChatTurn({
      deps, turn, originalCompact: input.compactPrompt, turnId, apiKey: apiKey!, abort, approval, turnEntry, resolveDone,
      model, requested, messages, secrets, triedModels, request, retainImages, preview, native, safeText,
    }).catch(reportBackgroundError);
    return { turnId, ...(reused ? { reused: true } : {}) };
}


export function createOpenAIChatSendTurn<Config>(deps: OpenAIChatSendTurnDeps<Config>) {
  return (turn: SendTurnInput) => runOpenAIChatTurn(deps, turn);
}
