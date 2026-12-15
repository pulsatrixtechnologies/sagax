import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});

import { callBackupRoute, callVoiceRoute, forgetVoiceModeStatus, refreshVoiceMode, voiceModeCheckNow } from "@/lib/voice-mode/api";
import { voiceUnavailableView } from "./VoiceModeCallButton";

const ready = (status: Record<string, unknown>) => ({ state: "ready" as const, status: { provider: "xai" as const, organization: true, ...status } as never });

describe("voice mode call button on an organization server", () => {
  it("opens the bar when the server says the realtime voice serves the speaker (no popover)", () => {
    expect(voiceUnavailableView(ready({ available: true, realtime: true, via: "org-key" }))).toBeNull();
  });

  it.each(["computer", "server:studio"] as const)("routes a selected %s through the local call with or without a realtime key", (tts) => {
    const settings = { voice: "", speed: 1, language: "auto", tts } as const;
    for (const realtime of [true, false]) {
      const check = ready({ available: true, realtime, providers: { tts: [tts], stt: [tts] } });
      expect(callVoiceRoute(check.status, "quasar", settings)).toEqual({ kind: "local", tts, stt: tts, canFallback: realtime, duplex: false });
      expect(voiceUnavailableView(check, { botId: "quasar", settings })).toBeNull();
    }
    const status = ready({ available: true, realtime: true, providers: { tts: ["xai"], stt: ["xai"] } }).status;
    // nothing offered speaks the picked source: the call keeps the realtime
    // voice, and the pill names the source that could not serve (#6331)
    // Changed for D-20261215-007: the flag was inverted (#6439), so the pill
    // stayed silent here and said "not reachable" on every Auto call; it now
    // names the picked source that could not serve, as this comment says.
    expect(callVoiceRoute(status, "quasar", settings)).toEqual({ kind: "realtime", localUnavailable: true });
    expect(callVoiceRoute(status, "quasar", { ...settings, tts: "auto" })).toEqual({ kind: "realtime", localUnavailable: false });
    expect(callVoiceRoute(status, "quasar", { ...settings, tts: "xai" })).toEqual({ kind: "local", tts: "xai", stt: "xai", canFallback: true, duplex: false });
    // the server says it runs the full-duplex call path: the call may use it
    expect(callVoiceRoute(Object.assign({}, status, { duplex: true }), "quasar", { ...settings, tts: "xai" })).toMatchObject({ kind: "local", duplex: true });
  });

  it("starts the call on the backup the person chose when the primary cannot serve (D-20261215-007)", () => {
    const settings = { voice: "", speed: 1, language: "auto", ttsBackup: "computer", sttBackup: "computer" } as const;
    const providers = { tts: ["xai", "computer"], stt: ["xai", "computer"] };
    const backup = { kind: "local", tts: "computer", stt: "computer", canFallback: false, duplex: false };
    // Auto speaks first on the realtime voice; the computer waits behind it
    const auto = callVoiceRoute(ready({ available: true, realtime: true, tts: "xai", stt: "xai", providers }).status, "quasar", settings);
    expect(auto).toEqual({ kind: "realtime", localUnavailable: false, backup });
    // the realtime voice refused the call (no credits, a refused key): the computer takes it, never twice
    expect(callBackupRoute(auto, "realtime_key_refused")).toEqual(backup);
    expect(callBackupRoute(auto, "realtime_unreachable")).toEqual(backup);
    expect(callBackupRoute(auto, "microphone")).toBeNull();
    expect(callBackupRoute(backup as never, "realtime_key_refused")).toBeNull();
    // the server already names the computer first (the primary was refused lately): the call starts on it
    expect(callVoiceRoute(ready({ available: true, realtime: true, tts: "computer", stt: "computer", providers }).status, "quasar", settings)).toEqual(backup);
    // no realtime voice at all: the backup serves
    expect(callVoiceRoute(ready({ available: true, realtime: false, tts: "computer", providers }).status, "quasar", settings)).toEqual(backup);
    // a bot on the computer itself: the person's backup is that same voice, so none;
    // its ears stay Auto's (the server hears on the backup when they give way)
    expect(callVoiceRoute(ready({ available: true, realtime: true, tts: "computer", stt: "xai", providers }).status, "quasar", { ...settings, bots: { quasar: { tts: "computer" } } }))
      .toEqual({ kind: "local", tts: "computer", stt: "xai", canFallback: true, duplex: false });
    // the computer is not reachable now: the realtime voice as before, with nothing to fall back to
    expect(callVoiceRoute(ready({ available: true, realtime: true, providers: { tts: ["xai"], stt: ["xai"] } }).status, "quasar", settings)).toEqual({ kind: "realtime", localUnavailable: false });
  });

  it("offers a single unreachable notice and retry if a local source has no realtime fallback", () => {
    const settings = { voice: "", speed: 1, language: "auto", tts: "computer" } as const;
    const check = ready({ available: false, refusal: { cause: "no_credentials" } });
    expect(voiceUnavailableView(check, { settings })).toMatchObject({
      lines: ["The selected provider is not reachable. Check its connection."],
      actions: ["retry"],
    });
  });

  it("uses the available transcription source for a speech-only server", () => {
    const tts = "server:studio" as const;
    const settings = { voice: "", speed: 1, language: "auto", tts } as const;
    const status = ready({ available: true, realtime: true, stt: "openai", providers: { tts: [tts], stt: ["openai"] } }).status;
    expect(callVoiceRoute(status, "quasar", settings)).toMatchObject({ kind: "local", tts, stt: "openai" });
  });

  // #6331 (D-20261130-012): OpenAI and ElevenLabs speak the call's replies
  it("routes a selected OpenAI or ElevenLabs voice through the call with its own voice and a transcription source", () => {
    for (const [tts, voice] of [["openai", "cedar"], ["elevenlabs", "abby"]] as const) {
      const settings = { voice: "", speed: 1, language: "auto", tts, voices: { [tts]: voice } } as const;
      const status = ready({ available: true, realtime: true, stt: "openai", providers: { tts: ["xai", tts], stt: ["xai", "openai"] } }).status;
      expect(callVoiceRoute(status, "quasar", settings)).toEqual({ kind: "local", tts, stt: "openai", canFallback: true, duplex: false });
      expect(voiceUnavailableView(ready({ available: true, realtime: true, stt: "openai", providers: { tts: ["xai", tts], stt: ["xai", "openai"] } }), { botId: "quasar", settings })).toBeNull();
    }
  });

  it("keeps the selected transcription provider when one was picked, else the resolved one", () => {
    const settings = { voice: "", speed: 1, language: "auto", tts: "elevenlabs", stt: "openai" } as const;
    const status = ready({ available: true, realtime: true, stt: "xai", providers: { tts: ["elevenlabs"], stt: ["xai", "openai"] } }).status;
    expect(callVoiceRoute(status, "quasar", settings)).toMatchObject({ kind: "local", tts: "elevenlabs", stt: "openai" });
    const auto = { voice: "", speed: 1, language: "auto", tts: "elevenlabs" } as const;
    expect(callVoiceRoute(status, "quasar", auto)).toMatchObject({ kind: "local", tts: "elevenlabs", stt: "xai" });
  });

  it("shows the access card of the person's missing key when nothing serves them", () => {
    const settings = { voice: "", speed: 1, language: "auto", tts: "elevenlabs" } as const;
    const check = ready({ available: false, refusal: { cause: "no_credentials" } });
    expect(callVoiceRoute(check.status, "quasar", settings)).toBeNull();
    expect(voiceUnavailableView(check, { botId: "quasar", settings })).toMatchObject({ cause: "no_credentials" });
  });

  it("explains how to configure the realtime voice for a cloud call", () => {
    const view = voiceUnavailableView(ready({ available: true, via: "org-key" }))!;
    expect(view.cause).toBe("realtime");
    expect(view.lines).toEqual(["Add an xAI key in Settings > Providers. Grok voice uses it."]);
    expect(view.actions).toEqual(["open-connections"]);
  });

  // #4360: the xAI key lives in Settings > Providers, where the button opens
  it("points to Settings > Providers for the xAI key, on a server with or without an organization", () => {
    for (const organization of [true, false]) {
      const view = voiceUnavailableView(ready({ available: true, via: "org-key", organization }))!;
      expect(view.lines.join(" ")).toContain("Settings > Providers");
      expect(view.lines.join(" ")).not.toContain("Settings > Voice");
    }
  });

  it("shows the speaker's private access card, never the legacy This computer gate", () => {
    const view = voiceUnavailableView(ready({ available: false, refusal: { cause: "no_credentials", keysUrl: "https://keys.example.test" } }))!;
    expect(view.lines).toEqual(["Voice mode needs an xAI key. Add one in Settings > Providers."]);
    expect(view.actions).toEqual(["add-key"]);
    expect(JSON.stringify(view)).not.toMatch(/This computer|on-device|your Mac/);
  });

  it("adds the organization's key hint and Open Settings > Connections for an admin only", () => {
    const view = voiceUnavailableView(ready({ available: false, refusal: { cause: "no_credentials", admin: true } }))!;
    expect(view.lines).toEqual([
      "Voice mode needs an xAI key. Add one in Settings > Providers.",
      "As an admin, you can also set the organization's key in Settings > Connections.",
    ]);
    expect(view.actions).toEqual(["open-connections"]);
  });

  it("says when the server is still answering or could not answer, with a retry", () => {
    expect(voiceUnavailableView({ state: "loading" })!.cause).toBe("loading");
    const failed = voiceUnavailableView({ state: "error", error: "HTTP 502", missing: false })!;
    expect(failed.lines[0]).toContain("HTTP 502");
    expect(failed.actions).toEqual(["retry"]);
    expect(voiceUnavailableView(ready({ available: false, refusal: { cause: "payer_disabled" } }))!.actions).toEqual([]);
  });

  it("a room says voice mode talks with one bot at a time", () => {
    expect(voiceUnavailableView({ state: "loading" }, { group: true })!.cause).toBe("group");
  });

  it("asks the server again at each refresh, so a key added meanwhile counts at once", async () => {
    forgetVoiceModeStatus();
    const answers = [ready({ available: false, refusal: { cause: "no_credentials" } }), ready({ available: true, via: "org-key" })];
    const run = vi.fn(async () => answers.shift()!);
    expect(voiceModeCheckNow("b1").state).toBe("loading");
    await refreshVoiceMode("b1", run);
    expect(voiceModeCheckNow("b1")).toMatchObject({ state: "ready", status: { available: false } });
    await refreshVoiceMode("b1", run);
    expect(voiceModeCheckNow("b1")).toMatchObject({ state: "ready", status: { available: true } });
    expect(run).toHaveBeenCalledTimes(2);
  });
});
