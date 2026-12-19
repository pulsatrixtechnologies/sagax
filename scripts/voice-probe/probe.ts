// Page-side realtime voice probe: opens the same WebSocket the app uses
// (GET /api/bots/<id>/voice/realtime), sends PCM16 24 kHz, checks ready /
// first-audio / binary reply / interrupt clear. Never calls speak or stream.
import WebSocket from "ws";

import { loadProbeAudio, pcm16Frame, pcmFrames, syntheticBonjourPcm } from "./audio.ts";
import { authHeaders, type ProbeAuth } from "./auth.ts";
import { voiceProbeRealtimeUrl } from "./url.ts";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

export interface VoiceProbeOptions {
  base: string;
  botId: string;
  auth: ProbeAuth;
  language?: string;
  voice?: string;
  threadId?: string;
  locale?: string;
  /** Path to raw PCM16 LE mono 24 kHz, or omit for synthetic "bonjour". */
  audioPath?: string;
  /** Override synthetic clip length (ms of voiced audio). */
  syntheticMs?: number;
  interrupt?: boolean;
  /** Overall deadline for ready + reply (ms). */
  timeoutMs?: number;
  /** Injected WebSocket (tests). */
  createSocket?: (url: string, headers: Record<string, string>) => WebSocket;
  now?: () => number;
  /** Ask `GET /api/bots/<id>/voice/status` over plain HTTP with the same
   * credential before the socket (#6421): a 404 there is the same answer the
   * realtime upgrade gives an unknown or invisible bot, and only a plain
   * request can say it in the report instead of a bare "upgrade refused". */
  checkBotStatus?: boolean;
  /** Injected status reader (tests). */
  fetchStatus?: (url: string, headers: Record<string, string>) => Promise<number>;
}

export interface VoiceProbeResult {
  ok: boolean;
  /** Nothing was attempted or nothing could be decided (no credential, no
   * probe bot, a crash before any handshake). Never read as a pass. */
  unproven?: boolean;
  unprovenReason?: string;
  path: "realtime" | "refused" | "none";
  ready: boolean;
  refused?: { code?: string; error?: string };
  firstAudioMs?: number;
  binaryChunks: number;
  binaryBytes: number;
  clearReceived: boolean;
  interruptSent: boolean;
  frames: string[];
  latencyMs?: number;
  error?: string;
  urlHost: string;
  /** The HTTP status of the bot status precheck, when it ran (#6421). */
  botStatus?: number;
}

const defaultFetchStatus: NonNullable<VoiceProbeOptions["fetchStatus"]> = async (url, headers) => {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  return response.status;
};

function until<T>(label: string, check: () => T | undefined, timeoutMs: number, now: () => number): Promise<T> {
  const end = now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const value = check();
      if (value !== undefined) return resolve(value);
      if (now() >= end) return reject(new Error(`timed out waiting for ${label}`));
      setTimeout(tick, 10);
    };
    tick();
  });
}

/** Run one probe call against a Sagax base URL (or a dry-run fake). */
export async function runVoiceProbe(options: VoiceProbeOptions): Promise<VoiceProbeResult> {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const origin = options.base.replace(/\/+$/, "");
  const url = voiceProbeRealtimeUrl(origin, {
    botId: options.botId,
    language: options.language,
    voice: options.voice,
    threadId: options.threadId,
    locale: options.locale,
  });
  let urlHost = "unknown";
  try {
    urlHost = new URL(url).host;
  } catch {
    /* keep unknown */
  }

  const headers = authHeaders(options.auth, origin.startsWith("http") ? origin : `http://${urlHost}`);

  // The bot precheck (#6421): the route hides an unknown or invisible bot as
  // 404 on both paths, so a plain status request names what the refused
  // upgrade cannot. Anything else (a status that answers, no answer) leaves
  // the call to the socket.
  let botStatus: number | undefined;
  if (options.checkBotStatus) {
    const statusUrl = `${origin.startsWith("http") ? origin : `http://${urlHost}`}/api/bots/${encodeURIComponent(options.botId)}/voice/status`;
    try {
      botStatus = await (options.fetchStatus ?? defaultFetchStatus)(statusUrl, headers);
    } catch {
      /* a precheck that cannot answer never blocks the call */
    }
    if (botStatus === 404) {
      return {
        ...unprovenResult(urlHost, `le bot de sonde ${options.botId} est inconnu de cette session (HTTP 404 sur /voice/status): il n'existe plus, ou cette session ne le voit pas. Un bot de sonde temporaire expire après son délai d'inactivité.`),
        botStatus,
      };
    }
  }

  const create = options.createSocket ?? ((socketUrl, hdrs) => new WebSocket(socketUrl, { headers: hdrs }));
  const ws = create(url, headers);

  const frames: string[] = [];
  let ready = false;
  let refused: VoiceProbeResult["refused"];
  let firstAudioMs: number | undefined;
  let binaryChunks = 0;
  let binaryBytes = 0;
  let clearReceived = false;
  let interruptSent = false;
  let speechEndAt: number | undefined;
  let firstBinaryAt: number | undefined;
  let closed = false;

  const resultBase = (): Omit<VoiceProbeResult, "ok" | "path" | "error"> => ({
    ready,
    refused,
    firstAudioMs,
    binaryChunks,
    binaryBytes,
    clearReceived,
    interruptSent,
    frames: [...frames],
    latencyMs: firstBinaryAt != null && speechEndAt != null ? firstBinaryAt - speechEndAt : firstAudioMs,
    urlHost,
    ...(botStatus !== undefined ? { botStatus } : {}),
  });

  // Attach before open: the server may send `ready` in the same tick as the
  // handshake, and a late listener would miss it (dry-run fake does that).
  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      const bytes = Buffer.isBuffer(data) ? data.byteLength : Buffer.from(data as ArrayBuffer).byteLength;
      binaryChunks += 1;
      binaryBytes += bytes;
      if (firstBinaryAt == null) firstBinaryAt = now();
      return;
    }
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(String(data)) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof frame.type === "string" ? frame.type : "?";
    frames.push(type);
    if (type === "ready") ready = true;
    if (type === "refused") {
      refused = {
        code: typeof frame.code === "string" ? frame.code : undefined,
        error: typeof frame.error === "string" ? frame.error : undefined,
      };
    }
    if (type === "first-audio" && typeof frame.ms === "number") firstAudioMs = frame.ms;
    if (type === "clear") clearReceived = true;
    if (type === "ended") closed = true;
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket open timed out")), Math.min(10_000, timeoutMs));
      ws.once("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      ws.once("unexpected-response", (_req, res) => {
        clearTimeout(timer);
        reject(new Error(`upgrade refused HTTP ${res.statusCode}`));
      });
    });

    const first = await until(
      "ready or refused",
      () => (ready ? ("ready" as const) : refused ? ("refused" as const) : undefined),
      Math.min(12_000, timeoutMs),
      now,
    );

    if (first === "refused") {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      return {
        ...resultBase(),
        ok: false,
        path: "refused",
        error: `realtime refused${refused?.code ? ` (${refused.code})` : ""}: session is not the realtime path`,
      };
    }

    const pcm = options.audioPath
      ? loadProbeAudio(options.audioPath)
      : syntheticBonjourPcm({
          durationMs: options.syntheticMs ?? 1_500,
          silenceMs: options.syntheticMs != null ? 400 : 600,
        });
    const chunks = pcmFrames(pcm);
    let heardVoice = false;
    const replyStarted = () => binaryChunks > 0 || firstAudioMs != null;
    for (const frame of chunks) {
      if (ws.readyState !== WebSocket.OPEN) break;
      // Stop feeding silence once the bot answers so --interrupt can cut it.
      if (replyStarted() && heardVoice && speechEndAt != null) break;
      const silent = frame.every((sample) => sample === 0);
      if (!silent) heardVoice = true;
      else if (heardVoice && speechEndAt == null) speechEndAt = now();
      ws.send(pcm16Frame(frame));
      await sleep(40);
    }
    if (speechEndAt == null) speechEndAt = now();

    if (!replyStarted()) {
      await until(
        "reply audio",
        () => (replyStarted() ? true : undefined),
        Math.min(15_000, timeoutMs),
        now,
      );
    }

    // Prefer at least one binary chunk (spec: binary OR first-audio). Brief
    // wait after first-audio so --interrupt still cuts a live stream.
    if (binaryChunks === 0 && firstAudioMs != null) {
      await until("binary chunk", () => (binaryChunks > 0 ? true : undefined), options.interrupt ? 800 : 1_500, now).catch(() => undefined);
    }

    if (options.interrupt) {
      interruptSent = true;
      ws.send(JSON.stringify({ type: "interrupt" }));
      await until("clear after interrupt", () => (clearReceived ? true : undefined), 5_000, now).catch(() => undefined);
      if (!clearReceived) {
        ws.send(JSON.stringify({ type: "hangup" }));
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        return {
          ...resultBase(),
          ok: false,
          path: "realtime",
          error: "interrupt sent but no clear frame",
        };
      }
    }

    ws.send(JSON.stringify({ type: "hangup" }));
    await until("ended", () => (closed ? true : undefined), 3_000, now).catch(() => undefined);
    try {
      ws.close();
    } catch {
      /* ignore */
    }

    const hasReply = binaryChunks > 0 || firstAudioMs != null;
    if (!ready || !hasReply) {
      return {
        ...resultBase(),
        ok: false,
        path: ready ? "realtime" : "none",
        error: !ready
          ? "no ready frame: call did not take the realtime path (would fall back to speak/stream TTS)"
          : "no binary reply and no first-audio frame",
      };
    }

    return {
      ...resultBase(),
      ok: true,
      path: "realtime",
    };
  } catch (error) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    return {
      ...resultBase(),
      ok: false,
      path: ready ? "realtime" : refused ? "refused" : "none",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Final ok for interrupt runs: clear required when interrupt was requested.
 * A run that proved nothing is not ok either (see `probeOutcome`). */
export function probePassed(result: VoiceProbeResult): boolean {
  if (result.unproven) return false;
  if (!result.ok) return false;
  if (result.path !== "realtime" || !result.ready) return false;
  if (result.binaryChunks < 1 && result.firstAudioMs == null) return false;
  if (result.interruptSent && !result.clearReceived) return false;
  return !result.error;
}

export type ProbeOutcome = "proven" | "failed" | "unproven";

/** What a result says about the claim. `unproven` is its own answer: the probe
 * never reached a call, so it proved neither way (an empty run is not a proof). */
export function probeOutcome(result: VoiceProbeResult): ProbeOutcome {
  if (result.unproven) return "unproven";
  return probePassed(result) ? "proven" : "failed";
}

/** Exit code for an outcome: 0 proven, 1 the call failed, 2 nothing proven. */
export function probeExitCode(result: VoiceProbeResult): number {
  const outcome = probeOutcome(result);
  return outcome === "proven" ? 0 : outcome === "unproven" ? 2 : 1;
}

/** A result for a run that never got to a call: never a pass, and it carries
 * the reason the operator has to fix. */
export function unprovenResult(urlHost: string, reason: string): VoiceProbeResult {
  return {
    ok: false,
    unproven: true,
    unprovenReason: reason,
    path: "none",
    ready: false,
    binaryChunks: 0,
    binaryBytes: 0,
    clearReceived: false,
    interruptSent: false,
    frames: [],
    urlHost,
  };
}
