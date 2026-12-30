import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordEvents } from "../testing/events.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

afterEach(() => { vi.unstubAllGlobals(); });

describe("OpenAI-compatible audio input", () => {
  // ENG-07: a model that understands audio receives the recording itself;
  // a model that does not keeps the transcript it had.
  it("sends a recording only to a model whose listing says it listens", async () => {
    const directory = mkdtempSync(join(tmpdir(), "compat-audio-input-"));
    const path = join(directory, "note.mp3");
    const bytes = Buffer.from("id3-fake-recording-bytes", "utf8");
    writeFileSync(path, bytes);
    const data = bytes.toString("base64");
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/models")) return Response.json({ data: [
        { id: "words/alpha", architecture: { input_modalities: ["text"] } },
        { id: "ears/beta", architecture: { input_modalities: ["text", "audio"] } },
        { id: "ears/flat", input_modalities: ["text", "audio"] },
        { id: "ears/dev", modalities: { input: ["text", "audio"] } },
        { id: "quiet/gamma" },
      ] });
      request = init;
      return new Response('data: {"choices":[{"delta":{"content":"Heard"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } });
    }));
    const instance = await OpenAICompatDriver.create({
      instanceId: "compat-audio-input", displayName: "Router", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY", model: "ears/beta" }),
      environment: { TEST_KEY: "placeholder" },
    });
    try {
      await instance.refreshModels?.();
      expect(instance.adapter.capabilities.nativeAudioInput).toBe(true);
      for (const [index, { model, hears }] of [
        { model: "words/alpha", hears: false },
        { model: "ears/beta", hears: true },
        { model: "ears/flat", hears: true },
        { model: "ears/dev", hears: true },
        // A row that names no modalities is unknown: the transcript stands.
        { model: "quiet/gamma", hears: false },
      ].entries()) {
        const recorder = recordEvents(instance.adapter);
        try {
          await instance.adapter.sendTurn({ threadId: `audio-input-${index}`, text: "What is said?", model,
            audios: [{ path, mime: "audio/mpeg", bytes: bytes.length }] });
          expect(await recorder.until((event) => event.type === "turn.completed")).toMatchObject({ ok: true });
          const content = JSON.parse(String(request?.body)).messages.at(-1).content;
          if (hears) expect(content, model).toContainEqual({ type: "input_audio", input_audio: { data, format: "mp3" } });
          else {
            expect(content, model).toEqual(expect.stringContaining("What is said?"));
            expect(JSON.stringify(content), model).not.toContain("input_audio");
          }
        } finally { recorder.stop(); }
      }
    } finally {
      await instance.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});