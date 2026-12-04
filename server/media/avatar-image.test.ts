import { describe, expect, it, vi } from "vitest";

import { chatImageCredentials, imageKeyCandidate, openaiKeyImage } from "./chat-image.ts";

import {
  avatarDirectionRefusal,
  avatarGenerationStateMatches,
  avatarGenerationPrompt,
  avatarGenerationRequestSchema,
  avatarImageStatus,
  generateAvatarImage,
  snapshotAvatarGenerationState,
} from "./avatar-image.ts";

const BOT = { name: "Scout", title: "Research agent", description: "Finds evidence quickly." };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const WEBP = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const OPENAI = { imageGen: { key: "sk-image" } };
const ALL_KEYS = {
  imageGen: { key: "openai-secret", customApiKey: "custom-secret", customUrl: "http://127.0.0.1:20128/v1", customModel: "gateway/model" },
  xai: { key: "xai-secret" },
};

function imageResponse(bytes = PNG): Response {
  return new Response(JSON.stringify({ data: [{ b64_json: bytes.toString("base64") }] }), {
    status: 200, headers: { "content-type": "application/json" },
  });
}

describe("avatar image generation", () => {
  it.each([404, 405, 501, 503])("uses the next avatar source when the computer generation endpoint answers HTTP %i", async (status) => {
    const computer = imageKeyCandidate({ provider: "computer", baseUrl: "http://computer.example.test/v1", model: "canvas" }, "computer");
    const hosted = imageKeyCandidate(openaiKeyImage("demo"), "server");
    const fetch = vi.fn(async (url: Parameters<typeof globalThis.fetch>[0]) =>
      String(url).startsWith(computer.credential.baseUrl) ? new Response("not available", { status }) : imageResponse());
    await expect(generateAvatarImage({ credentials: [computer, hosted] }, BOT, "Green", fetch)).resolves.toMatchObject({ mime: "image/png" });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      computer.credential.baseUrl + "/images/generations", hosted.credential.baseUrl + "/images/generations",
    ]);
  });

  it("bounds free-form direction and keeps the crop brief", () => {
    expect(avatarGenerationRequestSchema.safeParse({ prompt: "x".repeat(401) }).success).toBe(false);
    const prompt = avatarGenerationPrompt(BOT, "navy owl with a brass compass");
    expect(prompt).toContain("center 70%");
    expect(prompt).toContain('"navy owl with a brass compass"');
    expect(prompt).toContain("No words");
  });

  it("detects an avatar edit made after generation starts", () => {
    const mutable = { avatarUrl: "/api/attachments/old.webp", avatarCrop: "circle" as const };
    const initial = snapshotAvatarGenerationState(mutable);

    mutable.avatarUrl = "/api/attachments/new.webp";

    expect(avatarGenerationStateMatches(initial, mutable)).toBe(false);
    expect(initial).toEqual({ avatarUrl: "/api/attachments/old.webp", avatarCrop: "circle" });
  });

  it("refuses a generated image of a real person and does not call the provider", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse(WEBP));
    expect(avatarDirectionRefusal("a blue owl")).toBeNull();
    await expect(generateAvatarImage(OPENAI, BOT, "photo of a coworker", fetchMock)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses one low-quality square GPT Image 2 request and decodes WebP bytes", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse(WEBP));

    const result = await generateAvatarImage(OPENAI, BOT, "blue robot", fetchMock);
    expect(result).toEqual({ bytes: WEBP, mime: "image/webp" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer sk-image" });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "gpt-image-2",
      prompt: avatarGenerationPrompt(BOT, "blue robot"),
      size: "1024x1024",
      quality: "low",
      output_format: "webp",
    });
  });

  it("uses the xAI key only at the fixed Grok endpoint and recognizes JPEG", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse(JPEG));
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "xai" as const } };

    await expect(generateAvatarImage(cfg, BOT, "owl", fetchMock)).resolves.toEqual({ bytes: JPEG, mime: "image/jpeg" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.x.ai/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer xai-secret" });
    expect(JSON.stringify(init)).not.toContain("openai-secret");
    expect(JSON.stringify(init)).not.toContain("custom-secret");
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "grok-imagine-image-2.0", prompt: avatarGenerationPrompt(BOT, "owl"),
      response_format: "b64_json", aspect_ratio: "1:1",
    });
  });

  it("generates on the person's Grok account with no xAI key, on the CLI host, no key message (#5223)", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse(JPEG));
    // provider xai, no xai key at all, only the person's connected account
    const cfg = { imageGen: { provider: "xai" as const }, xaiAccount: "acct-token" };

    await expect(generateAvatarImage(cfg, BOT, "owl", fetchMock)).resolves.toEqual({ bytes: JPEG, mime: "image/jpeg" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://cli-chat-proxy.grok.com/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer acct-token", "x-xai-token-auth": "xai-grok-cli" });
  });

  it("the connected Grok account beats the organization's xAI key (#5223)", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse());
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "xai" as const }, xaiAccount: "acct-token" };

    await generateAvatarImage(cfg, BOT, "owl", fetchMock);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://cli-chat-proxy.grok.com/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer acct-token" });
    expect(JSON.stringify(init)).not.toContain("xai-secret");
  });

  // #5223 review, point 3: the account stands where the chat's rule puts it
  // (chat-image.ts imageChainWithAccount), so the same person with the same
  // settings reaches the same provider on the avatar and in the chat.
  it("a chosen image provider is never overtaken by the account, as in the chat", async () => {
    const hosts = async (cfg: Parameters<typeof generateAvatarImage>[0]) => {
      const fetchMock = vi.fn<typeof fetch>(async () => imageResponse());
      await generateAvatarImage(cfg, BOT, "owl", fetchMock);
      return new URL(String(fetchMock.mock.calls[0]![0])).host;
    };
    const chatHost = async (imageGen: NonNullable<Parameters<typeof generateAvatarImage>[0]["imageGen"]>) => {
      const chain = await chatImageCredentials({
        organization: false, personal: async () => ({ ok: false, error: "no_key" }), solo: async () => undefined,
        account: async () => "acct-token", imageGen, organizationXaiAllowed: () => true, organizationXaiKey: () => "xai-secret",
      });
      return Array.isArray(chain) ? new URL(chain[0]!.credential.baseUrl).host : null;
    };
    const settings: Array<NonNullable<Parameters<typeof generateAvatarImage>[0]["imageGen"]>> = [
      { ...ALL_KEYS.imageGen, provider: "openai" },
      { ...ALL_KEYS.imageGen, provider: "custom" },
      { ...ALL_KEYS.imageGen, provider: "xai" },
      { ...ALL_KEYS.imageGen },
    ];
    for (const imageGen of settings) {
      expect(await hosts({ ...ALL_KEYS, imageGen, xaiAccount: "acct-token" }), `provider ${imageGen.provider ?? "not chosen"}`).toBe(await chatHost(imageGen));
    }
    expect(await hosts({ ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "openai" }, xaiAccount: "acct-token" })).toBe("api.openai.com");
    expect(await hosts({ ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "custom" }, xaiAccount: "acct-token" })).toBe("127.0.0.1:20128");
    expect(await hosts({ ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "xai" }, xaiAccount: "acct-token" })).toBe("cli-chat-proxy.grok.com");
  });

  // #5231: one rule for the chat and the avatar. The person's own keys are in
  // the avatar's chain as in the chat's, a chosen provider leads on both, and
  // with nothing chosen the decided order stands [D-20261120-012].
  it("the same person with the same settings starts on the same credential as in the chat, own keys included (#5231)", async () => {
    const own = async (provider: "xai" | "openai") => (provider === "xai" ? "own-xai-key" : undefined);
    const settings: Array<NonNullable<Parameters<typeof generateAvatarImage>[0]["imageGen"]>> = [
      { ...ALL_KEYS.imageGen, provider: "openai" },
      { ...ALL_KEYS.imageGen, provider: "custom" },
      { ...ALL_KEYS.imageGen, provider: "xai" },
      { ...ALL_KEYS.imageGen },
    ];
    for (const organization of [false, true]) {
      for (const account of ["acct-token", undefined]) {
        for (const imageGen of settings) {
          const credentials = await chatImageCredentials({
            organization, solo: own, personal: async (p) => (p === "xai" ? { ok: true, key: "own-xai-key", fingerprint: "f" } : { ok: false, error: "no_key" }),
            account: async () => account, imageGen, organizationMediaAllowed: () => true, organizationXaiAllowed: () => true, organizationXaiKey: () => "xai-secret",
          });
          const fetchMock = vi.fn<typeof fetch>(async () => imageResponse());
          await generateAvatarImage({ imageGen, credentials }, BOT, "owl", fetchMock);
          const [url, init] = fetchMock.mock.calls[0]!;
          const headers = (init?.headers ?? {}) as Record<string, string>;
          const first = (credentials as Array<{ credential: { baseUrl: string; key?: string } }>)[0]!.credential;
          const label = `${organization ? "organization" : "solo"}, ${account ? "account" : "no account"}, provider ${imageGen.provider ?? "not chosen"}`;
          expect(new URL(String(url)).host, label).toBe(new URL(first.baseUrl).host);
          expect(headers.authorization, label).toBe(`Bearer ${first.key}`);
        }
      }
    }
  });

  it("the person's own xAI key makes their avatar when nothing else of xAI is theirs to use (#5231)", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse(JPEG));
    const credentials = await chatImageCredentials({
      organization: true, solo: async () => undefined,
      personal: async (p) => (p === "xai" ? { ok: true, key: "own-xai-key", fingerprint: "f" } : { ok: false, error: "no_key" }),
      imageGen: { provider: "xai" }, organizationXaiAllowed: () => false, organizationXaiKey: () => "xai-secret",
    });
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, credentials }, BOT, "owl", fetchMock)).resolves.toEqual({ bytes: JPEG, mime: "image/jpeg" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.x.ai/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer own-xai-key" });
    expect(JSON.stringify(init)).not.toContain("xai-secret");
  });

  it("a chosen provider keeps the avatar off the other providers' keys, the person's own included (#5231)", async () => {
    const asked: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (url) => { asked.push(new URL(String(url)).host); return new Response('{"error":"out_of_credits"}', { status: 402 }); });
    const imageGen = { provider: "openai" as const, key: "openai-secret" };
    const credentials = await chatImageCredentials({
      organization: false, solo: async (p) => (p === "xai" ? "own-xai-key" : undefined), personal: async () => ({ ok: false, error: "no_key" }),
      account: async () => "acct-token", imageGen, organizationXaiAllowed: () => true, organizationXaiKey: () => "xai-secret",
    });
    await expect(generateAvatarImage({ imageGen, credentials }, BOT, "owl", fetchMock)).rejects.toMatchObject({ code: "credits" });
    expect(asked).toEqual(["api.openai.com", "cli-chat-proxy.grok.com"]);
  });

  it("a person turned off gets the voice's refusal for their avatar, and no provider is asked (#5231)", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, credentials: { refused: "payer_disabled" }, refusalText: (cause) => `refused: ${cause}` }, BOT, "owl", fetchMock))
      .rejects.toMatchObject({ status: 403, code: "payer_disabled", message: "Your access is turned off in your organization." });
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, credentials: { refused: "payer_disabled" }, language: "fr" }, BOT, "owl", fetchMock))
      .rejects.toMatchObject({ status: 403, code: "payer_disabled", message: "Ton accès est coupé dans ton organisation." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // D-20261123-053: the avatar goes on like the chat's image and the voice
  it("an account out of credits gives way to the organization's xAI key", async () => {
    const asked: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      asked.push(new URL(String(url)).host);
      return asked.length === 1 ? new Response('{"error":"out_of_credits"}', { status: 402 }) : imageResponse(JPEG);
    });
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "xai" as const }, xaiAccount: "acct-token" };

    await expect(generateAvatarImage(cfg, BOT, "owl", fetchMock)).resolves.toEqual({ bytes: JPEG, mime: "image/jpeg" });
    expect(asked).toEqual(["cli-chat-proxy.grok.com", "api.x.ai"]);
  });

  it("an account out of credits with nothing behind it is credits, and an outage is not retried on a key", async () => {
    const dry = vi.fn<typeof fetch>(async () => new Response('{"error":"out_of_credits"}', { status: 402 }));
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, xaiAccount: "acct-token" }, BOT, "owl", dry))
      .rejects.toMatchObject({ code: "credits", status: 502 });
    const down = vi.fn<typeof fetch>(async () => new Response("down", { status: 503 }));
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "xai" as const }, xaiAccount: "acct-token" };
    await expect(generateAvatarImage(cfg, BOT, "owl", down)).rejects.toMatchObject({ status: 502 });
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("uses only the custom key and model at a normalized gateway image endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse());
    const cfg = {
      ...ALL_KEYS,
      imageGen: { ...ALL_KEYS.imageGen, provider: "custom" as const, customUrl: "http://127.0.0.1:20128/v1/images/generations/" },
    };

    await expect(generateAvatarImage(cfg, BOT, "owl", fetchMock)).resolves.toEqual({ bytes: PNG, mime: "image/png" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:20128/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer custom-secret" });
    expect(JSON.stringify(init)).not.toContain("openai-secret");
    expect(JSON.stringify(init)).not.toContain("xai-secret");
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "gateway/model", prompt: avatarGenerationPrompt(BOT, "owl"),
      response_format: "b64_json", size: "1024x1024", n: 1,
    });
  });

  it("supports a keyless local gateway without falling back to other provider keys", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse());
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "custom" as const, customApiKey: " " } };

    await generateAvatarImage(cfg, BOT, "", fetchMock);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty("authorization");
  });

  it("keeps OpenAI credentials on OpenAI when other providers are configured", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse());

    await generateAvatarImage(ALL_KEYS, BOT, "", fetchMock);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/images/generations");
    expect(init?.headers).toMatchObject({ authorization: "Bearer openai-secret" });
    expect(JSON.stringify(init)).not.toContain("xai-secret");
    expect(JSON.stringify(init)).not.toContain("custom-secret");
  });

  it("reports the legacy OpenAI default and only the selected provider's readiness", () => {
    expect(avatarImageStatus({})).toEqual({
      provider: "openai", configured: false, model: "gpt-image-2", customUrl: "", customModel: "",
      openaiConfigured: false, xaiConfigured: false, customKeyConfigured: false,
    });
    expect(avatarImageStatus(OPENAI).configured).toBe(true);
    expect(avatarImageStatus({ xai: { key: "xai-secret" } }).configured).toBe(false);
    expect(avatarImageStatus({ imageGen: { provider: "xai", key: "openai-secret" } }).configured).toBe(false);
    expect(avatarImageStatus({ ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "xai" } })).toMatchObject({
      provider: "xai", configured: true, model: "grok-imagine-image-2.0",
    });
    expect(JSON.stringify(avatarImageStatus(ALL_KEYS))).not.toContain("secret");
  });

  it("requires a valid custom URL and model but does not require a gateway key", () => {
    const imageGen = { provider: "custom" as const, customUrl: "http://127.0.0.1:20128/v1", customModel: "gateway/model" };
    expect(avatarImageStatus({ imageGen })).toMatchObject({ configured: true, customKeyConfigured: false });
    expect(avatarImageStatus({ imageGen: { ...imageGen, customModel: " " } }).configured).toBe(false);
    expect(avatarImageStatus({ imageGen: { ...imageGen, customUrl: "" } }).configured).toBe(false);
  });

  it.each([
    "http://public.example.com/v1", "http://169.254.169.254/latest", "https://169.254.169.254/latest",
    "file:///tmp/image", "https://secret@example.com/v1", "https://example.com/v1?key=secret",
    "https://example.com/v1#secret",
  ])("rejects an invalid custom URL before any network call: %s", async (customUrl) => {
    const fetchMock = vi.fn<typeof fetch>();
    const cfg = { imageGen: { provider: "custom" as const, customUrl, customModel: "model", customApiKey: "secret" } };

    await expect(generateAvatarImage(cfg, BOT, "", fetchMock)).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(avatarImageStatus(cfg)).toMatchObject({ configured: false, customUrl: "" });
  });

  it.each([
    { imageGen: { provider: "openai" as const }, xai: { key: "xai-secret" } },
    { imageGen: { provider: "xai" as const, key: "openai-secret", customApiKey: "custom-secret" } },
  ])("does not borrow another provider's credentials when the selected key is missing", async (cfg) => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(generateAvatarImage(cfg, BOT, "", fetchMock)).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never exposes malformed upstream bodies as image data", async () => {
    const malformed = vi.fn<typeof fetch>(async () => new Response('{"data":[]}', { status: 200 }));
    await expect(generateAvatarImage(OPENAI, BOT, "", malformed))
      .rejects.toThrow("no generated image");
  });

  it.each(["%%%", "abcd=", "<svg></svg>", Buffer.from("<html>not an image</html>").toString("base64"), Buffer.from("GIF89a").toString("base64")])(
    "rejects malformed base64 and unsupported raster bytes: %s", async (b64_json) => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json }] })));
      await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock)).rejects.toMatchObject({ status: 502 });
    },
  );

  it.each(["http://169.254.169.254/latest", "http://127.0.0.1/private", "https://images.example.com/output.png?secret=token"]) (
    "does not download a provider's URL-only response: %s", async (url) => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ url }] })));
      await expect(generateAvatarImage(ALL_KEYS, BOT, "", fetchMock)).rejects.toThrow("must return base64 image data");
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it("rejects malformed JSON without echoing the upstream body", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("private gateway trace secret"));
    await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock)).rejects.toMatchObject({
      message: "OpenAI returned an invalid image response", status: 502,
    });
  });

  it.each([401, 429, 500])("redacts provider error bodies for HTTP %s", async (status) => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      error: { message: "Bearer custom-secret https://private.example/token?key=secret" },
    }), { status }));
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "custom" as const } };
    await expect(generateAvatarImage(cfg, BOT, "", fetchMock)).rejects.toMatchObject({
      message: `Custom image generation failed (HTTP ${status})`, status: status === 401 ? 401 : 502,
    });
  });

  it("prevents provider redirects from forwarding authorization to another endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("", {
      status: 302, headers: { location: "http://169.254.169.254/latest" },
    }));
    await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock)).rejects.toThrow("HTTP 302");
    expect(fetchMock.mock.calls[0]?.[1]?.redirect).toBe("error");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("redacts network failures without leaking endpoint credentials", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => { throw new Error("private gateway trace custom-secret"); });
    const cfg = { ...ALL_KEYS, imageGen: { ...ALL_KEYS.imageGen, provider: "custom" as const } };
    await expect(generateAvatarImage(cfg, BOT, "", fetchMock)).rejects.toMatchObject({
      message: "Could not reach Custom image generation", status: 502,
    });
  });

  it("rejects an oversized decoded image inside the response byte cap", async () => {
    const bytes = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
    const fetchMock = vi.fn<typeof fetch>(async () => imageResponse(bytes));
    await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock)).rejects.toThrow("oversized image data");
  });

  it("cancels a response whose advertised size exceeds the byte cap", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(body, { headers: { "content-length": String(16 * 1024 * 1024) } }));
    await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock)).rejects.toThrow("exceeded the response limit");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels an upstream response as soon as it exceeds the byte cap", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(chunk);
        if (pulls === 20) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const oversized = vi.fn<typeof fetch>(async () => new Response(body, { status: 200 }));

    await expect(generateAvatarImage(OPENAI, BOT, "", oversized))
      .rejects.toThrow("exceeded the response limit");
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(20);
  });

  it("normalizes a timeout that fires while reading a hanging response body", async () => {
    const hanging = vi.fn<typeof fetch>(async (_url, init) => {
      const signal = init?.signal;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      });
      return new Response(body, { status: 200 });
    });

    await expect(generateAvatarImage(OPENAI, BOT, "", hanging, 10)).rejects.toMatchObject({
      message: "Avatar generation timed out",
      status: 502,
    });
  });

  it("normalizes a timeout before response headers arrive", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    }));
    await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock, 10)).rejects.toMatchObject({
      message: "Avatar generation timed out", status: 502,
    });
  });

  it("redacts stream failures without exposing the underlying error", async () => {
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error("private gateway secret")); } });
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(body));
    await expect(generateAvatarImage(OPENAI, BOT, "", fetchMock)).rejects.toMatchObject({
      message: "Could not read the generated avatar response", status: 502,
    });
  });

  // #5223, expected 5: the avatar's refusals in the person's language
  it("says an avatar refusal in the person's language, the code unchanged (#5223)", async () => {
    const none = vi.fn<typeof fetch>();
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, language: "fr" }, BOT, "owl", none))
      .rejects.toMatchObject({ status: 409, code: "no_provider", message: "Connecte d'abord ton compte Grok ou ajoute une clé d'API xAI" });
    await expect(generateAvatarImage({ ...OPENAI, language: "fr" }, BOT, "photo of a coworker", none))
      .rejects.toMatchObject({ status: 400, message: "Choisis une image, ou décris un personnage dessiné. Un avatar n'est pas une image générée d'une vraie personne." });
    expect(none).not.toHaveBeenCalled();
    const dry = vi.fn<typeof fetch>(async () => new Response('{"error":"out_of_credits"}', { status: 402 }));
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, xaiAccount: "acct-token", language: "fr" }, BOT, "owl", dry))
      .rejects.toMatchObject({ code: "credits", message: "xAI n'a plus de crédits pour générer des images. Ajoute des crédits, puis redemande." });
    const refused = vi.fn<typeof fetch>(async () => new Response("no", { status: 401 }));
    await expect(generateAvatarImage({ imageGen: { provider: "xai" }, xaiAccount: "acct-token", language: "fr" }, BOT, "owl", refused))
      .rejects.toMatchObject({ code: "key", message: "xAI a refusé ton compte Grok connecté (HTTP 401). Reconnecte-le dans Réglages." });
  });
});
