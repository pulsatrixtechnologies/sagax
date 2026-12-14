// The one search step sagax_web_search and a research share: no provider is
// the sentence Settings uses, an address the server must not call is refused
// before any call, a provider error is an answer and never a throw, and the
// key is never part of what comes back.
import { describe, expect, it } from "vitest";

import type { json } from "../harness/http.ts";
import { createWebSearchInternalRoutes } from "../routes/web-search-internal.ts";
import { NO_WEB_SEARCH_PROVIDER, personWebSearch } from "./person-search.ts";
import type { WebSearchConfig } from "./providers.ts";

const KEY = "test-key-not-real-2222-pqrs";
const SEARXNG: WebSearchConfig = { provider: "searxng", baseUrl: "http://search.internal:8080" };

function fake(status = 200) {
  const calls: string[] = [];
  const fetch = async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ web: { results: [{ title: "T", url: "https://t.example/", description: "s" }] }, results: [{ title: "T", url: "https://t.example/", content: "s" }] }), { status });
  };
  return { calls, fetch };
}

describe("personWebSearch", () => {
  it("answers the results of the person's provider, without the key", async () => {
    const { calls, fetch } = fake();
    const found = await personWebSearch({ config: () => ({ provider: "brave", key: KEY }), fetch }, "sagax", { count: 3 });
    expect(found).toEqual({ ok: true, provider: "brave", results: [{ title: "T", url: "https://t.example/", snippet: "s" }] });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(found)).not.toContain(KEY);
  });

  it("says when the person has no provider, or one that cannot search yet, and makes no call", async () => {
    const { calls, fetch } = fake();
    expect(await personWebSearch({ config: () => null, fetch }, "x")).toEqual({ ok: false, status: 404, error: NO_WEB_SEARCH_PROVIDER });
    expect(await personWebSearch({ config: () => ({ provider: "brave" }), fetch }, "x")).toEqual({ ok: false, status: 404, error: NO_WEB_SEARCH_PROVIDER });
    expect(calls).toEqual([]);
  });

  it("refuses an address the server must not call before any call", async () => {
    const { calls, fetch } = fake();
    const asked: string[] = [];
    const refuseAddress = async (url: string) => { asked.push(url); return "not on this network"; };
    expect(await personWebSearch({ config: () => SEARXNG, refuseAddress, fetch }, "x")).toEqual({ ok: false, status: 403, error: "not on this network" });
    expect(asked).toEqual(["http://search.internal:8080"]);
    expect(calls).toEqual([]);
    // a provider with no address of the person's is never asked about
    expect((await personWebSearch({ config: () => ({ provider: "brave", key: KEY }), refuseAddress, fetch }, "x")).ok).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("a provider error is an answer with its code, never a throw", async () => {
    const { fetch } = fake(429);
    expect(await personWebSearch({ config: () => ({ provider: "brave", key: KEY }), fetch }, "x")).toMatchObject({ ok: false, status: 502, code: "rate_limited" });
    const broken = async () => { throw new Error("socket"); };
    expect(await personWebSearch({ config: () => ({ provider: "brave", key: KEY }), fetch: broken }, "x")).toMatchObject({ ok: false, status: 502, code: "upstream" });
  });
});

describe("/api/internal/web-search over the same step", () => {
  it("refuses the address before any call, as it did", async () => {
    const { calls, fetch } = fake();
    const route = createWebSearchInternalRoutes({ config: () => SEARXNG, refuseAddress: async () => "not on this network", fetch });
    let answer: { status: number; body: unknown } | undefined;
    await route({
      res: { headersSent: false, writableEnded: false } as never, path: "/api/internal/web-search", method: "POST",
      json: ((_r: unknown, status: number, body: unknown) => { answer = { status, body }; }) as unknown as typeof json,
      capability: { botId: "bot-a", threadId: "thread-a", generation: "g" },
      readBody: async () => ({ query: "x" }),
    });
    expect(answer).toEqual({ status: 403, body: { error: "not on this network" } });
    expect(calls).toEqual([]);
  });
});
