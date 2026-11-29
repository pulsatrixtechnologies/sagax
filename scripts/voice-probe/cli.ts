// Voice probe CLI (Phase B.4): prove a realtime call without the owner.
//
//   pnpm voice:probe -- --dry-run
//   pnpm voice:probe -- --base http://127.0.0.1:8799 --bot <id> [--interrupt]
//
// Auth: SAGAX_VOICE_PROBE_TOKEN (or --token path/value), or
// SAGAX_VOICE_PROBE_COOKIE_FILE / --cookie-file. Secrets are never printed.
// Against a remote hosted base: skip with a clear message when the test env
// is absent. Read-only: the probe never POSTs /voice/speak or /voice/stream.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

import { isRemoteBase, resolveProbeAuth } from "./auth.ts";
import { startFakeRealtimeServer } from "./fake-ws.ts";
import { probePassed, runVoiceProbe, type VoiceProbeResult } from "./probe.ts";

export interface VoiceProbeArgs {
  base?: string;
  bot?: string;
  token?: string;
  cookieFile?: string;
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

export async function main(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const args = parseVoiceProbeArgs(argv);
  let stopFake: (() => Promise<void>) | undefined;

  try {
    if (args.dryRun) {
      const fake = await startFakeRealtimeServer({ botId: args.bot ?? "b-probe" });
      stopFake = () => fake.stop();
      const result = await runVoiceProbe({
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
      });
      const passed = probePassed(result);
      writeReport(args.out, result, { dryRun: true, passed });
      process.stderr.write(
        `[voice-probe] dry-run ${passed ? "OK" : "FAIL"} ready=${result.ready} chunks=${result.binaryChunks} latencyMs=${result.latencyMs ?? "?"} clear=${result.clearReceived}\n`,
      );
      return passed ? 0 : 1;
    }

    const base = (args.base || env.SAGAX_URL || `http://127.0.0.1:${env.SAGAX_PORT || 8799}`).replace(/\/+$/, "");
    const botId = args.bot || env.SAGAX_VOICE_PROBE_BOT || env.SAGAX_BOT_ID;
    const auth = resolveProbeAuth({ tokenOrPath: args.token, cookieFile: args.cookieFile, env });

    if (isRemoteBase(base) && auth.kind === "none") {
      const skipped: VoiceProbeResult = {
        ok: true,
        skipped: true,
        skipReason: "remote base without SAGAX_VOICE_PROBE_TOKEN / cookie file: skip (no remote hit without test env)",
        path: "none",
        ready: false,
        binaryChunks: 0,
        binaryBytes: 0,
        clearReceived: false,
        interruptSent: false,
        frames: [],
        urlHost: new URL(base).host,
      };
      writeReport(args.out, skipped, { dryRun: false, passed: true, skipped: true });
      process.stderr.write(`[voice-probe] SKIP ${skipped.skipReason}\n`);
      return 0;
    }

    if (!botId) {
      process.stderr.write("[voice-probe] --bot (or SAGAX_VOICE_PROBE_BOT) is required unless --dry-run\n");
      return 2;
    }

    const result = await runVoiceProbe({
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
    });
    const passed = probePassed(result);
    writeReport(args.out, result, { dryRun: false, passed });
    process.stderr.write(
      `[voice-probe] ${passed ? "OK" : "FAIL"} path=${result.path} ready=${result.ready} chunks=${result.binaryChunks} latencyMs=${result.latencyMs ?? "?"}${result.error ? ` error=${result.error}` : ""}\n`,
    );
    return passed ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[voice-probe] ${message}\n`);
    if (args.out) {
      writeReport(args.out, {
        ok: false,
        path: "none",
        ready: false,
        binaryChunks: 0,
        binaryBytes: 0,
        clearReceived: false,
        interruptSent: false,
        frames: [],
        urlHost: "",
        error: message,
      }, { dryRun: args.dryRun, passed: false });
    }
    return 2;
  } finally {
    if (stopFake) await stopFake();
  }
}

function writeReport(
  out: string | undefined,
  result: VoiceProbeResult,
  meta: { dryRun: boolean; passed: boolean; skipped?: boolean },
): void {
  if (!out) return;
  mkdirSync(dirname(out), { recursive: true });
  const body = {
    version: 1,
    at: new Date().toISOString(),
    dryRun: meta.dryRun,
    passed: meta.passed,
    skipped: meta.skipped === true || result.skipped === true,
    result: redactProbeResult(result),
  };
  writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
