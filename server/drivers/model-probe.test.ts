import { afterEach, expect, it, vi } from "vitest";
import { OpenAICompatDriver } from "./openai-compat.ts";

afterEach(() => vi.unstubAllGlobals());

it.each(["oversized", "error", "managed"])("cancels an unread %s model response", async (kind) => {
  const cancel = vi.fn();
  vi.stubGlobal("fetch", async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(kind === "oversized" ? 16 * 1024 * 1024 + 1 : 1)); },
    cancel,
  }), { status: kind === "error" ? 403 : 200 }));
  await OpenAICompatDriver.create({
    instanceId: "demo", displayName: "Demo", enabled: true, environment: {},
    config: OpenAICompatDriver.decodeConfig({
      url: "http://127.0.0.1:9/v1", apiKeyEnv: "DEMO_API_KEY", allowNoKey: true,
      personal: true, managedModels: kind === "managed" ? ["demo"] : undefined,
    }),
  });
  await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
});
