import { describe, expect, it, vi } from "vitest";
import { noisyPng } from "../testing/noisy-png.ts";
import { desktopBridgeOperation } from "./desktop-bridge.ts";
import { DESKTOP_MODEL_TOO_LARGE, fitDesktopChatBody, fittedPhotoCount } from "./desktop-chat-body.ts";
import * as modelImage from "../models/model-image.ts";
import { personWord } from "../people/person-words.ts";

describe("the desktop chat request", () => {
  it("carries an unmodified multilingual conversation within its published window or an unknown window", async () => {
    const raw = Buffer.from(JSON.stringify({ model: "local", messages: [{ role: "user", content: "Québec ".repeat(160_000) }] }, null, 2));
    expect(raw.length).toBeGreaterThan(1_000_000);
    const window = (model: string) => model === "local" ? 262_144 : 0;
    for (const context of [window, () => undefined]) {
      expect(await fitDesktopChatBody(raw, context)).toEqual({ json: raw.toString("utf8") });
    }
    expect(await fitDesktopChatBody(raw, () => 4096)).toEqual({ status: 413, error: DESKTOP_MODEL_TOO_LARGE });
    const operation = { action: "local_model", http_method: "POST", json: raw.toString("utf8") };
    for (const http_path of ["/messages", "/chat/completions"]) expect(desktopBridgeOperation.safeParse({ ...operation, http_path }).success).toBe(true);
    for (const http_path of ["/models", "/images/generations", "/audio/speech"]) expect(desktopBridgeOperation.safeParse({ ...operation, http_path }).success).toBe(false);
  });

  it("fits an inline Anthropic tool-result photo and preserves other provider fields", async () => {
    const photo = noisyPng(1900, 1300, 2).toString("base64");
    const url = "https://example.test/photo.png";
    const content = [
      { type: "tool_result", tool_use_id: "capture", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: photo } }] },
      { type: "image_url", image_url: { url, detail: "low" } },
      { type: "text", text: "Use the picture from the tool." },
    ];
    const result = await fitDesktopChatBody(Buffer.from(JSON.stringify({ messages: [{ content }], stream: true })), () => 2048);
    if (!("json" in result)) throw new Error(result.error);
    const request = JSON.parse(result.json);
    const [tool, remote, text] = request.messages[0].content;
    expect(tool).toMatchObject({ type: "tool_result", tool_use_id: "capture" });
    expect(tool.content[0].source.data.length).toBeLessThanOrEqual(1_000_000);
    expect(tool.content[0].source.media_type).toBe("image/png");
    expect(remote).toEqual(content[1]);
    expect(text).toEqual(content[2]);
    expect(request.stream).toBe(true);
  });

  it("fits each earlier photo once: the next turns read it back by its fingerprint", async () => {
    const photo = noisyPng(1700, 1200, 3).toString("base64");
    const turn = (step: number) => Buffer.from(JSON.stringify({ model: "local", messages: [
      { role: "user", content: [{ type: "image_url", image_url: { url: `data:image/png;base64,${photo}` } }, { type: "text", text: "What is this?" }] },
      ...Array.from({ length: step }, (_, index) => ({ role: "user", content: `Turn ${index}` })),
    ] }));
    const fit = vi.spyOn(modelImage, "fitImageForModel");
    const before = fittedPhotoCount();
    const first = await fitDesktopChatBody(turn(0), () => 262_144);
    const second = await fitDesktopChatBody(turn(1), () => 262_144);
    if (!("json" in first) || !("json" in second)) throw new Error("expected fitted chats");
    expect(fit).toHaveBeenCalledTimes(1);
    expect(fittedPhotoCount()).toBe(before + 1);
    const url = (json: string) => JSON.parse(json).messages[0].content[0].image_url.url as string;
    expect(url(second.json)).toBe(url(first.json));
    expect(url(first.json).length).toBeLessThanOrEqual(1_000_100);
    fit.mockRestore();
  });

  it("says a refusal in the reader's language", async () => {
    const raw = Buffer.from(JSON.stringify({ model: "local", messages: [{ role: "user", content: "x".repeat(1_100_000) }] }));
    expect(await fitDesktopChatBody(raw, () => 4096, "fr")).toEqual({ status: 413, error: personWord("fr", "chat.error.localModelTooLarge") });
    expect(personWord("fr", "chat.error.localModelTooLarge")).not.toBe(DESKTOP_MODEL_TOO_LARGE);
    expect(await fitDesktopChatBody(Buffer.from(`[${"1,".repeat(600_000)}1]`), () => undefined, "fr")).toEqual({ status: 400, error: personWord("fr", "localModels.proxy.notJson") });
  });
});
