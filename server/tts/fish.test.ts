import { afterEach, describe, expect, it, vi } from "vitest";

import { listVoices, synthesize, verifyKey } from "./fish.ts";

afterEach(() => vi.unstubAllGlobals());

describe("Fish Audio requests", () => {
  it("refuse redirects, so the key and the spoken text go only to Fish", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [], has_more: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await verifyKey("k");
    await listVoices("k");
    await synthesize("hello", "voice", "k");
    const inits = (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>).map(([, init]) => init);
    expect(inits.length).toBeGreaterThanOrEqual(3);
    for (const init of inits) expect(init.redirect).toBe("error");
  });
});

it("bounds error bodies so an oversized failure cannot exhaust memory", async () => {
  const cancel = vi.fn();
  const chunk = new Uint8Array(64 * 1024);
  let left = 8;
  vi.stubGlobal("fetch", async () => new Response(new ReadableStream({
    pull(controller) {
      if (left-- > 0) controller.enqueue(chunk);
      else controller.close();
    },
    cancel,
  }), { status: 500 }));
  const result = await verifyKey("k");
  expect(result.ok).toBe(false);
  expect(result.ok || result.message).toBe("checking that key failed (500)");
  expect(cancel).toHaveBeenCalledOnce();
});

it("stops reading oversized speech even without a length header", async () => {
  const cancel = vi.fn();
  const chunk = new Uint8Array(1024 * 1024);
  let left = 34;
  vi.stubGlobal("fetch", async () => new Response(new ReadableStream({
    pull(controller) {
      if (left-- > 0) controller.enqueue(chunk);
      else controller.close();
    },
    cancel,
  })));
  await expect(synthesize("hello", "voice", "k").then(() => "accepted")).rejects.toThrow(/too large/i);
  expect(cancel).toHaveBeenCalledOnce();
});
