// The voice of a call on a chosen speech source: the speech socket, and
// one request a sentence when that socket never opens. Always on the
// call's own source.
import { describe, expect, it, vi } from "vitest";

import { localCallVoice } from "./local-call";
import type { VoiceModeSettings } from "../../../shared/voice-mode";

class Socket {
  readyState = 0;
  binaryType = "blob";
  private listeners: Record<string, Array<(event: unknown) => void>> = {};
  constructor(refuse = false) {
    setTimeout(() => {
      if (refuse) {
        this.readyState = 3;
        for (const cb of this.listeners.error ?? []) cb({});
        return;
      }
      this.readyState = 1;
      for (const cb of this.listeners.message ?? []) cb({ data: JSON.stringify({ type: "ready", sampleRate: 24_000 }) });
    }, 1);
  }
  addEventListener(type: string, cb: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(cb);
  }
  send() {}
  close() {}
}

const voiceOf = (tts: string) => () => ({ voice: "", speed: 1, language: "en", tts, stt: tts, voices: {} }) as unknown as VoiceModeSettings;

describe("the voice of a call on a chosen speech source", () => {
  it("speaks on the call's speech socket, and keeps a computer or model server on its own call", async () => {
    const urls: string[] = [];
    const open = (tts: string) => {
      const wired = localCallVoice({
        botId: "quasar", threadId: () => "thread", voice: voiceOf(tts),
        socket: (url) => {
          urls.push(url);
          return new Socket() as unknown as WebSocket;
        },
      });
      expect(wired.localSpeech).toBe(true);
      return wired.speechSocket!;
    };
    const local = open("server:studio");
    expect(await local.connect()).toBe(true);
    expect(local.streaming).toBe(true);
    const opened = new URL(urls[0]!);
    expect(opened.pathname).toBe("/api/bots/quasar/voice/speech");
    expect(opened.searchParams.get("tts")).toBe("server:studio");
    expect(opened.searchParams.get("localCall")).toBe("1");
    local.close();
    // a hosted voice keeps its silent fallback to the person's other providers
    const hosted = open("openai");
    expect(await hosted.connect()).toBe(true);
    expect(new URL(urls[1]!).searchParams.has("localCall")).toBe(false);
    hosted.close();
  });

  it("always opens the socket, and says one sentence a request when the socket never opens", async () => {
    const post = vi.fn(async (_botId: string, _text: string) => null);
    const wired = localCallVoice({ botId: "quasar", threadId: () => "thread", voice: voiceOf("server:studio"), post });
    expect(wired.speechSocket).not.toBeNull();
    const refused = localCallVoice({
      botId: "quasar", threadId: () => "thread", voice: voiceOf("server:studio"), post,
      socket: () => new Socket(true) as unknown as WebSocket,
    }).speechSocket!;
    expect(await refused.connect()).toBe(false);
    expect(refused.streaming).toBe(false);
    await refused.speak("quasar", "Hello again.", voiceOf("server:studio")(), "thread");
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]![1]).toBe("Hello again.");
  });
});
