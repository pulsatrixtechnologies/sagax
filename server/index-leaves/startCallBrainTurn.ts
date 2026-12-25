/** startCallBrainTurn (D-20261207-027, #6841): a line said on a call, answered
 * by the person's own local model (server/voice/call-brain.ts) on any server,
 * on a bot on Auto and on a bot of a chosen model; with no local model
 * reachable, by the fast model of the conversation through the usual path.
 * Called by the send route before its usual paths; null means the route goes
 * on as before. */
import type { Message } from "../store.ts";
import type { VoiceCallMeta } from "../voice/voice-call-prompt.ts";
import { newEventId } from "../contracts.ts";
import { writtenOf, type Declared } from "../messages/written-by.ts";
import { redactSecretsInText } from "../redact.ts";
import { attachmentsInText } from "../models/model-auto.ts";
import { notePersonWrote } from "../team-work/person-note.ts";
import { callLineIsHeavy, callLineReading } from "../voice/voice-call-auto-model.ts";
import { detectCallLanguage } from "../voice/call-language-detection.ts";
import {
  CALL_BRAIN_FIRST_WORD_MS,
  CALL_BRAIN_LINE_CHARS,
  CallBrainTurns,
  callBrainEffort,
  callBrainCannotLine,
  callBrainLocalModelLine,
  callBrainRefusedConnection,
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

export interface CallBrainSend extends Declared {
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

/** With no direct endpoint, let turn admission choose from the payer's
 * available fast models (D-20261208-044). */
interface ChosenFast {
  bot: any;
  hold?: never;
}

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
  // #6841 (M-20261208-058): any server (the organization's rules of
  // autoEnginesFor apply as they do to a turn) and a bot of a chosen model,
  // which answers on its fast model when no local model is reachable.
  if (!bot || !task) return no("no such conversation");
  if (task.routineRunId || task.parallelOf || host.store.groupByThread(threadId) || host.isInternalTurn(threadId)) return no("not a person's conversation");
  // the conversation is free: no turn, no room turn, nothing waiting
  if ((host.threadBusy(botId, threadId) && !callBrainTurns.current(threadId)) || host.activeGroupTurnForBot(botId) || host.parksBehindCoordination(botId, threadId) ||
    host.hasQueuedSteeredMessages(botId, threadId) || host.isShuttingDown()) return no("the bot is working");
  if (host.cloudGuestDriven(threadId) || host.botmailConfined(threadId)) return no("a confined conversation");
  // Leave a disabled Full access request to the send route's refusal.
  if (host.IDENTITY.kind === "perspicax" && host.approvalModeFor(bot) === "full" && !host.orgFullAccessPolicy()) return no("full access disabled");
  const engines = host.autoEnginesFor(bot, input.speaker, false, undefined, true);
  // [M-20261216-004]: a model whose server refused this call's connection is
  // out of the call, and comes back only once the probe lists it loaded.
  const hold = pickCallBrain(engines, host.voiceCalls.heldBrain(threadId), host.voiceCalls.brainRefused(threadId));
  const endpoint = hold && resolveCallBrainEndpoint(hold, host.registry.get(hold.instanceId));
  if (!hold || !endpoint || endpoint.via !== "direct") {
    if (!bot.modelSelection?.instanceId || !bot.modelSelection.model) return no("no local model");
    // Let the direct route queue a second conversation at the thread limit.
    if (host.botAtThreadCapacity(botId, threadId)) return no("at capacity");
    return { bot };
  }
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
    const read = callLineReading({ bot, text, auto: (ask) => host.autoPickForTurn({ bot, threadId, speaker: input.speaker, ...ask, role: "orchestration", fallback: "orchestration" }) });
    if (read && callLineIsHeavy(undefined, read)) {
      const beside: Receipt | null = await host.startParallelTask({
        botId, threadId, text, sendId: input.sendId, sender: input.sender, trigger: input.trigger, speaker: input.speaker,
        voiceCall: input.voiceCall, besideCall: true, auth: input.auth, ...writtenOf(input), ...(input.principalId ? { principalId: input.principalId } : {}),
      }).catch(() => null);
      if (beside) return beside;
      stopCallBrainTurn(host, botId, threadId, await callBrainTurns.settle(threadId, OTHER_SEND_WAIT_MS));
      return null;
    }
    // D-20261207-030: words said while the brain still thinks are answered
    // with the line before them; words said over its answer stop it there,
    // and over a promise to look they hand that line to the usual model
    // (#6679). (the conversation stays busy: this line's answer takes over)
    const cut = callBrainTurns.cut(threadId, true);
    if (cut === "busy") {
      await callBrainTurns.settle(threadId, OTHER_SEND_WAIT_MS);
      return null;
    }
    if (!chosen.hold) {
      // If the endpoint disappeared mid-answer, release its busy state
      // before admission, including when the new turn is refused.
      stopCallBrainTurn(host, botId, threadId, cut);
      console.log(`[call-brain] ${threadId} utt=${input.voiceCall?.utteranceId}: fast fallback (no direct local model)`);
      // Admission owns the transcript and sendId. A refusal must be retryable.
      const message = await host.startTurn(botId, text, {
        threadId, sendId: input.sendId, sender: input.sender, trigger: input.trigger, speaker: input.speaker,
        voiceCall: input.voiceCall, callBrainFallback: true, ...writtenOf(input),
      });
      if (!message) throw Object.assign(new Error("Call turn was not admitted"), { status: 409 });
      return { ok: true, threadId, message };
    }
    const userMessage: Message = host.store.appendMessage(threadId, {
      role: "user", kind: "text", text,
      ...(input.sendId ? { sendId: input.sendId } : {}),
      ...(input.sender ? { sender: input.sender } : {}),
      voiceCall: input.voiceCall,
      ...writtenOf(input),
    });
    // what startTurn writes for a person's own line
    host.store.setTaskAskedAt(botId, threadId, userMessage.at);
    notePersonWrote({ botId, threadId, text, at: userMessage.at });
    if (host.store.taskByThread(botId, threadId)?.openedBy?.kind !== "agent") host.store.restoreAutoArchived(botId, threadId);
    host.clearUnattended(threadId);
    // busy, as for any turn: the call's page waits for it to end
    host.store.setTaskActivity(botId, threadId, "working");
    const flight = callBrainTurns.begin(threadId);
    void answer(host, input, chosen, userMessage, flight).catch(host.reportBackgroundError);
    return { ok: true, threadId, message: userMessage };
  };
}

async function answer(host: Host, input: CallBrainSend, chosen: Chosen, userMessage: Message, flight: CallBrainFlight): Promise<void> {
  const { botId, threadId, text } = input;
  const { bot, hold, endpoint } = chosen;
  const startedAt = Date.now();
  const engine = host.registry.get(hold.instanceId);
  const driverKind = String(engine?.driverKind ?? "local");
  const effort = callBrainEffort(bot.modelSelection?.effort);
  const language: string | undefined = input.voiceCall?.language ?? host.voiceCalls.settledLanguage(threadId);
  const request = callBrainRequest({
    bot,
    person: input.sender?.name ?? host.cfg.profile?.name,
    language,
    meta: input.voiceCall,
    rows: host.store.activePath(threadId),
    scope: {
      threadId, botId, principalId: (input.auth ? host.credentialVaultPrincipal?.(input.auth) : input.principalId) ?? "",
      senderId: userMessage.sender?.id ?? (input.auth ? host.callHistorySender(input.auth) : input.principalId),
      oneAccount: host.IDENTITY.kind !== "perspicax",
      ownsCall: (id, scope) => host.outbound?.ownsCall(id, scope) ?? false,
    },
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
    // The surface is the call itself (server/usage/usage-turn-fields.ts;
    // dropped while the productInsights flag is off).
    host.bookTurnUsage({
      botId, botName: bot.name, threadId, instanceId: hold.instanceId, driverKind, model: endpoint.model,
      input: usage?.input ?? 0, output: usage?.output ?? 0, ...(usage?.cachedInput ? { cachedInput: usage.cachedInput } : {}),
      costUsd: 0, durationMs: Date.now() - startedAt, via: "voice", trigger: input.trigger ?? { kind: "owner" },
    }, Boolean(usage));
  };
  flight.onCut = (written, overWords) => {
    keep(written);
    // #6679: the person talked over the promise to look before it ended: its
    // sentence is kept and the line is still handed to the usual model, as a
    // full hand-off is (a Stop keeps what was said and goes no further)
    if (overWords && callBrainSaid(written, true).handOff) {
      stream("end");
      void toUsualModel("lookup").catch(host.reportBackgroundError);
      return "handoff";
    }
  };
  // What streams to the page is redacted as a whole, the last word held
  // back until it ends, so a secret split across pieces never streams; a
  // redaction that changes what was already sent stops the stream (the
  // reply, redacted, still comes). As the relay of a teammate's reply does.
  // The look mark never streams, nor anything after a hand-off's sentence.
  let sent = "";
  let streaming = true;
  // the same frame every turn's text streams in: the call speaks it as it comes
  const speak = (delta: string) => host.broadcast({ kind: "runtime", event: {
    eventId: newEventId(), provider: driverKind, providerInstanceId: hold.instanceId, threadId, turnId: flight.id,
    createdAt: new Date().toISOString(), type: "content.delta", streamKind: "assistant_text", delta,
  } });
  const stream = (upTo: "word" | "end") => {
    if (!streaming) return;
    const said = callBrainSaid(flight.written, upTo === "end");
    const redacted = redactSecretsInText(said.text);
    const ready = upTo === "end" || said.complete ? redacted : redacted.slice(0, Math.max(redacted.lastIndexOf(" "), redacted.lastIndexOf("\n")) + 1);
    if (!ready.startsWith(sent)) { streaming = false; return; }
    if (ready.length <= sent.length) return;
    const delta = ready.slice(sent.length);
    sent = ready;
    speak(delta);
  };
  /** #6679: the usual model could not take the line handed to it (refused at
   * its start, or failing partway once admitted). After "I'm looking", the
   * call says so in one short line instead of nothing. */
  const cannot = () => {
    // the call's language, else the one of the sentence just said and the words it answers
    const line = callBrainCannotLine(language ?? detectCallLanguage(`${sent} ${text}`));
    speak(sent ? ` ${line}` : line);
    sent = `${sent}${sent ? " " : ""}${line}`;
    host.store.appendMessage(threadId, { role: "bot", kind: "text", text: line, requestMessageId: userMessage.id });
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
  const toUsualModel = async (reason: "unavailable" | "lookup") => {
    host.store.setTaskActivity(botId, threadId, "idle");
    // the line is said once: a refusal and a later partway failure are one
    let said = false;
    const say = () => { if (!said) { said = true; cannot(); } };
    try {
      // a turn another path started may still be ending (as a resend waits)
      for (let waited = 0; host.threadBusy(botId, threadId) && waited < GIVE_BACK_IDLE_WAIT_MS; waited += 50) {
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
      const last = host.store.activePath(threadId).findLast((row: Message) => row.role === "user" && row.kind === "text");
      // newer words started their own turn, which reads this line too
      if (last?.id !== userMessage.id || host.threadBusy(botId, threadId)) return;
      // A turn refused at its start (a usage limit, an engine the organization
      // refuses, the owner's model offline) still returns the person's
      // message; its notice comes through onDispatchError before that
      // (server/turns/start-turn-prepare-admit.ts). An admitted turn that
      // fails partway comes through the same callback after this returns
      // (#6679): the call says so then, instead of silence after "I'm looking".
      let admitting = true;
      let refused = false;
      const started = await host.startTurn(botId, text, {
        threadId, userMessage, sendId: input.sendId, sender: input.sender, trigger: input.trigger, speaker: input.speaker, voiceCall: input.voiceCall,
        // A failed local request needs the same fast pick as a missing
        // endpoint. A lookup needs the conversation's usual tools.
        callBrainFallback: reason === "unavailable",
        onDispatchError: () => {
          if (admitting) { refused = true; return; }
          // #6679: the admitted turn failed partway. Not one to answer: a
          // Stop that cancelled the person's own request, or newer words
          // that moved the conversation on.
          const rows = host.store.activePath(threadId);
          if (reason !== "lookup" || rows.find((row: Message) => row.id === userMessage.id)?.requestCancelled) return;
          if (rows.findLast((row: Message) => row.role === "user" && row.kind === "text")?.id !== userMessage.id) return;
          say();
        },
      });
      admitting = false;
      if ((!started || refused) && reason === "lookup") say();
    } catch (error) {
      console.warn(`[call-brain] ${threadId}: the bot's own model could not take the line: ${error instanceof Error ? error.message : String(error)}`);
      if (reason === "lookup") say();
    } finally {
      flight.end();
    }
  };

  /** No first word in time, or no answer: try the offered fast tier. */
  const giveBack = async (why: string) => {
    if (flight.state !== "waiting") return;
    flight.state = "fallback";
    flight.abort.abort();
    console.log(`[call-brain] ${threadId} utt=${input.voiceCall?.utteranceId ?? "?"} ${why} after ${Date.now() - startedAt}ms: the usual turn takes the line`);
    host.voiceLatency.restart(threadId);
    await toUsualModel("unavailable");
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
    await toUsualModel("lookup");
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
    if (flight.state === "waiting") {
      // [M-20261216-004]: the model server refused the connection (the call
      // started before the local model was up). The engine's words are never
      // the bot's: this call does not ask that model again on every line, it
      // says its one short line in the person's language, once, and the
      // usual model takes the line (D-20261215-007).
      if (callBrainRefusedConnection(error)) {
        host.voiceCalls.refuseBrain(threadId, hold);
        if (host.voiceCalls.claimLocalHandoffLine(threadId)) {
          const line = callBrainLocalModelLine(language ?? detectCallLanguage(`${sent} ${text}`));
          speak(line);
          sent = sent ? `${sent} ${line}` : line;
          host.store.appendMessage(threadId, { role: "bot", kind: "text", text: line, requestMessageId: userMessage.id });
        }
      }
      return void giveBack(`no answer (${error instanceof Error ? error.name : "error"})`);
    }
    // the stream broke halfway: what was said stays the answer (a hand-off's sentence goes on to the usual model)
    if (flight.state === "speaking" && callBrainSaid(flight.written, true).handOff) return void handOff().catch(host.reportBackgroundError);
    if (flight.state === "speaking") finish(flight.written);
  }
}
