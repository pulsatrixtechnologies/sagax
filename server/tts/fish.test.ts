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
