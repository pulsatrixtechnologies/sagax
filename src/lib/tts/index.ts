// The speaker — one voice for the whole window.
//
// Deliberately a singleton: two bots talking over each other is never what
// anyone wants, so starting a new utterance cancels whatever was speaking.
// That single rule is also what makes interrupting work — call mode just
// calls stop().
//
// Audio comes from the harness (POST /api/tts/speak), which holds the
// cloud voice keys. The renderer never sees them, and never talks to a
// hosted voice provider directly.
//
// Text is split into utterances by the harness too, next to the transform
// that produced it — it is the piece most likely to be tuned against real
// transcripts, and keeping it in one place is the same reasoning as the
// server-computed approval key.

import { voiceRoleAvailable } from "../../../shared/voice-providers";
import { localSystemVoiceActive, remoteSystemVoice, resolveLocalSystemVoice } from "@/lib/local-voice";
import { prepareVoiceModeText, refreshVoiceMode, requestVoiceClip, voiceModeCheckNow } from "@/lib/voice-mode/api";
import { readVoiceModeSettings, voiceSettingsForBot } from "@/lib/voice-mode/settings";
import type { VoiceModeSettings } from "../../../shared/voice-mode";
import { readableError } from "../plain-error";
import { readingSpeed } from "./reading-speed";
import { ClipReadAloud, type ReadAloudPlayback } from "./read-aloud-playback";
import { SystemReadAloud } from "./read-aloud-system";
import { readSpeechClip, type SpeechClip } from "./speech-clip";
import { t } from "../i18n";
import type { ReadPosition } from "./read-aloud-timing";

export type SpeechStatus = "idle" | "preparing" | "speaking";

export interface SpeechSnapshot {
  status: SpeechStatus;
  /** what is being spoken, so the UI can show a stop button in the right place */
  botId?: string;
  messageId?: string;
  /** the utterance currently audible — call mode shows it as a caption */
  caption?: string;
  error?: string;
  reader?: ReadAloudPlayback;
}

interface SpeakOptions {
  voiceId?: string;
  botId?: string;
  messageId?: string;
  readAloud?: true | ReadPosition;
  /** Voice mode (the floating voice bar): read through xAI with the
   * person's Voice, Speed and Language (server/voice/voice-mode.ts), on the
   * speaker's or the organization's key. Needs botId. */
  voiceMode?: { settings: VoiceModeSettings; threadId?: string };
}

type TtsPrepareBody = { ready?: boolean; readAloud?: boolean; utterances?: string[]; error?: string };
type TtsErrorBody = { error?: string };

const IDLE: SpeechSnapshot = { status: "idle" };
/** How many utterances are rendered ahead of the one that is audible. */
const PREFETCH_WINDOW = 3;

/** Calls and read aloud use the same personal provider choice on solo and
 * organization servers. The status is cached for one minute. */
async function providerVoiceMode(botId: string): Promise<{ settings: VoiceModeSettings; botId: string; threadId?: string } | null> {
  let check = voiceModeCheckNow(botId);
  if (check.state === "loading") check = await refreshVoiceMode(botId).catch(() => ({ state: "error" as const, error: "", missing: true }));
  // a voice alone serves a reply read aloud (2026-10-29: ElevenLabs without ears)
  const settings = readVoiceModeSettings();
  const choice = voiceSettingsForBot(settings, botId);
  if (check.state !== "ready" || !voiceRoleAvailable(check.status.providers?.tts, choice.tts, check.status.available)) return null;
  return { settings, botId };
}

export class Speaker {
  private snapshot: SpeechSnapshot = IDLE;
  private watchers = new Set<(s: SpeechSnapshot) => void>();
  /** bumped on every speak()/stop(); async work whose token is stale exits */
  private token = 0;
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private settlePlayback: ((finished: boolean) => void) | null = null;
  private request: AbortController | null = null;
  private readonly readAloudSpeeds = new Map<string, number>();
  private localUtterance: SpeechSynthesisUtterance | null = null;
  private settleLocalSpeech: ((finished: boolean) => void) | null = null;
  /** The non-TTS audio source currently holding the voice (a voice-note
   * bubble). Identity is the claim object, not the pause callback, so a
   * caller reusing one callback cannot let an older release clear a newer
   * claim. Cleared by stop() before it runs, and by the holder's own
   * release, so a stale element is never paused twice. */
  private externalClaim: { pause: () => void } | null = null;

  subscribe(fn: (s: SpeechSnapshot) => void): () => void {
    this.watchers.add(fn);
    fn(this.snapshot);
    return () => this.watchers.delete(fn);
  }

  get state(): SpeechSnapshot {
    return this.snapshot;
  }

  private set(next: SpeechSnapshot) {
    this.snapshot = next;
    for (const watcher of Array.from(this.watchers)) watcher(next);
  }

  /** True while this exact message is the one being spoken. */
  isSpeaking(messageId?: string): boolean {
    if (this.snapshot.status === "idle") return false;
    return messageId ? this.snapshot.messageId === messageId : true;
  }

  stop() {
    this.token += 1;
    const external = this.externalClaim;
    this.externalClaim = null;
    external?.pause();
    if (this.snapshot.reader) {
      this.snapshot.reader.stop();
    }
    this.request?.abort();
    this.request = null;
    this.settleLocalSpeech?.(false);
    this.settleLocalSpeech = null;
    this.localUtterance = null;
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    // Pausing/removing an <audio> source does not reliably fire `ended` or
    // `error`. Resolve the play promise ourselves so every interrupted
    // speak() settles and call mode cannot leak a forever-pending task.
    if (this.settlePlayback) this.settlePlayback(false);
    else this.teardownAudio();
    if (this.snapshot.status !== "idle" || this.snapshot.error) this.set(IDLE);
  }

  /** Take the window's single voice for non-TTS playback — a voice-note
   * bubble pressing play. Stops any utterance and pauses the previous
   * external holder, the same one-voice rule speak() enforces on itself;
   * starting TTS later pauses this holder through stop(). Returns a release
   * function the holder calls when it stops or unmounts for its own reasons. */
  claimExternalVoice(pause: () => void): () => void {
    this.stop();
    const claim = { pause };
    this.externalClaim = claim;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this.externalClaim === claim) this.externalClaim = null;
    };
  }

  private teardownAudio() {
    if (this.audio) {
      this.audio.pause();
      this.audio.src = "";
      this.audio = null;
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  /**
   * Speak a message. Resolves when it finishes, is interrupted, or fails —
   * never rejects, because a voice failing is a thing to show, not a thing
   * that should take a caller's turn down with it.
   */
  async speak(text: string, opts: SpeakOptions = {}): Promise<void> {
    this.stop();
    const mine = this.token;
    const controller = new AbortController();
    this.request = controller;
    const live = () => this.token === mine && !controller.signal.aborted;

    this.set({ status: "preparing", botId: opts.botId, messageId: opts.messageId });
    if (!opts.voiceMode && localSystemVoiceActive()) {
      await this.speakOnDevice(text, opts, live);
      if (this.request === controller) this.request = null;
      return;
    }
    const voiceMode = opts.voiceMode && opts.botId
      ? { ...opts.voiceMode, botId: opts.botId }
      : opts.botId ? await providerVoiceMode(opts.botId) : null;
    if (!live()) return;
    if (!voiceMode && localSystemVoiceActive()) {
      await this.speakOnDevice(text, opts, live);
      if (this.request === controller) this.request = null;
      return;
    }
    const readAloud = Boolean(opts.readAloud);
    let utterances: string[];
    try {
      utterances = voiceMode
        ? await prepareVoiceModeText(voiceMode.botId, text, controller.signal, voiceMode.settings, readAloud)
        : await this.prepare(text, opts.voiceId, controller.signal, readAloud);
    } catch (e) {
      if (live()) this.set({ ...IDLE, messageId: opts.readAloud ? opts.messageId : undefined, error: readableError(e) });
      if (this.request === controller) this.request = null;
      return;
    }
    if (!live()) return;
    if (!utterances.length) {
      this.set(IDLE);
      if (this.request === controller) this.request = null;
      return;
    }

    const renderClip = async (utterance: string, readAloudBinding?: string) => {
      const clip = voiceMode
        ? await requestVoiceClip({ ...voiceMode, text: utterance, signal: controller.signal, readAloud, readAloudBinding })
        : await this.render(utterance, opts.voiceId, controller.signal, readAloud, readAloudBinding);
      if (readAloud && (!clip.binding || (readAloudBinding && clip.binding !== readAloudBinding))) {
        throw new Error(t("chat.speak.couldNotPlay"));
      }
      return clip;
    };
    if (opts.readAloud) {
      await this.read(new ClipReadAloud(utterances, renderClip, PREFETCH_WINDOW), opts, live);
      controller.abort();
      if (this.request === controller) this.request = null;
      return;
    }

    // Prefetch: request the next PREFETCH_WINDOW utterances while n is audible. This is what buys
    // responsiveness without holding a streaming socket open for the whole
    // turn — the only gap the listener hears is the first.
    type Rendered = { blob: Blob; error?: never } | { blob?: never; error: unknown };
    const render = (utterance: string): Promise<Rendered> =>
      renderClip(utterance).then(
        ({ blob }) => ({ blob }),
        (error: unknown) => ({ error }),
      );
    const inFlight: Promise<Rendered>[] = [];
    for (let i = 0; i < utterances.length; i += 1) {
      while (inFlight.length < PREFETCH_WINDOW && i + inFlight.length < utterances.length) {
        inFlight.push(render(utterances[i + inFlight.length]));
      }
      const current = inFlight.shift();
      if (!current) break;
      const rendered = await current;
      if ("error" in rendered) {
        if (live()) {
          this.set({
            ...IDLE,
            error: rendered.error instanceof Error ? rendered.error.message : String(rendered.error),
          });
        }
        controller.abort();
        if (this.request === controller) this.request = null;
        return;
      }
      if (!live()) return;
      this.set({ status: "speaking", botId: opts.botId, messageId: opts.messageId, caption: utterances[i] });
      const finished = await this.play(rendered.blob, live);
      if (!finished || !live()) {
        if (live()) this.set({ ...IDLE, error: "The generated voice clip couldn't be played." });
        controller.abort();
        if (this.request === controller) this.request = null;
        return;
      }
    }
    if (live()) this.set(IDLE);
    if (this.request === controller) this.request = null;
  }

  private rememberReadAloudSpeed({ botId, messageId }: Pick<SpeakOptions, "botId" | "messageId">, reader: ReadAloudPlayback) {
    const speed = reader.getSnapshot().speed;
    if (botId) {
      readingSpeed(botId, speed);
      return;
    }
    if (!messageId) return;
    if (speed === 1) this.readAloudSpeeds.delete(messageId);
    else this.readAloudSpeeds.set(messageId, speed);
  }

  private async read(reader: ReadAloudPlayback, opts: SpeakOptions, live: () => boolean) {
    const speed = opts.botId ? readingSpeed(opts.botId) : opts.messageId ? this.readAloudSpeeds.get(opts.messageId) : undefined;
    if (speed !== undefined) reader.changeSpeed(speed);
    this.set({ status: "speaking", botId: opts.botId, messageId: opts.messageId, reader });
    let previous = reader.getSnapshot().speed;
    const unsubscribe = reader.subscribe(() => {
      const rate = reader.getSnapshot().speed;
      if (rate === previous) return;
      previous = rate;
      this.rememberReadAloudSpeed(opts, reader);
    });
    reader.start(opts.readAloud === true ? undefined : opts.readAloud);
    const error = await reader.finished;
    unsubscribe();
    if (live()) {
      this.set(error ? { ...IDLE, messageId: opts.messageId, error } : IDLE);
    }
  }

  private speakOnDevice(text: string, opts: SpeakOptions, live: () => boolean) {
    if (!opts.readAloud) return this.speakWithLocalSystem(text, opts, live);
    const voice = resolveLocalSystemVoice(remoteSystemVoice(opts.botId)) ?? undefined;
    return this.read(new SystemReadAloud(text.trim(), voice), opts, live);
  }

  private speakWithLocalSystem(
    text: string,
    opts: SpeakOptions,
    live: () => boolean,
  ): Promise<void> {
    const value = text.trim();
    if (!value) {
      this.set(IDLE);
      return Promise.resolve();
    }

    const synth = window.speechSynthesis;
    const utterance = new window.SpeechSynthesisUtterance(value);
    const selected = resolveLocalSystemVoice(remoteSystemVoice(opts.botId));
    if (selected) utterance.voice = selected;
    this.localUtterance = utterance;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (finished: boolean, error?: string) => {
        if (settled) return;
        settled = true;
        utterance.onstart = null;
        utterance.onend = null;
        utterance.onerror = null;
        if (this.localUtterance === utterance) this.localUtterance = null;
        if (this.settleLocalSpeech === finish) this.settleLocalSpeech = null;
        if (live()) this.set(finished ? IDLE : { ...IDLE, ...(error ? { error } : {}) });
        resolve();
      };
      this.settleLocalSpeech = finish;
      utterance.onstart = () => {
        if (live()) {
          this.set({
            status: "speaking",
            botId: opts.botId,
            messageId: opts.messageId,
            caption: value,
          });
        }
      };
      utterance.onend = () => finish(true);
      utterance.onerror = (event) => {
        const interrupted = event.error === "canceled" || event.error === "interrupted";
        finish(false, interrupted ? undefined : "This Mac could not play its selected voice.");
      };
      try {
        synth.speak(utterance);
      } catch {
        finish(false, "This Mac could not start its selected voice.");
      }
    });
  }

  private async prepare(text: string, voiceId: string | undefined, signal: AbortSignal, readAloud: boolean): Promise<string[]> {
    const res = await fetch("/api/tts/prepare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voiceId, ...(readAloud ? { readAloud } : {}) }),
      signal,
    });
    const body: TtsPrepareBody = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `the voice service returned ${res.status}`);
    if (!body.ready) {
      throw new Error("Set up a voice provider in an agent profile on this computer, then pick a voice for the agent.");
    }
    if (readAloud && body.readAloud !== true) throw new Error(t("chat.speak.serverUpdate"));
    return body.utterances ?? [];
  }

  private async render(text: string, voiceId: string | undefined, signal: AbortSignal, readAloud: boolean, readAloudBinding?: string): Promise<SpeechClip> {
    const res = await fetch("/api/tts/speak", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voiceId, ...(readAloud ? { readAloud, readAloudBinding } : {}) }),
      signal,
    });
    if (!res.ok) {
      const body: TtsErrorBody = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `the voice service returned ${res.status}`);
    }
    return readSpeechClip(res);
  }

  /** Resolves true when the clip finished, false when it was interrupted. */
  private play(blob: Blob, live: () => boolean): Promise<boolean> {
    return new Promise((resolve) => {
      if (!live()) return resolve(false);
      this.teardownAudio();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      this.audio = audio;
      this.objectUrl = url;
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        audio.onended = null;
        audio.onerror = null;
        if (this.settlePlayback === done) this.settlePlayback = null;
        if (this.audio === audio) this.teardownAudio();
        resolve(ok);
      };
      this.settlePlayback = done;
      audio.onended = () => done(true);
      // a clip that cannot decode should not strand the whole message
      audio.onerror = () => done(false);
      audio.play().catch(() => done(false));
    });
  }
}

export const speaker = new Speaker();
