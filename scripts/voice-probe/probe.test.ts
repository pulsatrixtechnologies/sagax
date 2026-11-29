import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { pcmFrames, syntheticBonjourPcm } from "./audio.ts";
import { isRemoteBase, resolveProbeAuth } from "./auth.ts";
import { main, parseVoiceProbeArgs, redactProbeResult } from "./cli.ts";
import { startFakeRealtimeServer } from "./fake-ws.ts";
import { probePassed, runVoiceProbe } from "./probe.ts";
import { voiceProbeRealtimeUrl } from "./url.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const step of cleanups.splice(0).reverse()) await step();
});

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
    const dir = mkdtempSync(join(tmpdir(), "voice-probe-out-"));
    const out = join(dir, "probe-dry-run.json");
    const code = await main(["--dry-run", "--interrupt", "--out", out], {});
    expect(code).toBe(0);
    const report = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(out, "utf8"))) as {
      passed: boolean;
      dryRun: boolean;
      result: { ready: boolean; clearReceived: boolean };
    };
    expect(report.dryRun).toBe(true);
    expect(report.passed).toBe(true);
    expect(report.result.ready).toBe(true);
    expect(report.result.clearReceived).toBe(true);
  });

  it("remote without test env skips instead of crashing", async () => {
    const code = await main(["--base", "https://example.test", "--bot", "b-1"], {});
    expect(code).toBe(0);
  });
});
