import { describe, expect, it, vi } from "vitest";

import * as grok from "./grok.ts";
import { createFishVoice } from "./fish-voice.ts";
import { createElevenLabsVoice } from "./elevenlabs-voice.ts";

describe("ElevenLabs read-aloud alignment", () => {
  it("requests character timing and keeps the original voice, speech settings and credential", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
      audio_base64: Buffer.from([65, 66]).toString("base64"),
      alignment: { characters: ["É", " ", "𐐀"], character_start_times_seconds: [0, 0.1879, 0.5] },
    }));
    const adapter = createElevenLabsVoice({ api: "https://voice.example.test/v1", model: "fixture-model", fetch });
    const clip = await adapter.synthesize("É 𐐀", "nimbus", "fixture-key", { alignment: true, speed: 1.1, language: "fr-CA" });
    expect(Array.from(clip.bytes)).toEqual([65, 66]);
    expect(clip.alignment).toEqual([0, 0.188, 0.5, 0.5]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://voice.example.test/v1/text-to-speech/nimbus/with-timestamps?output_format=mp3_44100_64");
    expect(init).toMatchObject({ headers: { "xi-api-key": "fixture-key" }, redirect: "error" });
    expect(JSON.parse(String(init?.body))).toEqual({ text: "É 𐐀", model_id: "fixture-model", language_code: "fr", voice_settings: { speed: 1.1 } });
  });

  it("uses ordinary audio on the same voice and credential when a relay lacks the optional endpoint", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([65, 66])));
    const adapter = createElevenLabsVoice({ api: "https://voice.example.test/v1", fetch });
    const clip = await adapter.synthesize("Bonjour", "nimbus", "fixture-key", { alignment: true });
    expect(Array.from(clip.bytes)).toEqual([65, 66]);
    expect(clip.alignment).toBeUndefined();
    expect(fetch.mock.calls[1]?.[0]).toBe("https://voice.example.test/v1/text-to-speech/nimbus/stream?output_format=mp3_44100_64");
    expect(fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("xi-api-key"))).toEqual(["fixture-key", "fixture-key"]);
  });
});

describe("xAI read-aloud alignment", () => {
  it("decodes the timed response on the same voice and credential", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
      audio: Buffer.from([65, 66]).toString("base64"),
      audio_timestamps: { graph_chars: ["G", "o"], graph_times: [[0.1, 0.2], [0.2, 0.3]] },
    }));
    vi.stubGlobal("fetch", fetch);
    try {
      const clip = await grok.synthesize("Go", "ara", "fixture-key", { alignment: true });
      expect(Array.from(clip.bytes)).toEqual([65, 66]);
      expect(clip.alignment).toEqual([0.1, 0.2]);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0]!;
      expect(String(url)).toMatch(/\/v1\/tts$/);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-key");
      expect(JSON.parse(String(init?.body))).toMatchObject({ voice_id: "ara", with_timestamps: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Fish Audio read-aloud alignment", () => {
  it("collects audio chunks and the latest alignment for each text chunk", async () => {
    const event = (bytes: string, chunk: number, offset: number, segments: Array<{ text: string; start: number }>) =>
      `data: ${JSON.stringify({ audio_base64: Buffer.from(bytes).toString("base64"), chunk_seq: chunk, chunk_audio_offset_sec: offset, alignment: { segments } })}\n\n`;
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(
      event("A", 0, 0, [{ text: "Go", start: 0.3 }])
      + event("B", 0, 0, [{ text: "Go", start: 0.1 }])
      + event("C", 1, 0.8, [{ text: "Nimbus", start: 0.2 }]),
      { headers: { "content-type": "text/event-stream" } },
    ));
    const adapter = createFishVoice({ api: "https://voice.example.test", model: () => "s2.1-pro-free", fetch });
    const clip = await adapter.synthesize!("Go Nimbus", "nimbus", "fixture-key", { alignment: true });
    expect(Buffer.from(clip.bytes).toString()).toBe("ABC");
    expect([clip.alignment?.[0], clip.alignment?.[3]]).toEqual([0.1, 1]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://voice.example.test/v1/tts/stream/with-timestamp");
    expect(init).toMatchObject({ headers: { authorization: "Bearer fixture-key", model: "s2.1-pro-free" } });
    expect(JSON.parse(String(init?.body))).toMatchObject({ text: "Go Nimbus", reference_id: "nimbus" });
  });
});
