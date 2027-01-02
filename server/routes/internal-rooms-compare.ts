// POST /api/internal/compare-engines: the same request run on several engines or models at once,
// each answer in a column of one comparison card in the source conversation. Matches this path
// itself and returns PASS otherwise. Each run is the part run_with_engine makes (its own thread of
// the same bot, same person, same approval level); here they run side by side and the card shows
// each one in its real state while it runs.
import type { ModelSelection } from "../../shared/model-selection.ts";
import { COMPARISON_MAX_COLUMNS, COMPARISON_MIN_COLUMNS, comparisonTextShare, type ComparisonColumn } from "../../shared/widget-comparison.ts";
import { chooseRelayEngine, relayOpening, relayThreadLevel } from "../run-with-engine.ts";
import { CONFIDENTIAL_PEER_REFUSED } from "../threads/confidential-threads.ts";
import { lastPersonText, turnLanguage } from "../turns/turn-language.ts";
import { postComparison, settleColumn } from "../widgets/comparison.ts";
import { MAX_COMMS_DEPTH, type InternalRoomsCall } from "./internal-rooms-types.ts";
import { PASS } from "./table.ts";

/** Wall-clock time of one run, and what the engine declared it cost, once it has settled. */
async function settledMeasures(call: InternalRoomsCall, botId: string, threadId: string, startedAt: number) {
  // the turn's usage is booked by the turn's own subscriber: let it land first
  await new Promise<void>((resolve) => setImmediate(resolve));
  const cost = call.store.taskByThread(botId, threadId)?.usage?.costUsd;
  return {
    durationMs: Math.max(0, Date.now() - startedAt),
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? { costUsd: cost } : {}),
  };
}

export async function handleCompareEngines(call: InternalRoomsCall): Promise<typeof PASS | void> {
  const {
    res, path, method, json, internalCapability, readInternalBody, store, threadStarters, connectorThread, peerSpeaker,
    cloudGuestDriven, botmailConfined, relayEnginesFor, openedThreadOwner, openerFrom, noteRelayParent, isRelayPart,
    askBotAndWait, botTurnLimitLocal, approvalModeFor, registry, internalSender, cfg, mcpCallTimeoutMinutes,
  } = call;
  if (!(method === "POST" && path === "/api/internal/compare-engines")) return PASS;
  const body = await readInternalBody();
  const from = internalSender;
  const fromThreadId = internalCapability.threadId;
  const owner = connectorThread(from.id, fromThreadId);
  if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
  if (owner.group) return json(res, 409, { error: "A comparison runs from a direct conversation only." });
  if (body.depth !== undefined && (!Number.isInteger(body.depth) || body.depth !== internalCapability.depth)) {
    return json(res, 403, { error: "the recursion depth does not match this turn" });
  }
  if (isRelayPart(fromThreadId) || internalCapability.depth > MAX_COMMS_DEPTH) {
    return json(res, 409, { error: "This turn is already a part run on another engine: do this work here." });
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return json(res, 400, { error: "message is required" });
  if (message.length > 20_000) return json(res, 400, { error: "message must be at most 20000 characters" });
  const asked = [
    { engine: body.engine, model: body.model },
    ...(Array.isArray(body.also) ? body.also : []),
  ].map((entry) => {
    const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    return { engine: typeof item.engine === "string" ? item.engine : "", model: typeof item.model === "string" ? item.model.trim() : "" };
  });
  if (asked.length < COMPARISON_MIN_COLUMNS || asked.length > COMPARISON_MAX_COLUMNS || asked.some((entry) => !entry.engine.trim())) {
    return json(res, 400, { error: `A comparison needs ${COMPARISON_MIN_COLUMNS} to ${COMPARISON_MAX_COLUMNS} runs, each with an engine.` });
  }
  const threadLimit = botTurnLimitLocal(from, "threadsOpened");
  if (internalCapability.openedThreads + asked.length > threadLimit) {
    return json(res, 200, {
      applied: false, limit: true,
      message: `This comparison needs ${asked.length} threads and you may open ${threadLimit} in a turn. Compare fewer engines, or finish your turn and tell the person what is left.`,
    });
  }
  if (store.isConfidentialThread(fromThreadId)) return json(res, 403, { error: CONFIDENTIAL_PEER_REFUSED, code: "confidential_thread" });
  const speaker = peerSpeaker(from.id, fromThreadId);
  const engines = relayEnginesFor(from, speaker, cloudGuestDriven(fromThreadId) || botmailConfined(fromThreadId));
  const choices: Array<Extract<ReturnType<typeof chooseRelayEngine>, { ok: true }>> = [];
  for (const entry of asked) {
    const choice = chooseRelayEngine({ engine: entry.engine, ...(entry.model ? { model: entry.model } : {}), engines });
    if (!choice.ok) return json(res, 200, { error: choice.error });
    // two identical columns compare nothing
    const twin = choices.find((earlier) => earlier.instanceId === choice.instanceId && earlier.model === choice.model);
    if (twin) return json(res, 400, { error: `A comparison needs different engines or models: ${choice.engineLabel} (${choice.model}) is listed twice.` });
    choices.push(choice);
  }
  const title = (typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "") || message.replace(/\s+/g, " ");
  const sourceTitle = store.taskByThread(from.id, fromThreadId)?.title ?? "";
  const runs: Array<{ choice: (typeof choices)[number]; task: { threadId: string } }> = [];
  // a comparison that cannot start leaves no thread behind: the ones already opened are closed
  const closeOpened = () => {
    for (const { task } of runs) {
      threadStarters.delete(task.threadId);
      store.deleteTask(from.id, task.threadId);
      internalCapability.openedThreads -= 1;
    }
  };
  for (const choice of choices) {
    const level = relayThreadLevel({
      botLevel: approvalModeFor(from), fromDriver: registry.cliTarget(from.modelSelection.instanceId)?.driverKind, toDriver: choice.driverKind,
    });
    const selection: ModelSelection = { instanceId: choice.instanceId, model: choice.model, ...(choice.account ? { account: choice.account } : {}) };
    const task = store.createTask(from.id, `${title.slice(0, 52).trim()} (${choice.model})`.slice(0, 80), false, undefined,
      { botId: from.id, name: from.name, at: Date.now(), ...botmailConfined.setOff({ threadId: fromThreadId }) }, level, openedThreadOwner(from, fromThreadId, from), selection, false, undefined, false);
    if (!task) {
      closeOpened();
      return json(res, 500, { error: "couldn't open a thread for one of the runs" });
    }
    threadStarters.set(task.threadId, openerFrom(fromThreadId));
    noteRelayParent(task.threadId, fromThreadId);
    internalCapability.openedThreads += 1;
    runs.push({ choice, task });
  }
  const columns: ComparisonColumn[] = runs.map(({ choice, task }, index) => ({
    id: `run${index + 1}`, engine: choice.engineLabel, model: choice.model, state: "running", threadId: task.threadId,
  }));
  const french = turnLanguage(lastPersonText(store.messagesFor(fromThreadId) as never), undefined) === "fr";
  const posted = postComparison({ store, threadId: fromThreadId, prompt: message, columns, french });
  if (!posted.ok) {
    closeOpened();
    return json(res, 400, { error: posted.error });
  }
  // One wait for the longest a part may run, as run_with_engine has: a run past it stays running on its own thread.
  const waitMs = Math.max(5_000, Math.min(Number(process.env.SAGAX_RUN_WITH_ENGINE_WAIT_MS) || 300_000, mcpCallTimeoutMinutes(cfg) * 60_000 - 30_000)) * 4;
  const share = comparisonTextShare(runs.length);
  const startedAt = Date.now();
  for (const [index, { choice, task }] of runs.entries()) {
    const column = columns[index]!;
    void askBotAndWait(from.id, relayOpening({ engineLabel: choice.engineLabel, sourceTitle, message }),
      internalCapability.depth ?? 0, from.id, fromThreadId, task.threadId, { timeoutMs: waitMs, selfRelay: true, detached: true, workBudget: true })
      .then(async (outcome) => {
        const measures = await settledMeasures(call, from.id, task.threadId, startedAt);
        const ran = store.projectBotForTask(from.id, task.threadId)?.modelSelection;
        const model = ran?.model ?? choice.model;
        if (outcome.status === "reply" || outcome.status === "timeout") {
          const answer = outcome.text ?? "";
          settleColumn(store, fromThreadId, posted.messageId, column.id, {
            state: outcome.status === "reply" ? "done" : "failed", model, ...measures,
            ...(outcome.status === "reply"
              ? { text: answer.slice(0, share), ...(answer.length > share ? { truncated: true as const } : {}) }
              : { reason: "timeout", ...(answer ? { text: answer.slice(0, share) } : {}) }),
          });
        } else {
          settleColumn(store, fromThreadId, posted.messageId, column.id, {
            state: "failed", model, ...measures, reason: (outcome.text ?? "").slice(0, 400) || outcome.status,
          });
        }
      })
      .catch((error: unknown) => {
        settleColumn(store, fromThreadId, posted.messageId, column.id, {
          state: "failed", durationMs: Date.now() - startedAt, reason: (error instanceof Error ? error.message : String(error)).slice(0, 400),
        });
      });
  }
  return json(res, 200, { status: "started", messageId: posted.messageId, runs: columns.map((column) => ({ engine: column.engine, model: column.model, threadId: column.threadId })) });
}
