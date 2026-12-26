import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modelReadsPictures } from "../../shared/picture-read.ts";
import { checkedPhotoModel } from "../bots/photo-model.ts";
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

  // #10557: the row carries the fact, so the photo menu and the saved photo model see it
  it("marks a listed text-only model as one that reads no pictures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [
      { id: "words/alpha", architecture: { input_modalities: ["text"] } },
      { id: "words/flat", input_modalities: ["text"] },
      { id: "sight/beta", architecture: { input_modalities: ["text", "image"] } },
      { id: "quiet/gamma" },
    ] })));
    const instance = await OpenAICompatDriver.create({
      instanceId: "compat-text-only", displayName: "Router", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY", model: "sight/beta" }),
      environment: { TEST_KEY: "placeholder" },
    });
    try {
      await instance.refreshModels?.();
      const engine = { instanceId: instance.instanceId, images: true, models: instance.models };
      const check = (model: string) => checkedPhotoModel({ instanceId: engine.instanceId, model }, {
        checked: () => ({ ok: true, selection: { instanceId: engine.instanceId, model } }),
        engine: () => engine,
      });
      for (const model of ["words/alpha", "words/flat"]) {
        expect(check(model), model).toMatchObject({ ok: false, status: 400 });
        expect(modelReadsPictures(instance.models.options.find((option) => option.id === model)), model).toBe(false);
      }
      for (const model of ["sight/beta", "quiet/gamma"]) expect(check(model), model).toMatchObject({ ok: true });
    } finally {
      await instance.dispose();
    }
  });

  // #10557: an empty list on the row itself announces nothing, as announcedAudioFacts
  // reads an empty list: the model stays offered, stays pickable as the photo model
  // and keeps the picture, which is what it did before the row was read at the root.
  it("takes an empty root modality list as nothing announced", async () => {
    const directory = mkdtempSync(join(tmpdir(), "compat-empty-modality-"));
    const path = join(directory, "sketch.png");
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBv0AAAAASUVORK5CYII=";
    writeFileSync(path, Buffer.from(png, "base64"));
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/models")) return Response.json({ data: [
        { id: "blank/alpha", input_modalities: [] },
        { id: "words/beta", input_modalities: ["text"] },
        { id: "sight/gamma", input_modalities: ["text", "image"] },
      ] });
      request = init;
      return new Response('data: {"choices":[{"delta":{"content":"Seen"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } });
    }));
    const instance = await OpenAICompatDriver.create({
      instanceId: "compat-empty-modality", displayName: "Router", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY", model: "sight/gamma" }),
      environment: { TEST_KEY: "placeholder" },
    });
    try {
      await instance.refreshModels?.();
      const engine = { instanceId: instance.instanceId, images: true, models: instance.models };
      const check = (model: string) => checkedPhotoModel({ instanceId: engine.instanceId, model }, {
        checked: () => ({ ok: true, selection: { instanceId: engine.instanceId, model } }),
        engine: () => engine,
      });
      for (const model of ["blank/alpha", "sight/gamma"]) {
        expect(check(model), model).toMatchObject({ ok: true });
        expect(modelReadsPictures(engine.models.options.find((option) => option.id === model)), model).not.toBe(false);
      }
      expect(check("words/beta")).toMatchObject({ ok: false, status: 400 });
      const recorder = recordEvents(instance.adapter);
      try {
        await instance.adapter.sendTurn({ threadId: "empty-modality", text: "Describe", model: "blank/alpha",
          images: [{ path, mime: "image/png", bytes: Buffer.from(png, "base64").length }] });
        expect(await recorder.until((event) => event.type === "turn.completed")).toMatchObject({ ok: true });
      } finally { recorder.stop(); }
      expect(JSON.parse(String(request?.body)).messages.at(-1).content).toContainEqual({ type: "image_url", image_url: { url: `data:image/png;base64,${png}` } });
    } finally {
      await instance.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
