// A phone call that speaks with its bot's own voice (the audio bridge).
//
// The service that owns a person's phone line opens one socket here for a
// call of that person with one of their bots. The line's audio comes in as
// mu-law at 8 kHz and goes back the same way; in between it is the app's
// own call: the call bridge of an in-app call (`RealtimeCallBridge`) runs
// the turns, and the bot's own turn writes every reply, on the person's
// conversation with that bot. The bot's voice settings decide who hears and
// speaks, as they decide an in-app call:
//   - a provider this server reaches itself, the person's computer (through
//     the desktop bridge) or a declared speech server (at its address): the
//     routing of the app's voice mode (`voiceProviderRoutes`) picks the
//     bot's speech and hearing providers, behind `createLocalRealtimeSocket`;
//   - the realtime vendor (the bot's explicit choice, or Auto while that
//     vendor serves the person): its realtime voice, on the line's own order
//     of that person's credentials, with the bot's voice of that vendor.
//
// Rules:
//   - the ticket names one person: the socket acts as that person and no
//     other, on a bot that person may use (the app's own `target` check);
//   - the bot's settings decide, read here and not taken from the caller: a
//     bot on another vendor is refused without a word (`not_selected`), and
//     the line goes on as it does today;
//   - a voice that cannot be reached is a refusal before any audio
//     (`voice_unreachable`), or the end of the socket later in the call: the
//     line then answers as it does today, never with silence, and it is
//     noted once where a voice that gave way is already noted (the thread's
//     Events lens), until that voice serves again;
//   - the socket is answered in time (`ANSWER_MS`), a `ready` or a refusal:
//     a voice slow to show is refused and noted, never left to the line's
//     own wait;
//   - the line keeps its own checks: its `start` must say `checks`. Every
//     request of the person is shown to the line before it reaches the bot
//     (`request`), no audio of the line is heard while the line has not
//     answered, and a request the line keeps never reaches the bot. What
//     the line checks is its own business (a code on its keypad, a call it
//     passes to another bot); its words are said as they come;
//   - a line that says `v` 2 checks before an operation, not before every
//     sentence: the person's words are still shown to it (`about: words`,
//     it reads a call to pass from them), and so is each operation the
//     work of that request is about to run, before it runs (`about:
//     action`, with what is about to run, the request it belongs to and
//     never the person's words: call-line-check.ts). The line's answer says
//     when the person is confirmed for that whole request (`covers`), and
//     `request_done` tells the line a request's turn is over. A line that does not
//     say `v` 2 is shown the words alone and checks each one, as before:
//     never fewer checks;
//   - a request that goes to an engine which runs operations without a
//     word to this server (`operationsShown`) cannot be checked before
//     each one: its words are shown as a whole request (`about: request`)
//     and the line checks it before the bot gets it, as before;
//   - the summary of a call is written by the bot's own model when the line
//     asks for it (`summary` with the ids of the call's parts,
//     phone-call-summary.ts): the model and the person the call resolved
//     are kept here per call, and nothing of the call goes to another
//     model for it;
//   - no key leaves: this server holds the address and the key, and only
//     audio and the call's words cross the socket.
//
// The socket, after the upgrade:
//   in   {"type":"start","bot":"<bot id>","language":"fr"|"en","checks":true,"v":2}   first, once
//        or {"type":"summary","bot":"<bot id>","calls":["<callId>"],"instruction":"...","text":"..."}   first, once: answered, then the close
//        binary frames                                            mu-law 8 kHz
//        {"type":"request","id","run":true|false,"say":"...","covers":true}   the line's answer to a request
//        {"type":"say","text":"..."}                              words of the line, said as they come
//        {"type":"interrupt"} {"type":"hangup"} {"type":"ping"}
//   out  {"type":"ready","callId","provider","sampleRate":8000,"encoding":"mulaw","checks":true,"v":2}
//        or {"type":"refused","code"} then the close
//        or {"type":"summary","text":"..."} then the close
//        binary frames                                            mu-law 8 kHz
//        {"type":"request","id","text":"...","about":"words"|"request"}   a request, before it reaches the bot
//        {"type":"request","id","about":"action","kind","name","summary","request","sensitive"}   an operation, before it runs (`v` 2)
//        {"type":"request_done","request"}                        a request's turn is over (`v` 2)
//        the call bridge's own frames: clear, transcript, ended, ...
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

import { cleanVoiceModeSettings } from "../../shared/voice-mode.ts";
import { effectiveVoiceChoice, isCatalogVoiceProvider, voiceProviderLabel, type EffectiveVoiceChoice, type VoiceSttChoice, type VoiceTtsChoice } from "../../shared/voice-providers.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { personLanguageCode } from "../people/person-words.ts";
import { catalogVoiceIn } from "../tts/catalog-voice-words.ts";
import { grokVoiceFailure } from "../tts/grok.ts";
import { websocketAccept } from "../streams/ws-bridge.ts";
import { webSocketSession } from "../streams/ws-session.ts";
import { callLineAllows, holdCallLine, type CallLine } from "./call-line-check.ts";
import { createLocalRealtimeSocket, type LocalVoiceEngine } from "./local-realtime-socket.ts";
import { bytesOfPcm16, createResampler, muLawToPcm16, pcm16Of, pcm16ToMuLaw, PHONE_SAMPLE_RATE } from "./phone-audio.ts";
import { callSummary, type CallModel, type CallSummaryDeps } from "./phone-call-summary.ts";
import { maskPhoneDigits, RealtimeCallBridge, REALTIME_SAMPLE_RATE, type RealtimeBridgeDeps, type RealtimeCard, type RealtimeSocket, type RealtimeWorkResult } from "./realtime-call.ts";
import { CALL_VOICE_PATH, candidateProvider, retriesOnDefaultVoice, type VoiceKeyCandidate } from "./voice-keys.ts";
import type { VoiceModeDeps, VoiceSpeaker, VoiceTarget } from "./voice-mode-types.ts";
import { onThisKey, resolveVoiceKeys, usageModel } from "./voice-mode.ts";
import { voiceAdapter, voiceProviderRoutes, withinVoiceBudget, type VoiceCandidate } from "./voice-provider-routing.ts";

export { CALL_VOICE_PATH };
/** How long a ticket opens the socket: the time to hand it over, no more. */
export const CALL_VOICE_TICKET_MS = 120_000;
/** The first frame and the first audio of the greeting must come this soon. */
const START_MS = 3_000;
const FIRST_AUDIO_MS = 5_000;
/** The line is answered within this of its `start`, a `ready` or a refusal:
 * under the wait of the service that owns the line, so a voice slow to show
 * is refused and noted here, never guessed there from a silence. */
export const ANSWER_MS = 7_000;
/** The longest the line is waited on for one request: the time to type a
 * code on a keypad, and no call held past it. */
const CHECK_MS = 120_000;
/** The call stays the thread's live call while it lasts (the app's own beat). */
const HEARTBEAT_MS = 4 * 60_000;
/** The calls whose resolved model and person are kept for their summary. */
const CARRIED_MAX = 500;

/** A short session of the person, for the app's own checks and sends. */
export interface PersonAuth {
  auth: RequestAuth;
  release(): void;
}

/** What a line says it does, and is told back: 2, it checks before an
 * operation only and asks this server for the call's summary. */
export const CALL_VOICE_V = 2;

export interface PhoneCallVoiceDeps extends CallSummaryDeps {
  voice: VoiceModeDeps;
  speakerOf(principalId: string): VoiceSpeaker;
  /** Acts as that person, as the app does for them; null when they cannot act here. */
  personAuth(principalId: string): PersonAuth | null;
  /** Whether every operation a turn of that bot runs on this conversation
   * reaches this server before it runs (its engine and its level). Absent
   * or false: each request is checked whole by the line, as before. */
  operationsShown?(botId: string, threadId: string): boolean;
  /** The engine and model that bot's turns run on in this conversation. */
  callModel?(botId: string, threadId: string): CallModel | undefined;
  now?: () => number;
  /** Tests: the waits, shortened. */
  startMs?: number;
  firstAudioMs?: number;
  answerMs?: number;
  checkMs?: number;
}

export interface CallVoiceOffer {
  path: string;
  ticket: string;
  expires_in: number;
}

/** The first words of the call, in the call's language; in both, French
 * first as the line's own voice does, when nothing says which. */
function greeting(botName: string, language: string | undefined): string {
  const code = language?.toLowerCase() ?? "";
  if (code.startsWith("fr")) return `Bonjour, ici ${botName}. Je t’écoute.`;
  if (code.startsWith("en")) return `Hi, this is ${botName}. I’m listening.`;
  return `Bonjour, ici ${botName}. Hi, this is ${botName}.`;
}

/** Who hears and speaks one call, from its bot's own settings. */
type CallVoice =
  | { refused: "not_selected" }
  /** `label` left out: nothing to note (the line's own vendor did not answer) */
  | { refused: "voice_unreachable"; provider: string; label?: string; words?: string }
  /** a provider this server reaches itself */
  | { engine: LocalVoiceEngine; provider: string; label: string; language?: string }
  /** the realtime vendor, on that person's credentials in the line's order;
   * `backup`: the voice the bot's settings name next when none of them opens (D-20261215-007) */
  | { keys: VoiceKeyCandidate[]; voice?: string; provider: "xai"; language?: string; backup?: () => Promise<CallVoice> };

export function createPhoneCallVoice(deps: PhoneCallVoiceDeps) {
  const now = deps.now ?? Date.now;
  const secret = randomBytes(32);
  /** The voices a person was already told gave way: said once per state. */
  const told = new Set<string>();
  const carried = carriedCalls();
  const log = (line: string) => (deps.voice.log ?? console.warn)(line);

  const sign = (payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

  /** A ticket for that person's line, whenever they can act here. What a
   * call of theirs speaks with is decided at the socket, from its bot's
   * settings at that moment: the offer never guesses it from what answered
   * a moment earlier (a computer asleep, a server slow to list), so a voice
   * that does not answer is refused there and noted, not skipped here. */
  function offer(principalId: string): CallVoiceOffer | undefined {
    if (!deps.voice.realtime || deps.speakerOf(principalId).disabled) return undefined;
    const payload = Buffer.from(JSON.stringify({ p: principalId, e: now() + CALL_VOICE_TICKET_MS })).toString("base64url");
    return { path: CALL_VOICE_PATH, ticket: `${payload}.${sign(payload)}`, expires_in: Math.floor(CALL_VOICE_TICKET_MS / 1000) };
  }

  /** The person a ticket names, or null: forged, cut, or past its time. */
  function personOf(ticket: string): string | null {
    const [payload, mac, ...rest] = ticket.split(".");
    if (!payload || !mac || rest.length) return null;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { p?: unknown; e?: unknown };
      return typeof claims.p === "string" && claims.p && typeof claims.e === "number" && claims.e > now() ? claims.p : null;
    } catch {
      return null;
    }
  }

  /** The voice the bot's settings name did not show in time: refused, and
   * noted when it is a provider this server reaches itself. */
  function slowVoice(speaker: VoiceSpeaker, target: VoiceTarget): CallVoice {
    const provider = effectiveVoiceChoice(cleanVoiceModeSettings(parsed(deps.voice.preference?.(speaker))), target.botId).tts;
    return { refused: "voice_unreachable", provider, ...(isCatalogVoiceProvider(provider) ? { label: voiceProviderLabel(provider) } : {}) };
  }

  /** The bot's own speech and hearing, from the app's voice routing: its
   * primary voice, then the backup its settings name (D-20261215-007). */
  async function engineFor(speaker: VoiceSpeaker, target: VoiceTarget, language: string | undefined): Promise<CallVoice> {
    const settings = cleanVoiceModeSettings(parsed(deps.voice.preference?.(speaker)));
    const choice = effectiveVoiceChoice(settings, target.botId);
    const spoken = language ?? target.language ?? (settings.language !== "auto" ? settings.language : undefined);
    const made = await voiceOf(speaker, target, choice, spoken, choice.tts);
    const backup = choice.ttsBackup;
    if (!backup) return made;
    const next = () => voiceOf(speaker, target, choice, spoken, backup);
    if ("keys" in made) return { ...made, backup: next };
    if (!("refused" in made)) return made;
    // the primary cannot take the call: the backup does, else the refusal that says the most
    const other = await next();
    return "refused" in other && other.refused === "not_selected" ? made : other;
  }

  /** One provider's voice for the call. */
  async function voiceOf(speaker: VoiceSpeaker, target: VoiceTarget, choice: EffectiveVoiceChoice, spoken: string | undefined, provider: VoiceTtsChoice): Promise<CallVoice> {
    if (provider === "auto" || provider === "xai") {
      // The vendor that speaks on the line today (the app's call on Auto):
      // its realtime voice hears and speaks, on the line's own order of that
      // person's credentials, and the bot's own turn writes every reply. At
      // the spending cap it is not taken here: the line goes on as today.
      const own = await resolveVoiceKeys(deps.voice, speaker, undefined, { phoneLine: true });
      let keys = own.ok ? own.keys.filter((candidate) => candidateProvider(candidate) === "xai") : [];
      try { deps.voice.assertWithinBudget?.(); } catch { keys = []; }
      if (keys.length) return { keys, provider: "xai", ...(choice.voices.xai ? { voice: choice.voices.xai } : {}), ...(spoken ? { language: spoken } : {}) };
      // Nothing of that vendor serves this person here. Auto never names a
      // computer or a server by itself (the app's own order of Auto holds
      // vendors only), so the line's own voice answers as today.
      return { refused: "not_selected" };
    }
    if (!isCatalogVoiceProvider(provider)) return { refused: "not_selected" };
    const device = { botId: target.botId, threadId: target.threadId, answers: new Map<string, Promise<boolean>>() };
    const resolved = await resolveVoiceKeys(deps.voice, speaker, target.threadId, { phoneLine: true });
    const routes = await voiceProviderRoutes(deps.voice, speaker, { tts: provider, stt: choice.stt, ...(choice.sttBackup ? { sttBackup: choice.sttBackup } : {}) }, resolved, { device });
    const affordable = (keys: VoiceCandidate[]) => {
      try { return withinVoiceBudget(deps.voice, keys); } catch { return []; }
    };
    const speech = affordable((routes.speech.serving.get(provider) ?? []).filter((candidate) => voiceAdapter(deps.voice, candidate)?.synthesizeStream));
    const canHear = (candidate: VoiceCandidate) => Boolean(voiceAdapter(deps.voice, candidate)?.transcribe);
    const hearing = routes.sttKeys.filter((candidate) => canHear(candidate)
      && (!isCatalogVoiceProvider(choice.stt) || candidateProvider(candidate) === choice.stt || candidateProvider(candidate) === choice.sttBackup));
    // Auto can reach the cap mid-call. Keep the computer behind the metered route.
    if (choice.stt === "auto" && (!hearing.length || provider === "computer")) {
      const own = await voiceProviderRoutes(deps.voice, speaker, { tts: provider, stt: provider as VoiceSttChoice }, resolved, { device });
      hearing.push(...own.sttKeys.filter((candidate) => candidateProvider(candidate) === provider && canHear(candidate)));
    }
    const label = speech[0]?.providerLabel ?? voiceProviderLabel(provider);
    // nothing of that provider answers for this person now: the app's own sentence for it
    if (!speech.length || !affordable(hearing).length) return { refused: "voice_unreachable", provider, label, words: catalogVoiceIn("unreachable", personLanguageCode(spoken)) };
    const voice = choice.voices[provider] || undefined;
    const usage = (candidate: VoiceCandidate, role: "tts" | "stt", input: number) => deps.voice.recordUsage({
      target, speaker, via: candidate.via, input, provider: candidateProvider(candidate),
      model: usageModel(candidateProvider(candidate), role),
      ...(candidate.payerPrincipalId ? { payerPrincipalId: candidate.payerPrincipalId } : {}),
    });
    const each = async <T>(candidates: VoiceCandidate[], attempt: (candidate: VoiceCandidate) => Promise<T>): Promise<T> => {
      let last: unknown = new Error("no source");
      for (const candidate of withinVoiceBudget(deps.voice, candidates)) {
        try { return await onThisKey(candidate, () => attempt(candidate)); } catch (error) { last = error; }
      }
      throw last;
    };
    const engine: LocalVoiceEngine = {
      speak: (text, signal) => each(speech, async (candidate) => {
        const audio = await voiceAdapter(deps.voice, candidate)!.synthesizeStream!(text, voice, candidate.key, { ...(target.speed ? { speed: target.speed } : {}), ...(spoken ? { language: spoken } : {}) }, signal);
        usage(candidate, "tts", text.length);
        return audio;
      }),
      transcribe: (wav) => each(hearing, async (candidate) => {
        const heard = await voiceAdapter(deps.voice, candidate)!.transcribe!(wav, "audio/wav", candidate.key, spoken);
        usage(candidate, "stt", wav.byteLength);
        return heard.text;
      }),
    };
    return { engine, provider, label, ...(spoken ? { language: spoken } : {}) };
  }

  /** Noted once for one state, in the thread's Events lens: this bot's
   * voice did not serve a phone call of this person. Only what this server
   * saw: the line answers with its own voice, which this server does not see. */
  function tellOnce(key: string, threadId: string, label: string, words?: string): void {
    if (told.has(key)) return;
    told.add(key);
    deps.voice.notice?.(threadId, `Voice: a phone call was left to the phone line's own voice after ${label} (not reachable)${words ? `. ${words}` : ""}`);
  }

  /** GET CALL_VOICE_PATH: true when the ticket held and the socket was
   * taken. The call itself goes on after the answer: the upgrade's own
   * time limit covers the handshake, not the call. */
  async function open(req: IncomingMessage, res: ServerResponse, ticket: string): Promise<boolean> {
    const principalId = personOf(ticket);
    const upgrade = principalId ? deps.voice.upgrade?.(req) : undefined;
    const wsKey = req.headers["sec-websocket-key"];
    if (!principalId || !upgrade || req.headers["sec-websocket-version"] !== "13" || typeof wsKey !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(wsKey)) return false;
    const { socket } = upgrade;
    upgrade.release();
    const head = upgrade.head;
    res.detachSocket(socket as Socket);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${websocketAccept(wsKey)}\r\n\r\n`);
    void call(principalId, socket, head).catch(() => socket.destroy());
    return true;
  }

  async function call(principalId: string, socket: import("node:stream").Duplex, head: Buffer): Promise<void> {
    let bridge: RealtimeCallBridge | null = null;
    let gone = false;
    let started: ((frame: StartFrame | null) => void) | null = null;
    const first = new Promise<StartFrame | null>((resolve) => { started = resolve; });
    const up = createResampler(PHONE_SAMPLE_RATE, REALTIME_SAMPLE_RATE);
    /** The requests shown to the line and not answered yet. While there is
     * one, nothing of the line's audio is heard. */
    const asked = new Map<string, (answer: LineAnswer) => void>();
    const line = webSocketSession(socket, {
      onBinary: (data) => { if (!asked.size) bridge?.audio(bytesOfPcm16(up(muLawToPcm16(new Uint8Array(data))))); },
      onText: (text) => {
        if (started) {
          const settle = started;
          started = null;
          settle(startFrame(text));
          return;
        }
        const frame = lineFrame(text);
        if (frame?.type === "request") asked.get(frame.id)?.(frame);
        else if (frame?.type === "say") bridge?.say(frame.text);
        else bridge?.pageMessage(text);
      },
      onClose: () => { gone = true; started?.(null); for (const settle of asked.values()) settle({ run: false }); bridge?.end("page"); },
    });
    /** One request at a time, in the order heard: the line has one keypad. */
    let turn: Promise<unknown> = Promise.resolve();
    const ask = (shown: Record<string, unknown>, signal: AbortSignal): Promise<LineAnswer> => {
      const answer = turn.then(() => new Promise<LineAnswer>((resolve) => {
        if (gone || signal.aborted) { resolve({ run: false }); return; }
        const id = randomUUID();
        const settle = (given: LineAnswer) => {
          if (!asked.delete(id)) return;
          clearTimeout(timer);
          signal.removeEventListener("abort", ended);
          resolve(given);
        };
        const ended = () => settle({ run: false });
        // a line that never answers keeps the request: it is not run unchecked
        const timer = setTimeout(ended, deps.checkMs ?? CHECK_MS);
        timer.unref();
        signal.addEventListener("abort", ended, { once: true });
        asked.set(id, settle);
        line.sendText(JSON.stringify({ type: "request", id, ...shown }));
      }));
      turn = answer;
      return answer;
    };
    /** The call is over: nothing waits on the line past it. */
    const over = new AbortController();
    if (head.length) socket.unshift(head);
    const refuse = (code: string) => {
      log(`[call-voice] refused (${code})`);
      line.sendText(JSON.stringify({ type: "refused", code }));
      line.close(4000);
    };
    const timer = setTimeout(() => started?.(null), deps.startMs ?? START_MS);
    const start = await first;
    clearTimeout(timer);
    if (gone) return;
    const deadline = Date.now() + (deps.answerMs ?? ANSWER_MS);
    const checks = start?.checks === true;
    const botId = typeof start?.bot === "string" ? start.bot : "";
    const speaker = deps.speakerOf(principalId);
    const person = speaker.disabled ? null : deps.personAuth(principalId);
    if (start?.type === "summary") {
      // the call is over: its summary, by the model its bot's turns ran on, for the person who was on it
      const kept = carried.of(start.calls, principalId, botId);
      let allowed = false;
      try { allowed = Boolean(botId && person && !("status" in deps.voice.target(person.auth, botId, kept?.threadId))); } finally { person?.release(); }
      const written = allowed && kept ? await callSummary(deps, { botId, threadId: kept.threadId, speaker, ...(kept.model ? { model: kept.model } : {}) }, start) : null;
      if (written) { line.sendText(JSON.stringify({ type: "summary", text: written })); line.close(1000); } else refuse(allowed ? "no_summary" : "no_such_bot");
      return;
    }
    if (!botId || !checks) { person?.release(); refuse("invalid_start"); return; }
    if (!person || !deps.voice.realtime) { person?.release(); refuse("person_unavailable"); return; }
    /** The line checks before an operation only: it is shown each one, and the words are talk to it. */
    const beforeOperation = typeof start?.v === "number" && start.v >= CALL_VOICE_V;
    let hold: CallLine | undefined;
    let live = false;
    try {
      const target = deps.voice.target(person.auth, botId, undefined);
      if ("status" in target) { refuse("no_such_bot"); return; }
      const language = start?.language === "fr" || start?.language === "en" ? start.language : undefined;
      /** Each wait ends with the time the line is answered in, at the latest. */
      const within = <T>(wait: Promise<T>, most = deps.firstAudioMs ?? FIRST_AUDIO_MS): Promise<T | null> => Promise.race([
        wait,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), Math.max(0, Math.min(most, deadline - Date.now()))).unref()),
      ]);
      const found = await within(engineFor(speaker, target, language), Infinity) ?? slowVoice(speaker, target);
      if (gone) return;
      if ("refused" in found) {
        if (found.refused === "voice_unreachable" && found.label) tellOnce(`${principalId}:${target.botId}:${found.provider}`, target.threadId, found.label, found.words);
        refuse(found.refused);
        return;
      }
      // the voice that takes the call: the backup's once the realtime vendor gave way (D-20261215-007)
      let made: Exclude<CallVoice, { refused: unknown }> = found;
      let state = `${principalId}:${target.botId}:${made.provider}`;
      let label = "label" in made ? made.label : "";
      const words = greeting(target.botName, made.language);
      const down = createResampler(REALTIME_SAMPLE_RATE, PHONE_SAMPLE_RATE);
      const toLine = (pcm: Uint8Array) => { const frames = pcm16ToMuLaw(down(pcm16Of(pcm))); if (frames.length) line.sendBinary(frames); };
      const hello = new AbortController();
      const callId = randomUUID();
      const link = deps.voice.realtime.session(target, person.auth, callId);
      let failed = false;
      let unbindBotEnd: (() => void) | undefined;
      let beat: ReturnType<typeof setInterval> | undefined;
      /** One try of the call on one voice: nothing of it reaches the line
       * until `take`, so a try that gives way leaves the line untouched. */
      const attempt = (openUpstream: () => RealtimeSocket, extra: Partial<RealtimeBridgeDeps> = {}) => {
        const held: Array<Record<string, unknown>> = [];
        let on = false;
        const tried = new RealtimeCallBridge({
          callId,
          openUpstream,
          sendText: (frame) => {
            if (!on) { held.push(frame); return; }
            // the person spoke over the greeting: it stops like any other sentence
            if (frame.type === "clear") hello.abort();
            line.sendText(JSON.stringify(frame));
          },
          sendBinary: (pcm) => { if (on) toLine(pcm); },
          closePage: (code) => { if (on) line.close(code); },
          work: (request, signal) => link.work(request, signal).then(settled),
          respond: link.respond,
          onEnd: () => {
            if (!on) return;
            hello.abort();
            over.abort();
            hold?.letGo();
            clearInterval(beat);
            unbindBotEnd?.();
            deps.voice.callSession?.end(target, callId, person.auth);
            // the voice gave way during the call: the line goes on as today, and the person is told once
            if (failed) tellOnce(state, target.threadId, label);
            person.release();
          },
          ...(made.language ? { language: made.language } : {}),
          check: async (request, signal) => {
            if (!beforeOperation) return ask({ text: request }, signal);
            // an engine that runs operations unseen: the line checks the whole request, as before
            const shown = deps.operationsShown?.(target.botId, target.threadId) === true;
            const answer = await ask({ text: request, about: shown ? "words" : "request" }, signal);
            hold?.words(!shown && answer.run);
            return answer;
          },
          // the yes to a card lets an operation of that request run: the line's words are said by the hold itself
          ...(beforeOperation ? { checkCard: async (card: RealtimeCard) => ({ run: await callLineAllows({ callId, request: (card.request ?? card.requestId).slice(0, 80) }, card.call ?? { summary: card.prompt }) }) } : {}),
          log,
          now,
          ...extra,
        });
        return { bridge: tried, take: () => { on = true; return held.splice(0); } };
      };
      /** A request's turn is over: the line is told, so nothing it confirmed for it covers what comes later. */
      const settled = (result: RealtimeWorkResult): RealtimeWorkResult => {
        if (result.kind === "card") return { ...result, next: () => result.next().then(settled) };
        if (beforeOperation && result.request && !gone) line.sendText(JSON.stringify({ type: "request_done", request: result.request.slice(0, 80) }));
        return result;
      };
      // set by onEngine as well: declared wide so the flow below reads what it set
      let taken = null as ReturnType<typeof attempt> | null;
      let greeted = null as { reader: ReadableStreamDefaultReader<Uint8Array>; head: { done: boolean; value?: Uint8Array }; resample: (input: Int16Array) => Int16Array } | null;
      /** A provider this server reaches itself takes the call: true when it
       * did, false once the line was answered otherwise. */
      const onEngine = async (voice: Extract<CallVoice, { engine: LocalVoiceEngine }>): Promise<boolean> => {
        // The greeting is the proof the voice answers: its first audio comes
        // before the line is told the call is taken.
        greeted = await within((async () => {
          const audio = await voice.engine.speak(words, hello.signal);
          const reader = audio.body.getReader();
          const head = await reader.read();
          return { reader, head, resample: createResampler(audio.sampleRate, REALTIME_SAMPLE_RATE) };
        })().catch(() => null));
        // a greeting cut short lets go of the provider's stream
        hello.signal.addEventListener("abort", () => void greeted?.reader.cancel().catch(() => {}), { once: true });
        if (gone) { hello.abort(); return false; }
        const tried = greeted && !greeted.head.done && greeted.head.value?.byteLength
          ? attempt(() => createLocalRealtimeSocket(voice.engine, { onFailure: () => { failed = true; } }))
          : null;
        tried?.bridge.start();
        if (!tried || !(await tried.bridge.ready) || gone) {
          hello.abort();
          tried?.bridge.end(gone ? "page" : "upstream");
          if (gone) return false;
          tellOnce(state, target.threadId, label);
          refuse("voice_unreachable");
          return false;
        }
        told.delete(state);
        taken = tried;
        return true;
      };
      if ("engine" in made) {
        if (!(await onEngine(made))) return;
      } else {
        // The realtime vendor, one credential after the other in the line's
        // order. A voice name it does not know is not the credential's
        // fault: the same credential is asked once more on its default voice.
        credentials: for (const candidate of made.keys) {
          for (const name of made.voice ? [made.voice, undefined] : [undefined]) {
            const tried = attempt(() => onThisKey(candidate, () => deps.voice.realtime!.openUpstream(candidate.key)), {
              ...(name ? { voice: name } : {}),
              usage: (seconds) => deps.voice.recordUsage({
                target, speaker, via: candidate.via, model: "grok-realtime", input: Math.round(seconds.input + seconds.output),
                ...(candidate.payerPrincipalId ? { payerPrincipalId: candidate.payerPrincipalId } : {}),
              }),
            });
            tried.bridge.start();
            const opened = await within(tried.bridge.ready);
            if (gone) { tried.bridge.end("page"); return; }
            if (opened) { taken = tried; break credentials; }
            tried.bridge.end("upstream");
            if (Date.now() >= deadline) break credentials;
            if (!(name && retriesOnDefaultVoice(grokVoiceFailure(tried.bridge.lastError ?? ""), name))) break;
          }
        }
        // D-20261215-007: none took the call, the backup the bot's settings name does
        const next = !taken && made.backup && !gone ? await within(made.backup()) : null;
        if (gone) return;
        if (next && "engine" in next) {
          made = next;
          state = `${principalId}:${target.botId}:${next.provider}`;
          label = next.label;
          if (!(await onEngine(next))) return;
        } else if (next && "refused" in next && next.refused === "voice_unreachable" && next.label) {
          tellOnce(`${principalId}:${target.botId}:${next.provider}`, target.threadId, next.label, next.words);
        }
      }
      // none took the call: the line's own realtime voice answers as today, on its own order
      if (!taken) { refuse("voice_unreachable"); return; }
      const voiced = taken.bridge;
      live = true;
      const early = taken.take();
      bridge = voiced;
      unbindBotEnd = link.onBotEnd?.(() => voiced.finishByBot());
      // the operations of the work this call's requests start wait on the line first
      if (beforeOperation) hold = holdCallLine(callId, target.threadId, async (operation) => {
        const answer = await ask({ about: "action", ...operation }, over.signal);
        if (answer.say) voiced.say(answer.say);
        return { run: answer.run, covers: answer.covers === true };
      });
      const model = deps.callModel?.(target.botId, target.threadId);
      carried.keep(callId, { principalId, botId: target.botId, threadId: target.threadId, ...(model ? { model } : {}) });
      const spoken = made.language ?? "auto";
      deps.voice.callSession?.start(target, callId, spoken, person.auth);
      beat = setInterval(() => deps.voice.callSession?.start(target, callId, spoken, person.auth, true), HEARTBEAT_MS);
      beat.unref();
      log(`[call-voice] a phone call speaks with ${made.provider === "computer" ? "the person's computer" : made.provider === "xai" ? "the realtime voice, its bot's own turn writing" : "a declared server"}`);
      line.sendText(JSON.stringify({ type: "ready", callId, provider: made.provider, sampleRate: PHONE_SAMPLE_RATE, encoding: "mulaw", checks: true, ...(beforeOperation ? { v: CALL_VOICE_V } : {}) }));
      for (const frame of early) line.sendText(JSON.stringify(frame));
      if (!greeted) {
        // the realtime voice says the greeting itself, as it says every reply
        voiced.say(words);
        return;
      }
      const first = greeted;
      line.sendText(JSON.stringify({ type: "transcript", who: "bot", id: randomUUID(), text: maskPhoneDigits(words), final: true }));
      void (async () => {
        let odd: number | null = null;
        for (let part = first.head; !part.done && !hello.signal.aborted; part = await first.reader.read()) {
          if (!part.value?.byteLength) continue;
          const bytes: Uint8Array = odd === null ? part.value : Buffer.concat([Buffer.of(odd), part.value]);
          odd = bytes.byteLength % 2 ? bytes[bytes.byteLength - 1]! : null;
          toLine(bytesOfPcm16(first.resample(pcm16Of(bytes))));
        }
      })().catch(() => {});
      return;
    } catch {
      refuse("failed");
      return;
    } finally {
      if (!live) person.release();
    }
  }

  return { offer, open, personOf };
}

/** What a call this server carried resolved: who spoke, with which bot, where, and on which model. */
interface CarriedCall { principalId: string; botId: string; threadId: string; model?: CallModel }

/** The calls this server carried, by their id. A call's summary is written
 * from what is kept here and from nothing asked later. */
function carriedCalls() {
  const kept = new Map<string, CarriedCall>();
  return {
    keep(callId: string, call: CarriedCall): void {
      kept.set(callId, call);
      if (kept.size > CARRIED_MAX) kept.delete(kept.keys().next().value!);
    },
    /** Of the parts named, the last one this person had with this bot. */
    of(ids: unknown, principalId: string, botId: string): CarriedCall | undefined {
      const parts = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
      return parts.map((id) => kept.get(id)).findLast((call) => call?.principalId === principalId && call.botId === botId);
    },
  };
}

interface StartFrame { type: "start" | "summary"; bot?: unknown; language?: unknown; checks?: unknown; v?: unknown; calls?: unknown; instruction?: unknown; text?: unknown }
/** The line's answer to one request: whether the bot gets it, the line's own
 * words, and whether the person is confirmed for the whole request an
 * operation belongs to. */
interface LineAnswer { run: boolean; say?: string; covers?: boolean }
const SAY_MAX = 600;

/** The first frame of the socket, when it is a start or the ask for a call's summary. */
function startFrame(text: string): StartFrame | null {
  try {
    const frame = JSON.parse(text) as (Omit<StartFrame, "type"> & { type?: unknown }) | null;
    return frame?.type === "start" || frame?.type === "summary" ? frame as StartFrame : null;
  } catch {
    return null;
  }
}

/** A frame of the line's own, after the start: its answer to a request, or
 * words it wants said. Anything else is the call bridge's. */
function lineFrame(text: string): ({ type: "request"; id: string } & LineAnswer) | { type: "say"; text: string } | null {
  type Raw = { type?: unknown; id?: unknown; run?: unknown; say?: unknown; text?: unknown; covers?: unknown } | null;
  let frame: Raw;
  try { frame = JSON.parse(text) as Raw; } catch { return null; }
  if (frame?.type === "request" && typeof frame.id === "string") {
    const say = typeof frame.say === "string" ? frame.say.trim().slice(0, SAY_MAX) : "";
    return { type: "request", id: frame.id, run: frame.run === true, ...(say ? { say } : {}), ...(frame.run === true && frame.covers === true ? { covers: true } : {}) };
  }
  if (frame?.type === "say" && typeof frame.text === "string" && frame.text.trim()) return { type: "say", text: frame.text.trim().slice(0, SAY_MAX) };
  return null;
}

function parsed(preference: unknown): unknown {
  if (typeof preference !== "string") return preference;
  try { return JSON.parse(preference) as unknown; } catch { return null; }
}
