import { describe, expect, it } from "vitest";

import { guardedFetch } from "./public-fetch.ts";

describe("guardedFetch", () => {
  it("leaves the first request alone, including a loopback probe", async () => {
    const response = await guardedFetch("http://127.0.0.1/ok", {}, async () => new Response("ok", { status: 200 }));
    expect(await response.text()).toBe("ok");
  });

  it("does not follow a redirect onto loopback or the Azure WireServer", async () => {
    const calls: string[] = [];
    const inner: typeof fetch = async (input) => {
      calls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } });
    };
    await expect(guardedFetch("http://127.0.0.1:9/start", {}, inner)).rejects.toThrow(/public internet/);
    expect(calls).toEqual(["http://127.0.0.1:9/start"]);

    const wire = async () => new Response(null, { status: 302, headers: { location: "http://168.63.129.16/machine" } });
    await expect(guardedFetch("https://example.test/start", {}, wire)).rejects.toThrow(/public internet/);
  });

  // A redirect that stays on the origin of the first request names no new
  // destination (the usual 307 from /mcp to /mcp/): it is asked the way the
  // first request was, method and body kept, even when that origin is a local
  // route. Any other origin is still checked: another port of the same loopback
  // name, another scheme, another name.
  it("follows a redirect inside the origin it already asked, and no other", async () => {
    const calls: string[] = [];
    const inner: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(`${init?.method ?? "GET"} ${url} ${String(init?.body ?? "")}`.trim());
      if (url.endsWith("/mcp")) return new Response(null, { status: 307, headers: { location: "/token/mcp/" } });
      if (url.endsWith("/mcp/")) return new Response("answered", { status: 200 });
      if (url.endsWith("/out")) return new Response(null, { status: 307, headers: { location: "http://127.0.0.1:9100/elsewhere" } });
      if (url.endsWith("/tls")) return new Response(null, { status: 307, headers: { location: "https://127.0.0.1:9001/mcp/" } });
      return new Response(null, { status: 404 });
    };
    const answer = await guardedFetch("http://127.0.0.1:9001/token/mcp", { method: "POST", body: "{}" }, inner);
    expect(await answer.text()).toBe("answered");
    expect(calls).toEqual(["POST http://127.0.0.1:9001/token/mcp {}", "POST http://127.0.0.1:9001/token/mcp/ {}"]);
    await expect(guardedFetch("http://127.0.0.1:9001/out", {}, inner)).rejects.toThrow(/public internet/);
    await expect(guardedFetch("http://127.0.0.1:9001/tls", {}, inner)).rejects.toThrow(/public internet/);
    expect(calls).toHaveLength(4);
  });

  it("stops a redirect that never leaves its origin after a few hops", async () => {
    const loop: typeof fetch = async () => new Response(null, { status: 307, headers: { location: "/again" } });
    await expect(guardedFetch("http://127.0.0.1:9001/start", {}, loop)).rejects.toThrow(/Too many redirects/);
  });
});
