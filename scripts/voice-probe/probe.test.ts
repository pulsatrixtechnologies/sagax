import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { pcmFrames, syntheticBonjourPcm } from "./audio.ts";
import {
  DEFAULT_KEYCHAIN_ACCOUNT,
  authHeaders,
  isRemoteBase,
  parseKeychainRef,
  resolveProbeAuth,
  type KeychainRef,
} from "./auth.ts";
import { main, parseVoiceProbeArgs, redactProbeResult } from "./cli.ts";
import { startFakeRealtimeServer } from "./fake-ws.ts";
import {
  probeExitCode,
  probeOutcome,
  probePassed,
  runVoiceProbe,
  unprovenResult,
  type VoiceProbeResult,
} from "./probe.ts";
import { voiceProbeRealtimeUrl } from "./url.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const step of cleanups.splice(0).reverse()) await step();
});

const reportDir = mkdtempSync(join(tmpdir(), "voice-probe-report-"));
const reportPath = (name: string) => join(reportDir, name);

interface ProbeReport {
  version: number;
  dryRun: boolean;
  outcome: "proven" | "failed" | "unproven";
  proven: boolean;
  passed: boolean;
  unproven: boolean;
  unprovenReason?: string;
  result: { ready: boolean; clearReceived: boolean; urlHost: string; error?: string };
}

const readReport = (path: string): ProbeReport =>
  JSON.parse(readFileSync(path, "utf8")) as ProbeReport;

/** Takes over stderr so a test can read what the operator would see (and what
 * must never be a secret). */
function captureStderr(): { text: () => string; restore: () => void } {
  const original = process.stderr.write.bind(process.stderr);
  const chunks: string[] = [];
  process.stderr.write = ((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  return {
    text: () => chunks.join(""),
    restore: () => {
      process.stderr.write = original;
    },
  };
}

describe("voice probe helpers", () => {
  it("builds the same query shape as the app realtime URL", () => {
    const url = voiceProbeRealtimeUrl("https://bot.example.test", {
      botId: "b-1",
      language: "fr",
      voice: "ara",
      threadId: "t-1",
      locale: "fr-CA",
    });
    expect(url).toBe(
      "wss://bot.example.test/api/bots/b-1/voice/realtime?language=fr&voice=ara&locale=fr-CA&threadId=t-1",
    );
  });

  it("parses CLI flags", () => {
    expect(parseVoiceProbeArgs(["--dry-run", "--interrupt", "--bot", "b-1"])).toMatchObject({
      dryRun: true,
      interrupt: true,
      bot: "b-1",
    });
    expect(parseVoiceProbeArgs(["--base", "http://127.0.0.1:8799", "--out", "/tmp/p.json"]).base).toBe(
      "http://127.0.0.1:8799",
    );
    expect(
      parseVoiceProbeArgs(["--base", "https://hosted.example.test", "--keychain", "sagax-probe/ada"]),
    ).toMatchObject({ keychain: "sagax-probe/ada" });
  });

  it("splits a keychain reference and defaults the account", () => {
    expect(parseKeychainRef("sagax-voice-probe")).toEqual({
      service: "sagax-voice-probe",
      account: DEFAULT_KEYCHAIN_ACCOUNT,
    });
    expect(parseKeychainRef("keychain:sagax-probe/ada")).toEqual({ service: "sagax-probe", account: "ada" });
    expect(parseKeychainRef("sagax-probe", "probe-bot")).toEqual({ service: "sagax-probe", account: "probe-bot" });
    expect(() => parseKeychainRef("   ")).toThrow(/service name/);
  });

  it("reads a probe bot token from the keychain and never exposes it", () => {
    const asked: KeychainRef[] = [];
    const auth = resolveProbeAuth({
      keychain: "sagax-probe",
      env: { SAGAX_VOICE_PROBE_KEYCHAIN_ACCOUNT: "probe-bot" },
      readKeychain: (ref) => {
        asked.push(ref);
        return "keychain-secret-do-not-log";
      },
    });
    expect(asked).toEqual([{ service: "sagax-probe", account: "probe-bot" }]);
    expect(authHeaders(auth, "https://hosted.example.test")).toEqual({
      origin: "https://hosted.example.test",
      Authorization: "Bearer keychain-secret-do-not-log",
    });
    // The report only ever carries the redacted result, never the credential.
    expect(JSON.stringify(redactProbeResult(unprovenResult("hosted.example.test", "no proof")))).not.toContain(
      "keychain-secret-do-not-log",
    );
  });

  it("takes the keychain from a token value and lets an explicit token win", () => {
    const fromValue = resolveProbeAuth({
      tokenOrPath: "keychain:sagax-probe/ada",
      readKeychain: (ref) => `token-for-${ref.service}-${ref.account}`,
    });
    expect(fromValue).toEqual({ kind: "bearer", token: "token-for-sagax-probe-ada" });
    expect(
      resolveProbeAuth({
        tokenOrPath: "explicit-token",
        keychain: "sagax-probe",
        readKeychain: () => "from-keychain",
      }),
    ).toEqual({ kind: "bearer", token: "explicit-token" });
    expect(resolveProbeAuth({ env: {} })).toEqual({ kind: "none" });
  });

  it("resolves auth from a cookie file without exposing it in reports", () => {
    const dir = mkdtempSync(join(tmpdir(), "voice-probe-auth-"));
    const cookiePath = join(dir, "session.cookie");
    writeFileSync(cookiePath, "omb_session_x=secret-value-do-not-log\n");
    const auth = resolveProbeAuth({ cookieFile: cookiePath, env: {} });
    expect(auth).toEqual({ kind: "cookie", header: "omb_session_x=secret-value-do-not-log" });
    expect(isRemoteBase("https://hosted.example")).toBe(true);
    expect(isRemoteBase("http://127.0.0.1:8799")).toBe(false);
    const redacted = redactProbeResult({
      ok: false,
      path: "refused",
      ready: false,
      refused: { code: "realtime_not_configured", error: "No call." },
      binaryChunks: 0,
      binaryBytes: 0,
      clearReceived: false,
      interruptSent: false,
      frames: ["refused"],
      urlHost: "127.0.0.1:9",
    });
    expect(JSON.stringify(redacted)).not.toContain("secret-value");
  });

  it("synthetic bonjour is ~1.5 s of voiced PCM16 plus silence", () => {
    const pcm = syntheticBonjourPcm();
    expect(pcm.length).toBeGreaterThan(24_000);
    expect(pcmFrames(pcm).length).toBeGreaterThan(30);
    expect(pcm.some((sample) => sample !== 0)).toBe(true);
  });
});

describe("voice probe against a fake realtime socket", () => {
  it("dry-run: ready, binary reply, first-audio latency", async () => {
    const fake = await startFakeRealtimeServer({ firstAudioMs: 80 });
    cleanups.push(() => fake.stop());
    const result = await runVoiceProbe({
      base: fake.base,
      botId: fake.botId,
      auth: { kind: "none" },
      language: "fr",
      locale: "fr-CA",
      threadId: "t-1",
      syntheticMs: 240,
      timeoutMs: 10_000,
    });
    expect(result.ready).toBe(true);
    expect(result.path).toBe("realtime");
    expect(result.frames).toContain("ready");
    expect(result.binaryChunks > 0 || result.firstAudioMs != null).toBe(true);
    expect(result.firstAudioMs).toBeTypeOf("number");
    expect(probePassed(result)).toBe(true);
  });

  it("dry-run with --interrupt receives clear", async () => {
    const fake = await startFakeRealtimeServer({ firstAudioMs: 40, replyChunks: 40 });
    cleanups.push(() => fake.stop());
    const result = await runVoiceProbe({
      base: fake.base,
      botId: fake.botId,
      auth: { kind: "none" },
      interrupt: true,
      syntheticMs: 240,
      timeoutMs: 10_000,
    });
    expect(result.interruptSent).toBe(true);
    expect(result.clearReceived).toBe(true);
    expect(probePassed(result)).toBe(true);
  });

  it("CLI --dry-run writes a JSON report and exits 0", async () => {
    const out = reportPath("probe-dry-run.json");
    const code = await main(["--dry-run", "--interrupt", "--out", out], {});
    expect(code).toBe(0);
    const report = readReport(out);
    expect(report.version).toBe(2);
    expect(report.dryRun).toBe(true);
    expect(report.outcome).toBe("proven");
    expect(report.proven).toBe(true);
    expect(report.passed).toBe(true);
    expect(report.unproven).toBe(false);
    expect(report.unprovenReason).toBeUndefined();
    expect(report.result.ready).toBe(true);
    expect(report.result.clearReceived).toBe(true);
  });
});

describe("the bot status precheck (#6421)", () => {
  it("names a bot the session cannot see instead of a bare refused upgrade", async () => {
    const asked: string[] = [];
    const result = await runVoiceProbe({
      base: "https://hosted.example.test",
      botId: "b-gone",
      auth: { kind: "none" },
      checkBotStatus: true,
      fetchStatus: async (url) => {
        asked.push(url);
        return 404;
      },
      createSocket: () => {
        throw new Error("the socket must not open once the bot is unknown");
      },
    });
    expect(result.unproven).toBe(true);
    expect(result.botStatus).toBe(404);
    expect(result.unprovenReason).toContain("inconnu");
    expect(asked).toEqual(["https://hosted.example.test/api/bots/b-gone/voice/status"]);
  });

  it("a precheck that answers goes on to the call", async () => {
    const fake = await startFakeRealtimeServer({ firstAudioMs: 80 });
    cleanups.push(() => fake.stop());
    const result = await runVoiceProbe({
      base: fake.base,
      botId: fake.botId,
      auth: { kind: "none" },
      language: "fr",
      locale: "fr-CA",
      syntheticMs: 240,
      timeoutMs: 10_000,
      checkBotStatus: true,
      fetchStatus: async () => 200,
    });
    expect(result.botStatus).toBe(200);
    expect(probePassed(result)).toBe(true);
  });
});

describe("a probe that proved nothing never passes", () => {
  it("maps an outcome to its exit code: 0 proven, 1 failed, 2 unproven", () => {
    const proven: VoiceProbeResult = {
      ok: true,
      path: "realtime",
      ready: true,
      firstAudioMs: 40,
      binaryChunks: 3,
      binaryBytes: 6,
      clearReceived: true,
      interruptSent: true,
      frames: ["ready", "first-audio", "clear"],
      urlHost: "hosted.example.test",
    };
    expect(probeOutcome(proven)).toBe("proven");
    expect(probeExitCode(proven)).toBe(0);
    const refused: VoiceProbeResult = {
      ...proven,
      ok: false,
      path: "refused",
      ready: false,
      refused: { code: "realtime_not_configured", error: "No realtime voice." },
      error: "realtime refused (realtime_not_configured)",
    };
    expect(probeOutcome(refused)).toBe("failed");
    expect(probeExitCode(refused)).toBe(1);
    const empty = unprovenResult("hosted.example.test", "no credential");
    expect(probePassed(empty)).toBe(false);
    expect(probeOutcome(empty)).toBe("unproven");
    expect(probeExitCode(empty)).toBe(2);
  });

  it("a remote base with no credential exits 2 and writes the reason", async () => {
    const out = reportPath("remote-unproven.json");
    const captured = captureStderr();
    cleanups.push(captured.restore);
    const code = await main(["--base", "https://hosted.example.test", "--bot", "b-1", "--out", out], {});
    captured.restore();
    expect(code).toBe(2);
    expect(captured.text()).toContain("NON PROUVÉ");
    const report = readReport(out);
    expect(report.outcome).toBe("unproven");
    expect(report.proven).toBe(false);
    expect(report.passed).toBe(false);
    expect(report.unproven).toBe(true);
    expect(report.unprovenReason).toContain("--keychain");
    expect(report.result.urlHost).toBe("hosted.example.test");
  });

  it("a missing probe bot exits 2 with the flag to give", async () => {
    const out = reportPath("no-bot.json");
    const captured = captureStderr();
    cleanups.push(captured.restore);
    const code = await main(["--base", "http://127.0.0.1:9", "--out", out], {});
    captured.restore();
    expect(code).toBe(2);
    expect(captured.text()).toContain("NON PROUVÉ");
    expect(readReport(out).unprovenReason).toContain("--bot");
  });

  it("a missing keychain item is reported as unproven, by item only", async () => {
    const out = reportPath("keychain-miss.json");
    const code = await main(
      ["--base", "https://hosted.example.test", "--bot", "b-1", "--keychain", "sagax-probe-missing", "--out", out],
      {},
      {
        readKeychain: () => {
          throw new Error("keychain item not found: service=sagax-probe-missing account=sagax-voice-probe");
        },
      },
    );
    expect(code).toBe(2);
    const report = readReport(out);
    expect(report.outcome).toBe("unproven");
    expect(report.unprovenReason).toContain("sagax-probe-missing");
  });

  it("a keychain token is used for the attempt and never printed nor reported", async () => {
    const out = reportPath("keychain-attempt.json");
    const captured = captureStderr();
    cleanups.push(captured.restore);
    // Port 9 (discard) answers nothing: the attempt is real and proves nothing.
    const code = await main(
      ["--base", "https://127.0.0.1:9", "--bot", "b-1", "--keychain", "sagax-probe", "--out", out, "--timeout-ms", "1500"],
      {},
      { readKeychain: () => "keychain-secret-do-not-log" },
    );
    captured.restore();
    expect(code).toBe(2);
    const written = `${captured.text()}${readFileSync(out, "utf8")}`;
    expect(written).not.toContain("keychain-secret-do-not-log");
    expect(readReport(out).outcome).toBe("unproven");
  });

  it("an unknown flag exits 2 with a reason instead of a stack", async () => {
    const captured = captureStderr();
    cleanups.push(captured.restore);
    const code = await main(["--nope"], {});
    captured.restore();
    expect(code).toBe(2);
    expect(captured.text()).toContain("NON PROUVÉ");
    expect(captured.text()).not.toContain("    at ");
  });
});
