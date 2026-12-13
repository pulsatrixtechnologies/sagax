// A phone call that speaks with its bot's own voice (the audio bridge).
//
// The service that owns a person's phone line opens one socket here for a
// call with one of that person's bots, when the bot's voice settings name a
// provider this server reaches itself: the person's computer (through the
// desktop bridge) or a declared speech server (at its address). The line's
// audio comes in as mu-law at 8 kHz and goes back the same way; in between
// it is the app's own call: the routing of the app's voice mode
// (`voiceProviderRoutes`) picks the bot's speech and hearing providers, the
// call bridge of an in-app call (`RealtimeCallBridge`) runs the turns, and
// the bot's own turn writes every reply, on the person's conversation with
// that bot.
//
// Rules:
//   - the ticket names one person: the socket acts as that person and no
//     other, on a bot that person may use (the app's own `target` check);
//   - the bot's settings decide, read here and not taken from the caller: a
//     bot on Auto or on a vendor is refused without a word (`not_selected`),
//     and the line goes on as it does today;
//   - a voice that cannot be reached is a refusal before any audio
//     (`voice_unreachable`), or the end of the socket later in the call: the
//     line then answers as it does today, never with silence, and the person
//     is told once, where a voice that gave way is already told (the
//     thread's Events lens), until that voice serves again;
//   - no key leaves: this server holds the address and the key, and only
//     audio and the call's words cross the socket.
//
// The socket, after the upgrade:
//   in   {"type":"start","bot":"<bot id>","language":"fr"|"en"}   first, once
//        binary frames                                            mu-law 8 kHz
//        {"type":"interrupt"} {"type":"hangup"} {"type":"ping"}
//   out  {"type":"ready","callId","provider","sampleRate":8000,"encoding":"mulaw"}
//        or {"type":"refused","code"} then the close
//        binary frames                                            mu-law 8 kHz
//        the call bridge's own frames: clear, transcript, ended, ...
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

import { cleanVoiceModeSettings } from "../../shared/voice-mode.ts";
import { effectiveVoiceChoice, isCatalogVoiceProvider, type VoiceSttChoice } from "../../shared/voice-providers.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { websocketAccept } from "../streams/ws-bridge.ts";
import { webSocketSession } from "../streams/ws-session.ts";
import { createLocalRealtimeSocket, type LocalVoiceEngine } from "./local-realtime-socket.ts";
import { bytesOfPcm16, createResampler, muLawToPcm16, pcm16Of, pcm16ToMuLaw, PHONE_SAMPLE_RATE } from "./phone-audio.ts";
import { RealtimeCallBridge, REALTIME_SAMPLE_RATE } from "./realtime-call.ts";
import { CALL_VOICE_PATH, candidateProvider } from "./voice-keys.ts";
import type { VoiceModeDeps, VoiceSpeaker, VoiceTarget } from "./voice-mode-types.ts";
import { resolveVoiceKeys } from "./voice-mode.ts";
import { voiceAdapter, voiceProviderRoutes, withinVoiceBudget, type PhoneVoiceChain, type VoiceCandidate } from "./voice-provider-routing.ts";
import { providerFallbackNotice } from "./voice-timing.ts";

export { CALL_VOICE_PATH };
/** How long a ticket opens the socket: the time to hand it over, no more. */
export const CALL_VOICE_TICKET_MS = 120_000;
/** The first frame and the first audio of the greeting must come this soon. */
const START_MS = 3_000;
const FIRST_AUDIO_MS = 5_000;
/** The call stays the thread's live call while it lasts (the app's own beat). */
const HEARTBEAT_MS = 4 * 60_000;

/** A short session of the person, for the app's own checks and sends. */
export interface PersonAuth {
  auth: RequestAuth;
  release(): void;
}

export interface PhoneCallVoiceDeps {
  voice: VoiceModeDeps;
  speakerOf(principalId: string): VoiceSpeaker;
  /** Acts as that person, as the app does for them; null when they cannot act here. */
  personAuth(principalId: string): PersonAuth | null;
  now?: () => number;
  /** Tests: the waits, shortened. */
  startMs?: number;
  firstAudioMs?: number;
}

export interface CallVoiceOffer {
  path: string;
  ticket: string;
  expires_in: number;
}

function greeting(botName: string, language: string | undefined): string {
  return language?.toLowerCase().startsWith("fr") ? `Bonjour, ici ${botName}. Je t’écoute.` : `Hi, this is ${botName}. I’m listening.`;
}

export function createPhoneCallVoice(deps: PhoneCallVoiceDeps) {
  const now = deps.now ?? Date.now;
  const secret = randomBytes(32);
  /** The voices a person was already told gave way: said once per state. */
  const told = new Set<string>();
  const log = (line: string) => (deps.voice.log ?? console.warn)(line);

  const sign = (payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

  /** A ticket for that person's line, when one of their other providers is
   * one this server reaches itself; nothing otherwise. */
  function offer(principalId: string, chains: readonly PhoneVoiceChain[] | undefined): CallVoiceOffer | undefined {
    if (!deps.voice.realtime || !chains?.some((chain) => isCatalogVoiceProvider(chain.provider))) return undefined;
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

  /** The bot's own speech and hearing, from the app's voice routing. */
  async function engineFor(speaker: VoiceSpeaker, target: VoiceTarget, language: string | undefined) {
    const settings = cleanVoiceModeSettings(parsed(deps.voice.preference?.(speaker)));
    const choice = effectiveVoiceChoice(settings, target.botId);
    const provider = choice.tts;
    if (!isCatalogVoiceProvider(provider)) return { refused: "not_selected" as const };
    const device = { botId: target.botId, threadId: target.threadId, answers: new Map<string, Promise<boolean>>() };
    const resolved = await resolveVoiceKeys(deps.voice, speaker, target.threadId);
    const routes = await voiceProviderRoutes(deps.voice, speaker, { tts: provider, stt: choice.stt }, resolved, { device });
    let speech: VoiceCandidate[] = [];
    try { speech = withinVoiceBudget(deps.voice, [...(routes.speech.serving.get(provider) ?? [])]); } catch { speech = []; }
    speech = speech.filter((candidate) => voiceAdapter(deps.voice, candidate)?.synthesizeStream);
    // hearing: the bot's choice alone when it names a computer or a server
    // (the app's local call), else the route's order, else the voice's own source
    let hearing: VoiceCandidate[] = isCatalogVoiceProvider(choice.stt) ? routes.sttKeys.filter((candidate) => candidateProvider(candidate) === choice.stt) : routes.sttKeys;
    if (!hearing.length && choice.stt === "auto") {
      const own = await voiceProviderRoutes(deps.voice, speaker, { tts: provider, stt: provider as VoiceSttChoice }, resolved, { device });
      hearing = own.sttKeys.filter((candidate) => candidateProvider(candidate) === provider);
    }
    hearing = hearing.filter((candidate) => voiceAdapter(deps.voice, candidate)?.transcribe);
    const label = speech[0]?.providerLabel ?? (provider === "computer" ? "This computer" : provider);
    if (!speech.length || !hearing.length) return { refused: "voice_unreachable" as const, provider, label };
    const voice = choice.voices[provider] || undefined;
    const spoken = language ?? target.language ?? (settings.language !== "auto" ? settings.language : undefined);
    const usage = (candidate: VoiceCandidate, role: "tts" | "stt", input: number) => deps.voice.recordUsage({
      target, speaker, via: candidate.via, input, provider,
      model: `${provider === "computer" ? "computer" : "server"}-${role}`,
      ...(candidate.payerPrincipalId ? { payerPrincipalId: candidate.payerPrincipalId } : {}),
    });
    const each = async <T>(candidates: VoiceCandidate[], attempt: (candidate: VoiceCandidate) => Promise<T>): Promise<T> => {
      let last: unknown = new Error("no source");
      for (const candidate of candidates) {
        try { return await attempt(candidate); } catch (error) { last = error; }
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
    return { engine, provider, label, language: spoken };
  }

  /** Told once for one state: the voice of this bot gave way for this person. */
  function tellOnce(key: string, threadId: string, label: string): void {
    if (told.has(key)) return;
    told.add(key);
    deps.voice.notice?.(threadId, providerFallbackNotice("voice", [{ provider: label, failure: "down" }], "the line's realtime voice"));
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
    let started: ((frame: { bot?: unknown; language?: unknown } | null) => void) | null = null;
    const first = new Promise<{ bot?: unknown; language?: unknown } | null>((resolve) => { started = resolve; });
    const up = createResampler(PHONE_SAMPLE_RATE, REALTIME_SAMPLE_RATE);
    const line = webSocketSession(socket, {
      onBinary: (data) => bridge?.audio(bytesOfPcm16(up(muLawToPcm16(new Uint8Array(data))))),
      onText: (text) => {
        if (started) {
          const settle = started;
          started = null;
          settle(startFrame(text));
        } else bridge?.pageMessage(text);
      },
      onClose: () => { gone = true; started?.(null); bridge?.end("page"); },
    });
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
    const botId = typeof start?.bot === "string" ? start.bot : "";
    if (!botId) { refuse("invalid_start"); return; }
    const speaker = deps.speakerOf(principalId);
    const person = speaker.disabled ? null : deps.personAuth(principalId);
    if (!person || !deps.voice.realtime) { refuse("person_unavailable"); return; }
    let live = false;
    try {
      const target = deps.voice.target(person.auth, botId, undefined);
      if ("status" in target) { refuse("no_such_bot"); return; }
      const asked = start?.language === "fr" || start?.language === "en" ? start.language : undefined;
      const made = await engineFor(speaker, target, asked);
      if (gone) return;
      const state = `${principalId}:${target.botId}:${made.provider ?? ""}`;
      if (made.refused) {
        if (made.refused === "voice_unreachable") tellOnce(state, target.threadId, made.label);
        refuse(made.refused);
        return;
      }
      const down = createResampler(REALTIME_SAMPLE_RATE, PHONE_SAMPLE_RATE);
      const toLine = (pcm: Uint8Array) => { const frames = pcm16ToMuLaw(down(pcm16Of(pcm))); if (frames.length) line.sendBinary(frames); };
      // The greeting is the proof the voice answers: its first audio comes
      // before the line is told the call is taken.
      const hello = new AbortController();
      const greeted = await Promise.race([
        (async () => {
          const audio = await made.engine.speak(greeting(target.botName, made.language), hello.signal);
          const reader = audio.body.getReader();
          const head = await reader.read();
          return { reader, head, resample: createResampler(audio.sampleRate, REALTIME_SAMPLE_RATE) };
        })().catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), deps.firstAudioMs ?? FIRST_AUDIO_MS).unref()),
      ]);
      // a greeting cut short lets go of the provider's stream
      hello.signal.addEventListener("abort", () => void greeted?.reader.cancel().catch(() => {}), { once: true });
      if (gone) { hello.abort(); return; }
      if (!greeted || greeted.head.done || !greeted.head.value?.byteLength) {
        hello.abort();
        tellOnce(state, target.threadId, made.label);
        refuse("voice_unreachable");
        return;
      }
      told.delete(state);
      const callId = randomUUID();
      const link = deps.voice.realtime.session(target, person.auth, callId);
      let failed = false;
      let unbindBotEnd: (() => void) | undefined;
      let beat: ReturnType<typeof setInterval> | undefined;
      const taken = new RealtimeCallBridge({
        callId,
        openUpstream: () => createLocalRealtimeSocket(made.engine, { onFailure: () => { failed = true; } }),
        sendText: (frame) => {
          // the person spoke over the greeting: it stops like any other sentence
          if (frame.type === "clear") hello.abort();
          line.sendText(JSON.stringify(frame));
        },
        sendBinary: toLine,
        closePage: (code) => line.close(code),
        work: link.work,
        respond: link.respond,
        onEnd: () => {
          hello.abort();
          clearInterval(beat);
          unbindBotEnd?.();
          deps.voice.callSession?.end(target, callId, person.auth);
          // the voice gave way during the call: the line goes on as today, and the person is told once
          if (failed) tellOnce(state, target.threadId, made.label);
          person.release();
        },
        ...(made.language ? { language: made.language } : {}),
        log,
        now,
      });
      live = true;
      taken.start();
      if (!(await taken.ready) || gone) { taken.end(gone ? "page" : "upstream"); return; }
      bridge = taken;
      unbindBotEnd = link.onBotEnd?.(() => taken.finishByBot());
      const spoken = made.language ?? "auto";
      deps.voice.callSession?.start(target, callId, spoken, person.auth);
      beat = setInterval(() => deps.voice.callSession?.start(target, callId, spoken, person.auth, true), HEARTBEAT_MS);
      beat.unref();
      log(`[call-voice] a phone call speaks with ${made.provider === "computer" ? "the person's computer" : "a declared server"}`);
      line.sendText(JSON.stringify({ type: "ready", callId, provider: made.provider, sampleRate: PHONE_SAMPLE_RATE, encoding: "mulaw" }));
      line.sendText(JSON.stringify({ type: "transcript", who: "bot", id: randomUUID(), text: greeting(target.botName, made.language), final: true }));
      void (async () => {
        let odd: number | null = null;
        for (let part = greeted.head; !part.done && !hello.signal.aborted; part = await greeted.reader.read()) {
          if (!part.value?.byteLength) continue;
          const bytes: Uint8Array = odd === null ? part.value : Buffer.concat([Buffer.of(odd), part.value]);
          odd = bytes.byteLength % 2 ? bytes[bytes.byteLength - 1]! : null;
          toLine(bytesOfPcm16(greeted.resample(pcm16Of(bytes))));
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

/** The first frame of the socket, when it is a start. */
function startFrame(text: string): { bot?: unknown; language?: unknown } | null {
  try {
    const frame = JSON.parse(text) as { type?: unknown; bot?: unknown; language?: unknown } | null;
    return frame?.type === "start" ? frame : null;
  } catch {
    return null;
  }
}

function parsed(preference: unknown): unknown {
  if (typeof preference !== "string") return preference;
  try { return JSON.parse(preference) as unknown; } catch { return null; }
}
