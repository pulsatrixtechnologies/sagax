/** startCallBrainTurn (D-20261207-027, #6841): a line said on a call, answered
 * by the person's own local model (server/voice/call-brain.ts) on any server,
 * on a bot on Auto and on a bot of a chosen model; with no local model
 * reachable, by the fast model of the conversation through the usual path.
 * Called by the send route before its usual paths; null means the route goes
 * on as before. */
import type { AutoTier } from "../../shared/auto-model.ts";
import type { Message } from "../store.ts";
import type { VoiceCallMeta } from "../voice/voice-call-prompt.ts";
import { newEventId } from "../contracts.ts";
import { redactSecretsInText } from "../redact.ts";
import { attachmentsInText } from "../models/model-auto.ts";
import { notePersonWrote } from "../team-work/person-note.ts";
import { callLineIsHeavy, callLineReading, chosenBotModel } from "../voice/voice-call-auto-model.ts";
import {
  CALL_BRAIN_FIRST_WORD_MS,
  CALL_BRAIN_LINE_CHARS,
  CallBrainTurns,
  callBrainEffort,
  callBrainRequest,
  callBrainSaid,
  endsTheCall,
  pickCallBrain,
  resolveCallBrainEndpoint,
  streamCallBrain,
  type CallBrainEndpoint,
  type CallBrainFlight,
  type CallBrainHold,
} from "../voice/call-brain.ts";
import { cleanReplyStyle } from "../../shared/reply-style.ts";
import { isStopIntent } from "../../shared/stop-intent.ts";

export type Host = Record<string, any>;

/** The brain's answers in flight, one per conversation (a Stop cuts them:
 * server/index-leaves/stopDirectThreadByPerson.ts). */
export const callBrainTurns = new CallBrainTurns();

/** A Stop, or another send that waited long enough: the answer in flight
 * ends, and the conversation is free again (it read busy while it ran). */
export function stopCallBrainTurn(host: Host, botId: string, threadId: string, cut = callBrainTurns.cut(threadId)): void {
  if (cut === "merged" || cut === "cut") host.store.setTaskActivity(botId, threadId, "idle");
}

/** How long another send to the conversation waits for the brain's answer
 * to land (or for the usual model to take a line the brain gave back). */
const OTHER_SEND_WAIT_MS = 5_000;
/** How long a line given back waits for a turn another path is ending. */
const GIVE_BACK_IDLE_WAIT_MS = 10_000;

export interface CallBrainSend {
  botId: string;
  threadId: string;
  text: string;
  voiceCall?: VoiceCallMeta;
  replyTo?: unknown;
  sendId?: string;
  dataContext?: unknown;
  sender?: { name?: string } & Record<string, unknown>;
  trigger?: unknown;
  speaker?: unknown;
  principalId?: string;
  auth?: unknown;
}

/** What the route answers: the line's receipt, or the parallel task's. */
type Receipt = { ok: true; threadId: string; message: Message } & Record<string, unknown>;

/** The local model answers this line (its address and key resolved). */
interface Chosen {
  bot: any;
  hold: CallBrainHold;
  endpoint: CallBrainEndpoint;
}

/** D-20261208-044: no local model reachable; the bot's own fast model answers
 * the line, the model of the conversation (`chosenBotModel`). */
interface ChosenFast {
  bot: any;
  fast: { instanceId: string; model: string; tier: AutoTier };
}

/** The brain for this line, or why the route's usual paths take it.
 *
 * D-20261208-044: with no local model reachable, the fast model already
 * offered to the bot on the server answers the call: the model of the
 * conversation (`chosenBotModel`: the last turn's pick, else the one the
 * person chose for the bot), reached through the conversation's own path (the
 * line leaves the call with a receipt and goes to its usual turn, which runs
 * on that model and says it). Not a turn of its own: the call's turn of a bot
 * on Auto is another thing, and keeps one model for the call. */
function brainFor(host: Host, input: CallBrainSend): Chosen | ChosenFast | { why: string; spoken: boolean } {
  const { botId, threadId, text, voiceCall } = input;
  // a whole line said on the call (never a guess of the duplex mode, never typed)
  if (!voiceCall?.utteranceId || voiceCall.speculative) return { why: "not a spoken line", spoken: false };
  const no = (why: string) => ({ why, spoken: true });
  if (host.voiceCalls.active(threadId)?.callId !== voiceCall.callId) return no("no live call");
  // a reply, a page's data, a command or an attachment: the usual path
  if (input.replyTo || input.dataContext || text.startsWith("/") || attachmentsInText(text).attachments.length) return no("not plain words");
  if (text.length > CALL_BRAIN_LINE_CHARS) return no("a long line");
  // a stop, or the end of the call (end_call is the usual model's tool)
  if (isStopIntent(text) || endsTheCall(text)) return no("a stop or the end of the call");
  const bot = host.store.projectBotForTask(botId, threadId);
  const task = host.store.taskByThread(botId, threadId);
  // #6841 (D-20261208-058): any server (the organization's rules of
  // autoEnginesFor apply as they do to a turn) and a bot of a chosen model,
  // which answers on its fast model when no local model is reachable.
  if (!bot || !task) return no("no such conversation");
  if (task.routineRunId || task.parallelOf || host.store.groupByThread(threadId) || host.isInternalTurn(threadId)) return no("not a person's conversation");
  // the conversation is free: no turn, no room turn, nothing waiting
  if ((host.threadBusy(botId, threadId) && !callBrainTurns.current(threadId)) || host.activeGroupTurnForBot(botId) || host.parksBehindCoordination(botId, threadId) ||
    host.hasQueuedSteeredMessages(botId, threadId) || host.isShuttingDown()) return no("the bot is working");
  if (host.cloudGuestDriven(threadId) || host.botmailConfined(threadId)) return no("a confined conversation");
  const engines = host.autoEnginesFor(bot, input.speaker, false, undefined, true);
  const hold = pickCallBrain(engines, host.voiceCalls.heldBrain(threadId));
  if (!hold) {
    // D-20261208-044: the bot's own fast model answers, through the usual path
    const fast = chosenBotModel(bot, task);
    return fast ? { bot, fast } : no("no local model");
  }
  const endpoint = resolveCallBrainEndpoint(hold, host.registry.get(hold.instanceId));
  if (!endpoint) return no("its model server is not answering");
  if (endpoint.via !== "direct") return no("a model of another computer");
  host.voiceCalls.holdBrain(threadId, hold);
  return { bot, hold, endpoint };
}

export function createStartCallBrainTurn(getHost: () => Host) {
  return async function startCallBrainTurn(input: CallBrainSend): Promise<Receipt | null> {
    const host = getHost();
    const { botId, threadId, text } = input;
    const chosen = brainFor(host, input);
    if ("why" in chosen) {
      // one line per spoken line, ids only: why the call's own model did not answer it
      if (chosen.spoken) console.log(`[call-brain] ${threadId} utt=${input.voiceCall?.utteranceId}: the usual path (${chosen.why})`);
      // any other send lands after the brain's short answer
      stopCallBrainTurn(host, botId, threadId, await callBrainTurns.settle(threadId, OTHER_SEND_WAIT_MS));
      return null;
    }
    const { bot } = chosen;
    // Code, and the big or risky work Auto gives its Heavy team, start
    // beside the call on the usual model, which says it is on it
    // (server/voice/voice-call-auto-model.ts). Past the parallel limit, the
    // usual path takes the line.
    const read = callLineReading({ bot, task: host.store.taskByThread(botId, threadId), text, auto: (ask) => host.autoPickForTurn({ bot, threadId, speaker: input.speaker, ...ask, role: "orchestration", fallback: "orchestration" }) });
    // what answers this line: the local model, or the bot's own fast model
    const answerer: { instanceId: string; model: string; tier: AutoTier } = "hold" in chosen ? { ...chosen.hold, tier: "fast" } : chosen.fast;
    if (read && callLineIsHeavy(answerer, read)) {
      const beside: Receipt | null = await host.startParallelTask({
        botId, threadId, text, sendId: input.sendId, sender: input.sender, trigger: input.trigger, speaker: input.speaker,
        voiceCall: input.voiceCall, besideCall: true, auth: input.auth, ...(input.principalId ? { principalId: input.principalId } : {}),
      }).catch(() => null);
      if (beside) return beside;
      stopCallBrainTurn(host, botId, threadId, await callBrainTurns.settle(threadId, OTHER_SEND_WAIT_MS));
      return null;
    }
    // D-20261207-030: words said while the brain still thinks are answered
    // with the line before them; words said over its answer stop it there.
    // (the conversation stays busy: this line's answer takes over)
    if (callBrainTurns.cut(threadId) === "busy") {
      await callBrainTurns.settle(threadId, OTHER_SEND_WAIT_MS);
      return null;
    }
    const userMessage: Message = host.store.appendMessage(threadId, {
      role: "user", kind: "text", text,
      ...(input.sendId ? { sendId: input.sendId } : {}),
      ...(input.sender ? { sender: input.sender } : {}),
      voiceCall: input.voiceCall,
    });
    // what startTurn writes for a person's own line
    host.store.setTaskAskedAt(botId, threadId, userMessage.at);
    notePersonWrote({ botId, threadId, text, at: userMessage.at });
    if (host.store.taskByThread(botId, threadId)?.openedBy?.kind !== "agent") host.store.restoreAutoArchived(botId, threadId);
    host.clearUnattended(threadId);
    // D-20261208-044: no local model reachable. The bot's own fast model
    // answers through the usual turn, which runs on that model: the line
    // leaves the call here (a receipt, no engine start), and the turn says it.
    if (!("hold" in chosen)) {
      console.log(`[call-brain] ${threadId} utt=${input.voiceCall?.utteranceId}: no local model; the bot's own fast model (${chosen.fast.instanceId} ${chosen.fast.model}) answers through the usual turn`);
      void host.startTurn(botId, text, {
        threadId, userMessage, sendId: input.sendId, sender: input.sender, trigger: input.trigger, speaker: input.speaker, voiceCall: input.voiceCall,
      }).catch(host.reportBackgroundError);
      return { ok: true, threadId, message: userMessage };
    }
    // busy, as for any turn: the call's page waits for it to end
    host.store.setTaskActivity(botId, threadId, "working");
    const flight = callBrainTurns.begin(threadId);
    void answer(host, input, chosen, userMessage, flight).catch(host.reportBackgroundError);
    return { ok: true, threadId, message: userMessage };
  };
}

async function answer(host: Host, input: CallBrainSend, chosen: Extract<Chosen, { hold: CallBrainHold; endpoint: CallBrainEndpoint }>, userMessage: Message, flight: CallBrainFlight): Promise<void> {
  const { botId, threadId, text } = input;
  const { bot, hold, endpoint } = chosen;
  const startedAt = Date.now();
  const engine = host.registry.get(hold.instanceId);
  const driverKind = String(engine?.driverKind ?? "local");
  const effort = callBrainEffort(bot.modelSelection?.effort);
  const request = callBrainRequest({
    bot,
    person: input.sender?.name ?? host.cfg.profile?.name,
    language: input.voiceCall?.language ?? host.voiceCalls.settledLanguage(threadId),
    meta: input.voiceCall,
    rows: host.store.activePath(threadId),
  });
  host.noteBotRead(botId, threadId, [userMessage.id]);
  host.voiceLatency.mark(threadId, "dispatch", { run: { model: `${hold.label} (local, ${endpoint.via})`, contextBytes: request.bytes } });
  host.voiceLatency.mark(threadId, "engine", { warm: true });
  let sentEffort: string | undefined = effort;
  let usage: { input?: number; output?: number; cachedInput?: number } | null = null;

  /** The answer, or what a cut one said, as a reply of this line (never the
   * look mark, nor what the model wrote after a hand-off's sentence). */
  const keep = (raw: string) => {
    const said = host.dashFreeReply(cleanReplyStyle(redactSecretsInText(callBrainSaid(raw, true).text.trim())), threadId, bot).trim();
    if (said) {
      host.store.appendMessage(threadId, {
        role: "bot", kind: "text", text: said, requestMessageId: userMessage.id,
        turnRun: { instanceId: hold.instanceId, model: hold.model, ...(sentEffort ? { effort: sentEffort } : {}) },
      });
    }
    // The usual model reads the call's lines on its next turn. Nothing is
    // unread: the person is on the call.
    host.markTaskContextExternallyUpdated(bot, threadId, false);
    // A turn in the ledger, at no cost: the person's own computer ran it.
    host.bookTurnUsage({
      botId, botName: bot.name, threadId, instanceId: hold.instanceId, driverKind, model: endpoint.model,
      input: usage?.input ?? 0, output: usage?.output ?? 0, ...(usage?.cachedInput ? { cachedInput: usage.cachedInput } : {}),
      costUsd: 0, durationMs: Date.now() - startedAt, trigger: input.trigger ?? { kind: "owner" },
    }, Boolean(usage));
  };
  flight.onCut = (written) => keep(written);
  // What streams to the page is redacted as a whole, the last word held
  // back until it ends, so a secret split across pieces never streams; a
  // redaction that changes what was already sent stops the stream (the
  // reply, redacted, still comes). As the relay of a teammate's reply does.
  // The look mark never streams, nor anything after a hand-off's sentence.
  let sent = "";
  let streaming = true;
  const stream = (upTo: "word" | "end") => {
    if (!streaming) return;
    const said = callBrainSaid(flight.written, upTo === "end");
    const redacted = redactSecretsInText(said.text);
    const ready = upTo === "end" || said.complete ? redacted : redacted.slice(0, Math.max(redacted.lastIndexOf(" "), redacted.lastIndexOf("\n")) + 1);
    if (!ready.startsWith(sent)) { streaming = false; return; }
    if (ready.length <= sent.length) return;
    const delta = ready.slice(sent.length);
    sent = ready;
    // the same frame every turn's text streams in: the call speaks it as it comes
    host.broadcast({ kind: "runtime", event: {
      eventId: newEventId(), provider: driverKind, providerInstanceId: hold.instanceId, threadId, turnId: flight.id,
      createdAt: new Date().toISOString(), type: "content.delta", streamKind: "assistant_text", delta,
    } });
  };
  /** The answer is over: its reply, then the conversation free, as a turn ends. */
  const finish = (text: string) => {
    flight.state = "done";
    stream("end");
    keep(text);
    host.store.setTaskActivity(botId, threadId, "idle");
    flight.end();
  };

  /** The bot's usual model takes the line (the conversation is freed for
   * its turn, which marks it busy again). Until that turn started, another
   * line said waits for it rather than reach the brain. */
  const toUsualModel = async () => {
    host.store.setTaskActivity(botId, threadId, "idle");
    try {
      // a turn another path started may still be ending (as a resend waits)
      for (let waited = 0; host.threadBusy(botId, threadId) && waited < GIVE_BACK_IDLE_WAIT_MS; waited += 50) {
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
      const last = host.store.activePath(threadId).findLast((row: Message) => row.role === "user" && row.kind === "text");
      // newer words started their own turn, which reads this line too
      if (last?.id !== userMessage.id || host.threadBusy(botId, threadId)) return;
      await host.startTurn(botId, text, {
        threadId, userMessage, sendId: input.sendId, sender: input.sender, trigger: input.trigger, speaker: input.speaker, voiceCall: input.voiceCall,
      });
    } catch (error) {
      console.warn(`[call-brain] ${threadId}: the bot's own model could not take the line: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      flight.end();
    }
  };

  /** No first word in time, or no answer: the bot's usual model takes the line. */
  const giveBack = async (why: string) => {
    if (flight.state !== "waiting") return;
    flight.state = "fallback";
    flight.abort.abort();
    console.log(`[call-brain] ${threadId} utt=${input.voiceCall?.utteranceId ?? "?"} ${why} after ${Date.now() - startedAt}ms: the bot's own model takes the line`);
    host.voiceLatency.restart(threadId);
    await toUsualModel();
  };

  /** D-20261207-036: the answer needs the person's real data or an action.
   * Its one sentence (I'm looking) is said and kept, the model is stopped
   * there, and the bot's usual model reads the data with its tools and
   * answers the line: never a result the local model made up. */
  const handOff = async () => {
    if (flight.state !== "speaking") return;
    flight.state = "fallback";
    flight.abort.abort();
    stream("end");
    keep(flight.written);
    console.log(`[call-brain] ${threadId} utt=${input.voiceCall?.utteranceId ?? "?"} needs a lookup after ${Date.now() - startedAt}ms: the bot's own model takes the line`);
    await toUsualModel();
  };

  const timer = setTimeout(() => { void giveBack(`no first word in ${CALL_BRAIN_FIRST_WORD_MS}ms`); }, CALL_BRAIN_FIRST_WORD_MS);
  timer.unref?.();
  try {
    const result = await streamCallBrain({
      endpoint, messages: request.messages, effort, signal: flight.abort.signal,
      onText: (delta) => {
        if (flight.state === "waiting") {
          flight.state = "speaking";
          clearTimeout(timer);
          host.voiceLatency.mark(threadId, "firstToken");
        }
        if (flight.state !== "speaking") return;
        flight.written += delta;
        const said = callBrainSaid(flight.written, false);
        if (said.handOff && said.complete) return void handOff().catch(host.reportBackgroundError);
        stream("word");
      },
    });
    clearTimeout(timer);
    sentEffort = result.effort;
    usage = result.usage;
    if (flight.state === "waiting") return void giveBack("no words");
    if (flight.state !== "speaking") return;
    if (callBrainSaid(result.text || flight.written, true).handOff) {
      flight.written = result.text || flight.written;
      return void handOff().catch(host.reportBackgroundError);
    }
    finish(result.text || flight.written);
  } catch (error) {
    clearTimeout(timer);
    if (flight.state === "waiting") return void giveBack(`no answer (${error instanceof Error ? error.name : "error"})`);
    // the stream broke halfway: what was said stays the answer (a hand-off's sentence goes on to the usual model)
    if (flight.state === "speaking" && callBrainSaid(flight.written, true).handOff) return void handOff().catch(host.reportBackgroundError);
    if (flight.state === "speaking") finish(flight.written);
  }
}
