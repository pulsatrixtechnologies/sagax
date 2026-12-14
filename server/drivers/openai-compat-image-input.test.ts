import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordEvents } from "../testing/events.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

afterEach(() => { vi.unstubAllGlobals(); });

describe("OpenAI-compatible image input", () => {
  // upstream #8158: a model whose listing says it reads text only was still
  // sent the picture, and the provider refused the whole turn.
  it("sends a picture only to a model whose listing does not say text only", async () => {
    const directory = mkdtempSync(join(tmpdir(), "compat-image-input-"));
    const path = join(directory, "sketch.png");
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBv0AAAAASUVORK5CYII=";
    writeFileSync(path, Buffer.from(png, "base64"));
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/models")) return Response.json({ data: [
        { id: "words/alpha", architecture: { input_modalities: ["text"] } },
        { id: "sight/beta", architecture: { input_modalities: ["text", "image"] } },
        { id: "quiet/gamma" },
      ] });
      request = init;
      return new Response('data: {"choices":[{"delta":{"content":"Seen"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } });
    }));
    const instance = await OpenAICompatDriver.create({
      instanceId: "compat-image-input", displayName: "Router", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY", model: "sight/beta" }),
      environment: { TEST_KEY: "placeholder" },
    });
    try {
      await instance.refreshModels?.();
      for (const [index, { model, sees }] of [
        { model: "words/alpha", sees: false },
        { model: "sight/beta", sees: true },
        // A row that names no input kinds is unknown: the picture still goes.
        { model: "quiet/gamma", sees: true },
      ].entries()) {
        const recorder = recordEvents(instance.adapter);
        try {
          await instance.adapter.sendTurn({ threadId: `image-input-${index}`, text: "Describe", model,
            images: [{ path, mime: "image/png", bytes: Buffer.from(png, "base64").length }] });
          expect(await recorder.until((event) => event.type === "turn.completed")).toMatchObject({ ok: true });
          const content = JSON.parse(String(request?.body)).messages.at(-1).content;
          if (sees) expect(content, model).toContainEqual({ type: "image_url", image_url: { url: `data:image/png;base64,${png}` } });
          else expect(content, model).toEqual(expect.stringContaining("Describe\n\n"));
        } finally { recorder.stop(); }
      }
    } finally {
      await instance.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
