// Voice probe CLI (Phase B.4): prove a realtime call without the owner.
//
//   pnpm voice:probe -- --dry-run
//   pnpm voice:probe -- --base http://127.0.0.1:8799 --bot <id> [--interrupt]
//   pnpm voice:probe -- --base https://<host> --bot <id> --keychain sagax-voice-probe
//
// Auth, in order of winning: --cookie-file (or SAGAX_VOICE_PROBE_COOKIE_FILE),
// an explicit token (--token / SAGAX_VOICE_PROBE_TOKEN, a value, a file path or
// `keychain:<service>`), then the keychain item of a probe bot of its own
// (--keychain <service>[/<account>], SAGAX_VOICE_PROBE_KEYCHAIN), read by
// `security find-generic-password`. Secrets are never printed nor reported.
//
// Exit codes: 0 the realtime call was seen, 1 it was reached and did not hold,
// 2 nothing was proven, printed as `NON PROUVÉ : <raison>` and written in the
// JSON report as `outcome: "unproven"`. A run that proved nothing never exits
// 0. Read-only: the probe never POSTs /voice/speak or /voice/stream.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

import { isRemoteBase, resolveProbeAuth, type KeychainRef } from "./auth.ts";
import { startFakeRealtimeServer } from "./fake-ws.ts";
import {
  probeExitCode,
  probeOutcome,
  runVoiceProbe,
  unprovenResult,
  type VoiceProbeResult,
} from "./probe.ts";

export interface VoiceProbeArgs {
  base?: string;
  bot?: string;
  token?: string;
  cookieFile?: string;
  keychain?: string;
  keychainAccount?: string;
  audio?: string;
  language: string;
  voice?: string;
  threadId?: string;
  locale?: string;
  interrupt: boolean;
  dryRun: boolean;
  out?: string;
  timeoutMs: number;
}

export function parseVoiceProbeArgs(argv: readonly string[]): VoiceProbeArgs {
  const args: VoiceProbeArgs = {
    language: "auto",
    interrupt: false,
    dryRun: false,
    timeoutMs: 20_000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = () => {
      const value = argv[++i];
      if (!value) throw new Error(`${token} needs a value`);
      return value;
    };
    if (token === "--base") args.base = next();
    else if (token === "--bot") args.bot = next();
    else if (token === "--token") args.token = next();
    else if (token === "--cookie-file") args.cookieFile = next();
    else if (token === "--keychain") args.keychain = next();
    else if (token === "--keychain-account") args.keychainAccount = next();
    else if (token === "--audio") args.audio = next();
    else if (token === "--language") args.language = next();
    else if (token === "--voice") args.voice = next();
    else if (token === "--threadId" || token === "--thread-id") args.threadId = next();
    else if (token === "--locale") args.locale = next();
    else if (token === "--interrupt") args.interrupt = true;
    else if (token === "--dry-run") args.dryRun = true;
    else if (token === "--out") args.out = next();
    else if (token === "--timeout-ms") args.timeoutMs = Number(next());
    else if (token === "--") continue;
    else throw new Error(`unknown argument ${token}`);
  }
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs < 1_000) {
    throw new Error("--timeout-ms must be at least 1000");
  }
  return args;
}

export function redactProbeResult(result: VoiceProbeResult): VoiceProbeResult {
  // Result never carries secrets; keep a plain copy for the JSON report.
  return {
    ...result,
    refused: result.refused
      ? { code: result.refused.code, error: result.refused.error }
      : undefined,
  };
}

export interface VoiceProbeCliDeps {
  /** Keychain reader, injected in tests so no `security` call is needed. */
  readKeychain?: (ref: KeychainRef) => string;
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  deps: VoiceProbeCliDeps = {},
): Promise<number> {
  let args: VoiceProbeArgs;
  try {
    args = parseVoiceProbeArgs(argv);
  } catch (error) {
    return nothingProven(`la sonde n'a pas pu démarrer: ${messageOf(error)}`, undefined, argv.includes("--dry-run"), "");
  }
  let stopFake: (() => Promise<void>) | undefined;
  let host = "";

  /** One writer of the verdict: the JSON report and the exit code agree. */
  const settle = (result: VoiceProbeResult, dryRun: boolean): number => {
    const final = provedNothing(result) ? withoutProof(result) : result;
    if (probeOutcome(final) === "unproven") {
      return nothingProven(final.unprovenReason ?? "rien n'a été tenté", args.out, dryRun, final.urlHost, final);
    }
    writeReport(args.out, final, dryRun);
    process.stderr.write(
      `[voice-probe] ${dryRun ? "dry-run " : ""}${probeOutcome(final) === "proven" ? "OK" : "FAIL"} path=${final.path} ready=${final.ready} chunks=${final.binaryChunks} latencyMs=${final.latencyMs ?? "?"}${final.interruptSent ? ` clear=${final.clearReceived}` : ""}${final.error ? ` error=${final.error}` : ""}\n`,
    );
    return probeExitCode(final);
  };

  try {
    if (args.dryRun) {
      const fake = await startFakeRealtimeServer({ botId: args.bot ?? "b-probe" });
      stopFake = () => fake.stop();
      return settle(
        await runVoiceProbe({
          base: fake.base,
          botId: fake.botId,
          auth: { kind: "none" },
          language: args.language,
          voice: args.voice,
          threadId: args.threadId ?? "t-probe",
          locale: args.locale ?? "fr-CA",
          audioPath: args.audio,
          interrupt: args.interrupt,
          timeoutMs: args.timeoutMs,
        }),
        true,
      );
    }

    const base = (args.base || env.SAGAX_URL || `http://127.0.0.1:${env.SAGAX_PORT || 8799}`).replace(/\/+$/, "");
    try {
      host = new URL(base).host;
    } catch {
      /* the probe reports the host it could not read as empty */
    }
    const botId = args.bot || env.SAGAX_VOICE_PROBE_BOT || env.SAGAX_BOT_ID;
    const auth = resolveProbeAuth({
      tokenOrPath: args.token,
      cookieFile: args.cookieFile,
      keychain: args.keychain,
      keychainAccount: args.keychainAccount,
      env,
      readKeychain: deps.readKeychain,
    });

    if (isRemoteBase(base) && auth.kind === "none") {
      return nothingProven(
        `base distante ${host} sans jeton ni cookie: la sonde n'a rien tenté. Donne --keychain <service> (le jeton d'un bot de sonde rangé dans le trousseau), SAGAX_VOICE_PROBE_TOKEN ou --cookie-file.`,
        args.out,
        false,
        host,
      );
    }

    if (!botId) {
      return nothingProven(
        "aucun bot de sonde: donne --bot <id> ou SAGAX_VOICE_PROBE_BOT (--dry-run roule le faux socket local).",
        args.out,
        false,
        host,
      );
    }

    return settle(
      await runVoiceProbe({
        base,
        botId,
        auth,
        language: args.language,
        voice: args.voice,
        threadId: args.threadId,
        locale: args.locale,
        audioPath: args.audio,
        interrupt: args.interrupt,
        timeoutMs: args.timeoutMs,
        // A real base: name a bot the session cannot see before the socket
        // answers only "upgrade refused" (#6421).
        checkBotStatus: true,
      }),
      false,
    );
  } catch (error) {
    return nothingProven(`la sonde n'a pas pu tourner: ${messageOf(error)}`, args.out, args.dryRun, host);
  } finally {
    if (stopFake) await stopFake();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True when the run never spoke the voice protocol: no `ready`, no `refused`
 * frame, no path. Nothing separates "no realtime voice" from a bad credential,
 * so the run proves neither way. */
function provedNothing(result: VoiceProbeResult): boolean {
  return !result.unproven && !result.ready && !result.refused && result.path === "none";
}

function withoutProof(result: VoiceProbeResult): VoiceProbeResult {
  const reason = `aucun handshake de voix avec ${result.urlHost || "la base"}${result.error ? ` (${result.error})` : ""}: rien ne prouve ni l'appel realtime ni son absence.`;
  return { ...result, unproven: true, unprovenReason: result.unprovenReason ?? reason };
}

/** A probe that proved nothing exits 2, never 0, and says why in the report.
 * `keep` carries what the run already learned (the bot status precheck,
 * #6421) into the report. */
function nothingProven(reason: string, out: string | undefined, dryRun: boolean, urlHost: string, keep?: VoiceProbeResult): number {
  writeReport(out, { ...unprovenResult(urlHost, reason), ...(keep?.botStatus !== undefined ? { botStatus: keep.botStatus } : {}) }, dryRun);
  process.stderr.write(`[voice-probe] NON PROUVÉ : ${reason}\n`);
  return 2;
}

function writeReport(out: string | undefined, result: VoiceProbeResult, dryRun: boolean): void {
  if (!out) return;
  mkdirSync(dirname(out), { recursive: true });
  const outcome = probeOutcome(result);
  const body = {
    version: 2,
    at: new Date().toISOString(),
    dryRun,
    outcome,
    proven: outcome === "proven",
    // Kept for readers of the first report shape: true only when proven.
    passed: outcome === "proven",
    unproven: outcome === "unproven",
    unprovenReason: outcome === "unproven" ? result.unprovenReason : undefined,
    result: redactProbeResult(result),
  };
  writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
