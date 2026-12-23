// @ts-nocheck
/** handleItemEvents (#1388). Pure move from server/index.ts bus.subscribe. */
import { DATA_DIR } from "../config.ts";
import { saveImage } from "../attachments/attachments.ts";
import { screenPictureTool, screenSurfaceForTool, screenTouchingTool } from "../computer/screen-frame-gate.ts";
import { dropCancelledVoiceEvent } from "../voice/voice-call-duplex.ts";
import { isPhoneToolCallName, PHONE_TOOL_OUTPUT_NOT_KEPT } from "../../shared/phone-tools.ts";
import { cwToolRowWidget } from "../widgets/cw-widget-actions.ts";
import { followUpSuggestionsOf } from "../harness/special-token-filter.ts";
import { assistantTranscript } from "../../shared/client-cancel.ts";
import { mcpStepProblem } from "../../shared/mcp-failure.ts";
import { listedRoutine } from "../routines/routine-lookup.ts";

/** The settle path names the turn from the preamble (`completedTurnId`), which
 * keeps a bound coordinator turn when the completion event omits its own. */
function settledTurnId(event: { turnId?: unknown }, ctx: { completedTurnId?: unknown } | null | undefined): string | undefined {
  if (typeof ctx?.completedTurnId === "string") return ctx.completedTurnId;
  return typeof event?.turnId === "string" ? event.turnId : undefined;
}

/** The settle path's stop check (turn-completed): a clean Stop, an interrupt,
 * or the person's own stop. A provider may still report the turn as ok. */
function turnStopped(event: { threadId?: string; stopReason?: string }, host: any, turnId: string | undefined): boolean {
  const stopped = host?.stoppedTurns;
  const stoppedTurnId = typeof stopped?.get === "function" ? stopped.get(event.threadId) : undefined;
  const clientStopped = typeof stopped?.has === "function" && stopped.has(event.threadId)
    && (stoppedTurnId === undefined || turnId === undefined || stoppedTurnId === turnId);
  return event.stopReason === "interrupted" || event.stopReason === "cancelled" || clientStopped;
}

function isToolRow(row: { kind?: string; tool?: unknown }): boolean {
  return row?.kind === "tool" || (row?.kind === "activity" && Boolean(row.tool));
}

/** The last bot text that follows the turn's last tool. Progress said before
 * a tool is not a final reply. */
function finalReplyAfterLastTool(rows: readonly any[] | undefined, turnId: string | undefined): any {
  const turn = (rows ?? []).filter((row) => !turnId || row?.turnId === turnId);
  let lastTool = -1;
  for (let index = 0; index < turn.length; index += 1) {
    if (isToolRow(turn[index])) lastTool = index;
  }
  for (let index = turn.length - 1; index > lastTool; index -= 1) {
    const row = turn[index];
    if (row?.role === "bot" && row?.kind === "text") return row;
  }
  return undefined;
}

/** Follow-up drafts wait until the turn succeeds, then use only its last
 * eligible reply. Progress text before a tool is not that reply. A stopped
 * turn does not draft, even when the provider reports the turn as ok. */
export function draftEligibleFinalFollowUps(event: any, ctx: any, host: any): void {
  if (event?.type !== "turn.completed" || event.ok !== true) return;
  const turnId = settledTurnId(event, ctx);
  if (turnStopped(event, host, turnId)) return;
  const prompt = host?.turnPromptBytes?.get(event.threadId);
  const botId = prompt?.summaryFollowUpBotId;
  if (!botId || ctx?.routineRun || typeof host.draftSummaryFollowUps !== "function") return;
  const bot = ctx.bot ?? (ctx.speaker?.botId === botId ? host.store.bot(botId) : undefined);
  if (bot?.id !== botId) return;
  const read = host.store?.activePath ?? host.store?.messagesFor;
  const rows = typeof read === "function" ? read.call(host.store, event.threadId) : [];
  const final = finalReplyAfterLastTool(rows, turnId);
  if (!final || final.followUpSuggestions) return;
  const transcript = assistantTranscript(typeof final.text === "string" ? final.text : "");
  if (transcript.kind !== "text" || !transcript.text.trim()) return;
  // Consume before the asynchronous write, even if completion is repeated.
  delete prompt.summaryFollowUpBotId;
  void host.draftSummaryFollowUps(bot, event.threadId, transcript.text, final.turnId ?? turnId);
}

export function handleItemEvents(event: any, ctx: any, host: any): void {
  const {
    bot, pushMessage, pushAssistantText, routineRun, staleAssistant, liveTurnId,
  } = ctx;
  switch (event.type) {
    case "item.updated": {
      if (staleAssistant || event.itemType !== "tool" || !event.itemId || typeof event.input !== "string") break;
      const id = host.toolMessageByItem.get(`${event.threadId}:${event.itemId}`);
      if (!id) break;
      const tool = host.store.messagesFor(event.threadId).find((message) => message.id === id)?.tool;
      if (!tool || tool.input === event.input) break;
      const step = host.toolWorkingStep({ name: tool.name, input: event.input, product: tool.product }, event.threadId);
      host.store.patchMessage(event.threadId, id, {
        tool: { ...tool, input: event.input, ...(step?.detail ? { step } : {}) },
      });
      break;
    }
    case "item.completed":
      if (dropCancelledVoiceEvent(staleAssistant, event)) break;
      if (event.itemType === "assistant_text") {
        // kept so "finished" can say what it finished with, rather than
        // just that something ended. A client abort stores no reply text.
        const choices = followUpSuggestionsOf(event);
        pushAssistantText(event.text, event.turnId ?? (choices ? liveTurnId : undefined), choices);
      } else if (event.itemType === "assistant_image") {
        // #4205: a picture a tool returned to the model is what the bot read
        // (a ticket's scanned page, a screenshot it checked), not what it shows:
        // a pass over hundreds of tickets ended with hundreds of tiles. The bot
        // shows a picture with attach_file; its own generated ones stay.
        if (event.fromTool) break;
        try {
          const decoded = host.decodeGeneratedImage(event.data);
          const saved = saveImage(decoded.bytes, decoded.mime);
          const key = host.turnAttachmentKey(event.threadId, event.turnId);
          const current = host.turnAttachmentsByTurn.get(key) ?? [];
          current.push({ kind: "image", path: saved.path, mime: saved.mime });
          host.turnAttachmentsByTurn.set(key, current);
        } catch (error) {
          pushMessage({
            role: "bot",
            kind: "activity",
            tool: {
              name: `generated image could not be attached — ${error instanceof Error ? error.message : "invalid image"}`.slice(0, 160),
              ok: false
            }
          });
        }
      } else if (event.itemType === "tool" && event.itemId) {
        const itemKey = `${event.threadId}:${event.itemId}`;
        const messageId = host.toolMessageByItem.get(itemKey);
        let toolName = "tool";
        let stepDurationMs: number | undefined;
        if (messageId) {
          // the whole tool object is replaced, so carry `spoken` across —
          // dropping it here would silently un-narrate every completed tool
          const row = host.store.messagesFor(event.threadId).find((m) => m.id === messageId);
          // #3126: arguments the engine sent after the start (grok's use_tool) replace the "{}" it showed
          const lateInput = row?.tool && typeof event.input === "string" && event.input ? event.input : undefined;
          // #4394: the step a "{}" start could not name (no address yet) reads from the real arguments
          const lateStep = lateInput && !row.tool.step?.detail ? host.toolWorkingStep({ name: row.tool.name ?? "tool", input: lateInput }, event.threadId) : undefined;
          const existing = lateInput ? { ...row.tool, input: lateInput, ...(lateStep ? { step: lateStep } : {}) } : row?.tool;
          toolName = existing?.name ?? "tool";
          const widget = event.ok && event.resultText ? cwToolRowWidget(toolName, existing?.input, event.resultText, host.latestPersonText(event.threadId)) : null;
          // How long the call ran, for the step row's quiet duration.
          const durationMs = row ? Math.max(0, Date.now() - row.at) : undefined;
          stepDurationMs = durationMs;
          // what a phone answered goes to the turn, never into the transcript
          const output = isPhoneToolCallName(toolName) ? PHONE_TOOL_OUTPUT_NOT_KEPT : event.output;
          // port of upstream: a failed step on one of the person's MCP servers says which server and why
          const mcpProblem = mcpStepProblem(toolName, event.ok, typeof event.output === "string" ? event.output : undefined, host.mcpServerNames?.() ?? []);
          host.store.patchMessage(event.threadId, messageId, {
            tool: { ...existing, name: toolName, ok: event.ok, output, ...(durationMs !== undefined ? { durationMs } : {}), ...(widget ? { widget } : {}), ...(mcpProblem ? { mcpProblem } : {}) }
          });
          host.toolMessageByItem.delete(itemKey);
          // #4638: the bot's X call for an approved draft ended: the card turns posted or failed
          host.finishXPost(event.threadId, toolName, event.ok === true, typeof event.output === "string" ? event.output : event.resultText, existing?.input, ctx.speaker);
          // a "Connect Microsoft Teams" card's proof: whose turn made this call, on which bot
          host.connectorSetupProofs.record({ threadId: event.threadId, botId: bot?.id, principalId: host.connectorSetupSpeaker(event.threadId), name: toolName, input: existing?.input, ok: event.ok === true, at: Date.now() });
          // a part run on another engine (run_with_engine) proves the card of the conversation it came from
          // #2749: a connector whose sign-in expired posts its Connect card, said plainly
          if (event.ok !== true) host.noteConnectorReauth?.(event.threadId, toolName, typeof event.output === "string" ? event.output : event.resultText);
          const relayParent = host.relayParentThreads.get(event.threadId);
          if (relayParent) host.connectorSetupProofs.record({ threadId: relayParent, botId: bot?.id, principalId: host.connectorSetupSpeaker(relayParent), name: toolName, input: existing?.input, ok: event.ok === true, at: Date.now() });
          const appPiece = event.resultText ? host.noteAppRead(toolName, event.resultText) : null;
          if (appPiece) {
            const kept = host.appPiecesByThread.get(event.threadId) ?? [];
            kept.push(appPiece);
            host.appPiecesByThread.set(event.threadId, kept.slice(-8));
          }
        }
        // the end of a call is the safe point a waiting message needs
        if (bot) host.safePoints.toolEnded(event.threadId, host.toolsRunning(event.threadId));
        for (const videoMsg of event.output ? host.videoMessagesFromTool(toolName, event.output, event.threadId, host.latestPersonText(event.threadId)) : []) {
          pushMessage(videoMsg);
        }
        // V9: content-free step journal (no args, no body). Fire-and-forget.
        if (bot) {
          const run = routineRun ?? (host.routines ? host.activeRoutineRunForThread(event.threadId) : null);
          const routineName = run ? listedRoutine(host.routines, run.routineId)?.name : undefined;
          host.appendStep(DATA_DIR, host.stepFromToolEvent({
            botId: bot.id,
            threadId: event.threadId,
            tool: toolName,
            ok: event.ok === true,
            output: typeof event.output === "string" ? event.output.slice(0, 400) : undefined,
            ...(run?.id ? { runId: run.id } : {}),
            ...(routineName ? { routineName } : {}),
            ...(stepDurationMs !== undefined ? { ms: stepDurationMs } : {})
          }));
        }
        // the bot just acted ON ITS SCREEN — refresh the preview now. Only
        // computer tools can change the screen, and each capture competes
        // with the agent for the boat's command endpoint, so a bot grinding
        // through file edits must not trigger one per tool. The refresh is
        // deliberately broad (a computer_exec may well have launched a
        // window); whether the turn has EARNED a settled screenshot is the
        // narrower question, and only the allow-list answers it.
        if (bot) {
          const touches = screenTouchingTool(toolName);
          const surface = screenSurfaceForTool(toolName);
          if (touches || /computer|screenshot|click|type_text|press_key|scroll|open_url|wait_for|browser_/i.test(toolName)) {
            host.pokeScreenPoller(event.threadId, touches, surface, screenPictureTool(toolName));
          }
        }
      }
      break;
    case "item.started":
      if (dropCancelledVoiceEvent(staleAssistant, event)) break;
      if (event.itemType === "tool") {
        // ask_bot's raw tool chip is redundant — the internal endpoint
        // appends a richer "Messaged @X" chip linking to the channel
        if (event.title?.endsWith("__ask_bot")) break;
        const name = event.title ?? "tool";
        // 2026-11-01: on a proactive wake, record a dry run before a write
        // goes through ordinary approval (visible on the wake's report).
        if (bot && host.proactiveWakeForThread(event.threadId)) {
          let command: string | undefined;
          if (typeof event.input === "string") {
            try {
              const parsed = JSON.parse(event.input) as { command?: unknown };
              if (typeof parsed.command === "string") command = parsed.command;
            } catch { /* input is plain text */ }
          }
          host.noteWakeDryRun(event.threadId, bot.id, name, command);
        }
        // narration is folded in here, once, so call mode can read the
        // chip aloud without re-deriving it — and so the phrase a user
        // hears and the chip they see can never drift apart
        const approved = host.autoApprovals.takePending(event.threadId, name);
        const actedAs = host.roleEvents.takePending(event.threadId, name);
        const product = host.declaredToolProduct(bot?.id, name, event.input);
        // 2026-10-29: the step the working line names, the same for every
        // engine (shared/working-step.ts); older clients ignore the field
        // #4394: per conversation, so a browser step reads on the page it is on
        const step = host.toolWorkingStep({ name, summary: event.summary, input: event.input, product: product?.product }, event.threadId);
        // 2026-11-05 (#2033): no tool.role on chat steps; the role journal keeps it
        const message = pushMessage({
          role: "bot",
          kind: "activity",
          tool: { name, spoken: host.narrateTool(name) ?? undefined, summary: event.summary, input: event.input, itemId: event.itemId ?? event.eventId, ...(event.files?.length ? { files: event.files } : {}),
            ...(approved ? { autoApproval: approved.approval, ...(approved.notice ? { ruleNotice: approved.notice } : {}) } : {}),
            ...(actedAs ? { role: actedAs } : {}),
            ...product,
            ...(step ? { step } : {}),
            ...(event.parentItemId ? { parentItemId: event.parentItemId } : {}) },
          // attributed to its turn so the digest can count it
          turnId: liveTurnId
        });
        if (event.itemId) host.toolMessageByItem.set(`${event.threadId}:${event.itemId}`, message.id);
      }
      break;
  }
}
