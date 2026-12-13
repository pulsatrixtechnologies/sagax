/** Non-result Claude stream-json frames (#1383). */
import { voiceTimeoutQuietLine } from "../../../shared/api-error-speech.ts";
import {
  claudeArtifactUrl,
  formatArtifactConsentFence,
  formatArtifactFence,
  isArtifactConsentRefusal,
  isArtifactFamilyTool,
  isArtifactTool,
  parseArtifactPublish,
} from "../../../shared/claude-chat-blocks.ts";
import { foreignMailboxAccessDenied } from "../../../shared/mailbox-user.ts";
import { isPhoneToolCallName, PHONE_TOOL_OUTPUT_NOT_KEPT } from "../../../shared/phone-tools.ts";
import { searchedToolCall } from "../../../shared/searched-tool-call.ts";
import { pushRenewalStep } from "../../context/context-renewal.ts";
import { saveLongResult } from "../../tools/long-result.ts";
import { workspaceDir } from "../../workspace/workspace.ts";
import { filesField, writtenFilesFromToolInput } from "../../threads/thread-files.ts";
import { commandSummary, cwToolResult, inputPreviewMax, toolDetailPreview, toolFailurePreview } from "../../tools/tool-summary.ts";
import { withAbsolutePaths } from "../permission-command.ts";
import { claudeAuthFailure } from "../claude-auth-recovery.ts";
import { claudeInjectedModelRefused, claudeSignInExpired as claudeSignInExpiredImport } from "../claude-errors.ts";
import { decodeInjectId } from "../local-inject.ts";
import {
  claudeApiErrorMessage,
  claudeContextFull,
  claudeLimitRefusal,
  claudeUsageLimit,
  claudeVersionTooOld,
} from "./limits.ts";
import { COMPACTED_VOLATILE } from "./messages.ts";
import { noteArtifactPublished } from "../../claude-artifacts/events.ts";
import { claudeAccountEmail, firstText, readArtifactHtml } from "./helpers.ts";
import { claudeTextDelta } from "./api-error-hold.ts";
import {
  compactContinueStoppedMessage,
  isClaudeNoResponseText,
} from "./compact-continue.ts";
import {
  STEERED_CONTINUATION_SILENCE_MS,
  steerSilenceScale,
} from "./session-types.ts";
import type { ClaudeTurnCtx } from "./turn-ctx.ts";

/** A failed call the engine sent no words for at all (2026-11-05: an
 * empty is_error tool_result): said in plain words, naming the tool, so
 * the card and the routine's problems never read "no error message". */
export function emptyFailureNote(toolName: string | undefined): string {
  const name = toolName ? toolName.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "") : "the tool";
  return `${name} failed, and Claude Code passed on no error text for it (an empty error result). If this repeats, the tool's own server returned the failure without a message.`;
}

export function handleClaudeContent(ctx: ClaudeTurnCtx, o: any): void {
  const {
    session, threadId, emit, base, reachLimit, currentTurnId,
    stopSession, liveCommands, liveCommandsKey,
    settleResult, retry, retryState, support,
  } = ctx;
  const { GUEST_FORBIDDEN_TOOLS, withWhy, rebuiltSessionNotice, contextRenewedNotice, extractMcpImages } = support;
  const claudeSignInExpired = support.claudeSignInExpired ?? claudeSignInExpiredImport;

  switch (o.type) {
case "system":
  if (o.subtype === "init") {
    // A guest's session proves its tool set before it does anything:
    // a CLI that kept a command-running tool is stopped here.
    const tools: unknown[] = Array.isArray(o.tools) ? o.tools : [];
    if (session.turn?.input.guestConfined && (o.permissionMode !== "default" || tools.some((tool) => typeof tool === "string" && GUEST_FORBIDDEN_TOOLS.has(tool)))) {
      emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: withWhy("This Claude Code kept its shell, so it can't run this turn. Update Claude Code.", session.turn?.input.confinedWhy) });
      session.closing = true;
      stopSession(session);
      break;
    }
    session.sawInit = true;
    // What this bot's live session can run: its MCP prompts and the
    // commands only a terminal can run (listCommands merges them).
    const liveBot = session.turn?.input.botId;
    if (liveBot && Array.isArray(o.slash_commands)) {
      const liveAccess = session.turn?.input.access;
      liveCommands.set(liveCommandsKey(liveBot, liveAccess?.via === "subscription" ? liveAccess.identity : undefined), {
        names: o.slash_commands.filter((name: unknown): name is string => typeof name === "string"),
        terminal: Array.isArray(o.terminal_slash_commands) ? o.terminal_slash_commands.filter((name: unknown): name is string => typeof name === "string") : [],
      });
    }
    if (session.turn) session.turn.awaitingInit = false;
    session.nativePermissionMode = typeof o.permissionMode === "string" ? o.permissionMode : null;
    if (typeof o.session_id === "string") session.sessionId = o.session_id;
    // The turn the CLI starts for a steered message it could not
    // fold (see `result`): the held result now waits for this one's
    // — bounded, so a continuation that announces itself and then
    // never speaks cannot keep the turn's pass open indefinitely.
    const held = session.turn;
    if (held?.continuationGrace) {
      clearTimeout(held.continuationGrace);
      held.continuationGrace = null;
      if (held.continuationSilence) clearTimeout(held.continuationSilence);
      held.continuationSilence = setTimeout(() => {
        if (session.turn !== held || held.settled || !held.deferred) return;
        // A Stop or a close settles the turn in finalizeClose.
        if (held.stopRequested || session.closing) return;
        held.continuationSilence = null;
        // #5910: a post-compaction continuation that went silent must not
        // settle the held empty ok result as a finished turn.
        if (held.sawCompaction && !held.answeredAfterCompact) {
          emit({
            ...base(threadId, held.turnId),
            type: "runtime.error",
            message: compactContinueStoppedMessage("Claude"),
          });
          settleResult({ ...held.deferred, ok: false, stopReason: "compact_no_response" });
          return;
        }
        emit({
          ...base(threadId, held.turnId),
          type: "runtime.error",
          message: "Claude began a steered message but went silent; the turn was closed.",
        });
        settleResult(held.deferred);
      }, STEERED_CONTINUATION_SILENCE_MS * steerSilenceScale());
      held.continuationSilence.unref?.();
    }
    emit({ ...base(threadId, currentTurnId()), type: "session.started", sessionId: o.session_id, model: o.model, ...(retry.rebuilt ? { rebuilt: true } : {}) });
    // the person reads what did not carry over; announced once: a
    // steered continuation's own init re-reports the same session,
    // which is no new rebuild. A session started because the last
    // one filled up says so instead.
    if (retry.renewed) emit({ ...base(threadId, currentTurnId()), type: "runtime.notice", message: contextRenewedNotice("Claude Code"), contextRenewed: true });
    else if (retry.rebuilt) emit({ ...base(threadId, currentTurnId()), type: "runtime.notice", message: rebuiltSessionNotice("Claude Code") });
    retry.rebuilt = false;
    retry.renewed = false;
  } else if (o.subtype === "compact_boundary") {
    // The CLI compacted its own session. Nothing reaches the chat
    // (the harness hides compactions); what the summary may have
    // dropped is the volatile half of the prompt (memory, roster)
    // that rode an earlier turn, so the next turn delivers it again.
    // #5910: a settle of "No response requested." right after this is
    // not a finished turn — hold streamed text until the full assistant
    // message proves it is a real reply, then continue or fail visibly.
    session.volatile = COMPACTED_VOLATILE;
    session.volatileSections = undefined;
    // A compaction the person asked for (their own /compact, trigger
    // "manual") normally ends with no text: that turn is finished as is.
    const askedFor = o.compact_metadata?.trigger === "manual" || Boolean(session.turn?.input.harnessCommand);
    if (session.turn && !askedFor) {
      session.turn.sawCompaction = true;
      session.turn.holdTextDeltas = true;
      session.turn.answeredAfterCompact = false;
    }
  } else if (o.subtype === "thinking_tokens") {
    emit({ ...base(threadId, currentTurnId()), type: "item.updated", itemType: "reasoning", tokens: o.estimated_tokens });
  }
  break;
case "stream_event": {
  // subagent narration is dropped — N parallel Tasks would
  // interleave their prose into one bubble (upstream-verified bug)
  if (o.parent_tool_use_id) break;
  const ev = o.event ?? {};
  if (ev.type !== "content_block_delta") break;
  const d = ev.delta ?? {};
  if (d.type === "text_delta" && typeof d.text === "string" && d.text) {
    // #5910 and a recovering API-error line: held text is not spoken.
    const delta = session.turn ? claudeTextDelta(session.turn, d.text, Date.now()) : d.text;
    if (delta === null) break;
    emit({ ...base(threadId, currentTurnId()), type: "content.delta", streamKind: "assistant_text", delta });
  } else if (d.type === "thinking_delta" && typeof d.thinking === "string" && d.thinking) {
    if (session.turn?.latency) session.turn.latency.firstActivityAt ??= Date.now();
    emit({ ...base(threadId, currentTurnId()), type: "content.delta", streamKind: "reasoning_text", delta: d.thinking });
  }
  break;
}
case "assistant": {
  const msg = o.message ?? {};
  if (o.parent_tool_use_id) { recordToolCalls(ctx, o); break; }
  const text = firstText(msg.content);
  if (session.turn) session.turn.apiErrorHold = undefined;
  // An unauthenticated turn comes back as an api-error frame whose
  // only content is the CLI's own "run /login" instruction — a
  // command this app has no terminal to run, so relaying it as a
  // reply strands the user. Every other engine reports this as a
  // setup error; that is what routes them to the sign-in card.
  if (claudeAuthFailure(o, text) && session.turn && decodeInjectId(session.turn.input.model)) {
    session.turn.explained = true;
    emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: claudeInjectedModelRefused(text) });
    break;
  }
  if (claudeAuthFailure(o, text)) {
    const authMessage = claudeSignInExpired(text);
    if (session.turn) {
      session.turn.authFailed = session.turn.explained = true;
      session.turn.authFailureText = authMessage;
      // #1768: a subscription turn may still recover through the
      // shared refresh flight; emit the setup error only when settle
      // decides the sign-in is truly gone.
      const mayRace = session.turn.input.access?.via === "subscription"
        && Boolean(session.turn.input.access.claudeConfigDir?.trim())
        && !retryState.get(threadId)?.authRaced;
      if (mayRace) session.turn.authFailureDeferred = true;
      else emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: authMessage, setup: true });
    } else {
      emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: authMessage, setup: true });
    }
    break;
  }
  // An account past its usage limit runs nothing until the window
  // reopens, on any model or version: that is what to report, not
  // the update the same refused call may also have asked for.
  if (claudeUsageLimit(o, text, Boolean(session.turn?.limit))) {
    reachLimit(o, text);
    break;
  }
  if (claudeVersionTooOld(o, text)) {
    if (session.turn) session.turn.updateRequired = session.turn.explained = true;
    emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: text, setup: true, claudeUpdate: true });
    break;
  }
  // The context filled up (compaction thrashing, a prompt past the
  // window): never the CLI's "/clear" advice in the chat. The turn
  // goes on in a fresh session once this process closes.
  if (claudeContextFull(o, text) && session.turn && !session.turn.settled && !o.parent_tool_use_id) {
    session.turn.contextFull = session.turn.explained = true;
    break;
  }
  // The CLI's own report of any other API error is one plain error row
  // in the real cause, never a reply: the model never produced it.
  if ((o.is_api_error_message === true || typeof o.error === "string") && text.trim()) {
    if (session.turn) session.turn.explained = true;
    if (!session.turn?.stopRequested) emit({ ...base(threadId, currentTurnId()), type: "runtime.error", message: claudeApiErrorMessage(o, text) });
    // Not spoken. The step and the wait are logged, never the words.
    if (session.turn?.input?.keepWarm) {
      const start = session.turn.latency?.promptAt ?? session.turn.latency?.start;
      const step = /timed?\s*out|\btimeout\b|\b504\b|\b408\b/i.test(text) ? "engine-api-timeout" : "engine-api-error";
      console.warn(voiceTimeoutQuietLine(step, start === undefined ? undefined : Date.now() - start));
    }
    break;
  }
  if (session.turn) session.turn.answered = true;
  // #5910: after a mid-turn condensation, the CLI's own "No response
  // requested." (or an empty final) is not a reply — never show it; the
  // result handler steers a continuation instead.
  const postCompactEmpty = Boolean(session.turn?.sawCompaction) && !o.parent_tool_use_id && isClaudeNoResponseText(text);
  // The last top-level message before the result decides: narration, a
  // tool call, then the sentence is still a turn that did not answer. A
  // frame with neither words nor a call (thinking only) decides nothing.
  if (session.turn?.sawCompaction && !o.parent_tool_use_id) {
    session.turn.sentenceOpening = undefined;
    const calls = Array.isArray(msg.content) && msg.content.some((b: any) => b?.type === "tool_use");
    if (text.trim() || calls) session.turn.answeredAfterCompact = !postCompactEmpty;
  }
  if (postCompactEmpty) {
    if (session.turn) session.turn.sawStreamDelta = false;
  } else if (text.trim()) {
    if (session.turn) {
      // held deltas are re-armed only by a compact_boundary or a continuation
      session.turn.holdTextDeltas = false;
      if (!o.parent_tool_use_id) {
        session.turn.lastText = text.slice(-2_000);
        const at = Date.now();
        const latency = session.turn.latency;
        if (latency) {
          latency.firstActivityAt ??= at;
          latency.firstTextAt ??= at;
        }
      }
    }
    // fallback delta for CLIs/paths that never streamed the block
    if (!session.turn?.sawStreamDelta) emit({ ...base(threadId, currentTurnId()), type: "content.delta", streamKind: "assistant_text", delta: text });
    if (session.turn) session.turn.sawStreamDelta = false;
    emit({ ...base(threadId, currentTurnId()), type: "item.completed", itemType: "assistant_text", text });
  }
  recordToolCalls(ctx, o);
  if (msg.usage) {
    emit({
      ...base(threadId, currentTurnId()),
      type: "thread.token-usage.updated",
      input: (msg.usage.input_tokens || 0) + (msg.usage.cache_read_input_tokens || 0),
      output: msg.usage.output_tokens || 0,
      ...(typeof msg.usage.cache_read_input_tokens === "number"
        ? { cachedInput: msg.usage.cache_read_input_tokens }
        : {}),
      // one assistant message = one model call, and its prompt is
      // everything in the window: fresh text, cache reads and writes
      contextTokens: (msg.usage.input_tokens || 0) + (msg.usage.cache_read_input_tokens || 0) + (msg.usage.cache_creation_input_tokens || 0),
      // #4417: the size the turn runs at, for the usage card
      ...(session.turn?.input.contextWindow ? { contextWindow: session.turn.input.contextWindow } : {}),
    });
  }
  break;
}
case "user": {
  // --replay-user-messages: a model call took this stdin message in.
  // A steer echoed before its turn's `result` was folded into it.
  if (o.parent_tool_use_id && o.isReplay) break;
  if (o.isReplay === true) {
    // a steer's words were taken in: the harness counts them received
    // (the turn's own prompt is echoed too, and is not a steer)
    if (typeof o.uuid === "string" && session.turn?.pendingSteers.delete(o.uuid)) {
      emit({ ...base(threadId, currentTurnId()), type: "steer.received", steerId: o.uuid });
    }
    break;
  }
  for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
    if (b.type === "tool_result") {
      const toolName = typeof b.tool_use_id === "string" ? session.toolNames.get(b.tool_use_id) : undefined;
      const toolInput = typeof b.tool_use_id === "string" ? session.toolInputs?.get(b.tool_use_id) : undefined;
      if (typeof b.tool_use_id === "string") session.toolInputs?.delete(b.tool_use_id);
      const step = session.turn?.steps?.find((entry) => entry.id === b.tool_use_id);
      // a failed call's own words, not its content envelope (shared/tool-failure-text.ts)
      // 2026-11-05: a failure whose content block is empty may still carry
      // its words in the message's own `tool_use_result` (Claude Code puts
      // a native tool's structured error there); with none at all, the card
      // says what is known instead of "returned no error message".
      // #1943: a 403 on another mailbox is the retry sentence, not Graph's
      // own text. The owner's /me keeps whatever the vendor said.
      const vendorDenied = b.is_error
        ? foreignMailboxAccessDenied(toolName, toolInput, b.content) ?? foreignMailboxAccessDenied(toolName, toolInput, o.tool_use_result ?? o.toolUseResult)
        : null;
      const preview = vendorDenied
        ?? (b.is_error
          ? toolFailurePreview(b.content) ?? toolFailurePreview(o.tool_use_result ?? o.toolUseResult) ?? emptyFailureNote(toolName)
          : toolDetailPreview(b.content));
      if (step) {
        step.ok = !b.is_error;
        if (!isPhoneToolCallName(toolName)) step.output = preview?.slice(0, 400);
      }
      emit({
        ...base(threadId, currentTurnId()), type: "item.completed", itemType: "tool", itemId: b.tool_use_id, ok: !b.is_error,
        // a phone's answer reaches the model, never the event log or the chat (phone_tool)
        output: isPhoneToolCallName(toolName) ? PHONE_TOOL_OUTPUT_NOT_KEPT : preview,
        ...(b.is_error ? {} : cwToolResult(toolName, b.content)),
      });
      if (o.parent_tool_use_id) continue;
      const owner = session.turn?.input?.botId;
      if (owner && !b.is_error && !isPhoneToolCallName(toolName)) {
        const result = saveLongResult(workspaceDir(owner), b.content, toolName);
        if (result) emit({ ...base(threadId, currentTurnId()), type: "item.completed", itemType: "assistant_text", text: result.text });
      }
      // photos a phone sent go to the model only, never into the chat (phone_tool)
      for (const img of isPhoneToolCallName(toolName) ? [] : extractMcpImages(b.content)) {
        emit({ ...base(threadId, currentTurnId()), type: "item.completed", itemType: "assistant_image", data: img.data, fromTool: true });
      }
      // 2026-11-05: an artifact of another claude.ai account. The CLI's
      // "who made this" consent never reaches the permission tool, so the
      // call fails; the card names the engine's account and offers a copy
      // the bot owns, or reconnecting the account.
      if (b.is_error && isArtifactFamilyTool(toolName) && typeof b.tool_use_id === "string") {
        const words = `${typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "")} ${typeof (o.tool_use_result ?? o.toolUseResult) === "string" ? o.tool_use_result ?? o.toolUseResult : ""}`;
        const url = session.artifactUrls?.get(b.tool_use_id);
        if (url && isArtifactConsentRefusal(words)) {
          const account = claudeAccountEmail(session.configDir);
          emit({
            ...base(threadId, currentTurnId()),
            type: "item.completed",
            itemType: "assistant_text",
            text: formatArtifactConsentFence({ url, ...(account ? { account } : {}) }),
          });
        }
      }
      if (typeof b.tool_use_id === "string") session.artifactUrls?.delete(b.tool_use_id);
      if (!b.is_error && isArtifactTool(toolName)) {
        // the structured result first (Claude Code's tool_use_result object),
        // then a JSON tool_result from an older CLI
        const page = parseArtifactPublish(o.tool_use_result ?? o.toolUseResult) ?? parseArtifactPublish(b.content);
        if (page) {
          if (page.url) noteArtifactPublished({ url: page.url, title: page.title, ...(page.owned !== undefined ? { owned: page.owned } : {}), ...(session.turn?.input?.botId ? { botId: session.turn.input.botId } : {}), threadId });
          const html = page.path ? readArtifactHtml(page.path) : undefined;
          emit({
            ...base(threadId, currentTurnId()),
            type: "item.completed",
            itemType: "assistant_text",
            text: formatArtifactFence({ ...page, path: undefined, ...(html ? { html } : {}) }),
          });
        }
      }
    }
  }
  break;
}
case "rate_limit_event":
  // the account's usage window as the API's last response left it;
  // read only when the turn fails (claudeUsageLimit, `result`)
  if (session.turn) session.turn.limit = claudeLimitRefusal(o.rate_limit_info);
  // #5014: and the account meter's reading of that window (the account strategy)
  if (o.rate_limit_info && typeof o.rate_limit_info === "object") {
    const info = o.rate_limit_info as Record<string, unknown>;
    emit({
      ...base(threadId, currentTurnId()),
      type: "account.rate-limit",
      info: {
        ...(typeof info.status === "string" ? { status: info.status } : {}),
        ...(typeof info.rateLimitType === "string" ? { rateLimitType: info.rateLimitType } : {}),
        ...(typeof info.resetsAt === "number" ? { resetsAt: info.resetsAt } : {}),
        ...(typeof info.utilization === "number" ? { utilization: info.utilization } : {}),
      },
    });
  }
  break;
case "tool_progress":
  // Claude Code 2.1.306 sends one every 30 s while a tool runs:
  // proof the turn is alive, so the stall watchdog keeps waiting.
  emit({ ...base(threadId, currentTurnId()), type: "item.updated", itemType: "tool" });
  break;

    default:
      break;
  }
}


function recordToolCalls(ctx: ClaudeTurnCtx, o: any) {
  const { session, threadId, currentTurnId, emit, base, cwd } = ctx;
  const msg = o.message ?? {};
  for (const b of Array.isArray(msg.content) ? msg.content : []) {
    if (b.type === "tool_use") {
      if (session.turn?.latency && !o.parent_tool_use_id) {
        session.turn.latency.tools += 1;
        session.turn.latency.firstActivityAt ??= Date.now();
        session.turn.latency.firstToolAt ??= Date.now();
      }
      // #1276: a call_tool on a searched server reads as the tool it runs
      const runs = typeof b.name === "string" ? searchedToolCall(b.name, b.input, session.searchedMounts) : { name: b.name, input: b.input };
      if (typeof b.id === "string" && typeof runs.name === "string") {
        session.toolNames.set(b.id, runs.name);
        (session.toolInputs ??= new Map()).set(b.id, runs.input);
      }
      // the artifact an Artifact* call names, for a wrong-account card
      if (typeof b.id === "string" && !o.parent_tool_use_id && isArtifactFamilyTool(runs.name) && runs.input && typeof runs.input === "object") {
        const url = claudeArtifactUrl(String((runs.input as { url?: unknown }).url ?? ""));
        if (url) (session.artifactUrls ??= new Map()).set(b.id, url);
      }
      if (session.turn && typeof b.id === "string" && typeof runs.name === "string" && !o.parent_tool_use_id) {
        pushRenewalStep(session.turn.steps ??= [], { id: b.id, name: runs.name, summary: commandSummary(runs.input) ?? toolDetailPreview(runs.input)?.slice(0, 200) });
      }
      emit({
        ...base(threadId, currentTurnId()),
        type: "item.started",
        itemType: "tool",
        itemId: b.id,
        title: runs.name,
        summary: commandSummary(runs.input),
        input: toolDetailPreview(runs.input, inputPreviewMax(typeof runs.name === "string" ? runs.name : undefined)),
        ...filesField(writtenFilesFromToolInput(runs.name, withAbsolutePaths(runs.name, runs.input, cwd))),
        // a sub-agent's call: nested under the Agent call that started it
        ...(typeof o.parent_tool_use_id === "string" && o.parent_tool_use_id ? { parentItemId: o.parent_tool_use_id } : {}),
      });
    }
  }
}
