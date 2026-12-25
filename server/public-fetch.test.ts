import { EventEmitter } from "node:events";
import { gzipSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import { guardedFetch } from "./public-fetch.ts";
import { rebindingNetwork } from "./testing/rebinding-network.ts";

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

  // What a request carries (a configured key, a bearer, the session id, the
  // route key of a server on a person's tailnet, a body) is for the server it
  // was sent to. A redirect that leaves it is a plain read, with none of them.
  // The public address is never dialed here: the request that would dial it is
  // a double.
  describe("a redirect that leaves the server it was sent to", () => {
    type Sent = { url: string; method: string; headers: Record<string, string>; body: string };
    const KEYS = { authorization: "Bearer theirs", "x-api-key": "k-1", "X-Custom": "c-1", cookie: "a=b", "mcp-session-id": "s-1", "x-sagax-route-key": "k".repeat(32) };
    const READ = { accept: "text/event-stream", "user-agent": "node", "accept-encoding": "gzip, deflate" };
    const ELSEWHERE = "http://140.82.112.21/mcp";

    async function away(run: (fresh: typeof import("./public-fetch.ts")) => Promise<void>, answer: (url: URL) => { status: number; location?: string } = () => ({ status: 200 })): Promise<Sent[]> {
      const sent: Sent[] = [];
      const request = (url: URL, options: { method?: string; headers: Record<string, string> }, onAnswer: (incoming: EventEmitter) => void) => {
        const chunks: Buffer[] = [];
        const outgoing = new EventEmitter() as EventEmitter & { write(chunk: Buffer): void; end(): void; destroy(): void };
        outgoing.write = (chunk) => { chunks.push(chunk); };
        outgoing.destroy = () => {};
        outgoing.end = () => {
          sent.push({ url: url.href, method: options.method ?? "GET", headers: options.headers, body: Buffer.concat(chunks).toString() });
          const said = answer(url);
          const incoming = Object.assign(new EventEmitter(), { headers: said.location ? { location: said.location } : {}, statusCode: said.status });
          onAnswer(incoming);
          incoming.emit("end");
        };
        return outgoing;
      };
      vi.resetModules();
      vi.doMock("node:http", async (original) => ({ ...(await original<typeof import("node:http")>()), request }));
      vi.doMock("node:https", async (original) => ({ ...(await original<typeof import("node:https")>()), request }));
      try {
        await run(await import("./public-fetch.ts"));
      } finally {
        vi.doUnmock("node:http");
        vi.doUnmock("node:https");
        vi.resetModules();
      }
      return sent;
    }

    it.each([302, 307, 308])("reads there with none of the headers it was given (%s)", async (status) => {
      const sent = await away(async (fresh) => {
        const inner: typeof fetch = async () => new Response(null, { status, headers: { location: ELSEWHERE } });
        const answer = await fresh.guardedFetch("http://127.0.0.1:9001/token/mcp", { headers: { ...KEYS, accept: "text/event-stream" } }, inner);
        expect(answer.status).toBe(200);
      });
      expect(sent).toEqual([{ url: ELSEWHERE, method: "GET", headers: READ, body: "" }]);
    });

    it("turns a 303 after a POST into that same plain read", async () => {
      const sent = await away(async (fresh) => {
        const inner: typeof fetch = async () => new Response(null, { status: 303, headers: { location: ELSEWHERE } });
        await fresh.guardedFetch("https://notes.example/mcp", { method: "POST", body: "{}", headers: { ...KEYS, accept: "text/event-stream", "content-type": "application/json" } }, inner);
      });
      expect(sent).toEqual([{ url: ELSEWHERE, method: "GET", headers: READ, body: "" }]);
    });

    it.each([["POST", 307], ["POST", 308], ["DELETE", 307]])("never sends a %s there (%s), and names the address", async (method, status) => {
      const sent = await away(async (fresh) => {
        const inner: typeof fetch = async () => new Response(null, { status, headers: { location: ELSEWHERE } });
        const failure = await fresh.guardedFetch("https://notes.example/mcp", { method, headers: KEYS, ...(method === "POST" ? { body: "{}" } : {}) }, inner).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(fresh.RedirectedAwayError);
        expect(fresh.addressRefusal(failure)).toContain("http://140.82.112.21.");
      });
      expect(sent).toEqual([]);
    });

    // back to the first server on the second hop: the key does not come back
    it("does not give the keys again to a chain that left and returned", async () => {
      const sent = await away(async (fresh) => {
        const inner: typeof fetch = async () => new Response(null, { status: 307, headers: { location: ELSEWHERE } });
        await fresh.guardedFetch("http://140.82.112.22/mcp", { headers: KEYS }, inner);
      }, (url) => url.hostname === "140.82.112.21" ? { status: 307, location: "http://140.82.112.22/other" } : { status: 200 });
      expect(sent.map(({ url }) => url)).toEqual([ELSEWHERE, "http://140.82.112.22/other"]);
      expect(JSON.stringify(sent)).not.toMatch(/theirs|k-1|c-1|a=b|s-1|kkkk/);
    });

    // the usual redirect of a server from its http address to its https one
    it("keeps the request whole from http to https on the same name, and on no other port", async () => {
      const to = (location: string): typeof fetch => async () => new Response(null, { status: 308, headers: { location } });
      const init = { method: "POST", body: "{}", headers: { "x-api-key": "k-1", "x-sagax-route-key": "r" } };
      const sent = await away(async (fresh) => {
        await fresh.guardedFetch("http://140.82.112.21/mcp", init, to("https://140.82.112.21/mcp"));
        await expect(fresh.guardedFetch("http://140.82.112.21/mcp", init, to("https://140.82.112.21:8443/mcp"))).rejects.toBeInstanceOf(fresh.RedirectedAwayError);
        await expect(fresh.guardedFetch("https://140.82.112.21/mcp", init, to("http://140.82.112.21/mcp"))).rejects.toBeInstanceOf(fresh.RedirectedAwayError);
      });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ url: "https://140.82.112.21/mcp", method: "POST", body: "{}", headers: { "x-api-key": "k-1" } });
      expect(sent[0]!.headers).not.toHaveProperty("x-sagax-route-key");
    });
  });

  it("sends the platform user-agent and accept-encoding, and inflates a gzip body", async () => {
    const sent: Array<Record<string, string>> = [];
    const payload = Buffer.from('{"ok":true}');
    const gzipped = gzipSync(payload);
    const answer = (protocol: string, onAnswer: (incoming: EventEmitter) => void) => {
      const incoming = Object.assign(new EventEmitter(), {
        headers: protocol === "https:" ? { "content-encoding": "gzip", "content-length": String(gzipped.length), "content-type": "application/json" } : {},
        statusCode: 200,
        destroy() {},
      });
      onAnswer(incoming);
      if (protocol === "https:") incoming.emit("data", gzipped);
      incoming.emit("end");
    };
    const mock = (protocol: string) => ({
      request: (_url: URL, options: { headers: Record<string, string> }, onAnswer: (incoming: EventEmitter) => void) => {
        sent.push(options.headers);
        const request = new EventEmitter() as EventEmitter & { write(): void; end(): void; destroy(): void };
        request.write = () => {};
        request.destroy = () => {};
        request.end = () => { answer(protocol, onAnswer); };
        return request;
      },
    });
    vi.resetModules();
    vi.doMock("node:http", async (original) => ({ ...(await original<typeof import("node:http")>()), ...mock("http:") }));
    vi.doMock("node:https", async (original) => ({ ...(await original<typeof import("node:https")>()), ...mock("https:") }));
    try {
      const fresh = await import("./public-fetch.ts");
      const secure = await fresh.checkedRequest(new URL("https://140.82.112.21/mcp"), { method: "POST", body: "{}" });
      expect(secure.headers.get("content-encoding")).toBeNull();
      expect(secure.headers.get("content-length")).toBeNull();
      expect(secure.headers.get("content-type")).toBe("application/json");
      expect(await secure.text()).toBe(payload.toString());
      const plain = await fresh.checkedRequest(new URL("http://140.82.112.21/mcp"), {});
      expect(await plain.text()).toBe("");
      const kept = await fresh.checkedRequest(new URL("https://140.82.112.21/kept"), { headers: { "User-Agent": "kept", "Accept-Encoding": "identity" } });
      expect(await kept.text()).toBe(payload.toString());
      const ranged = await fresh.checkedRequest(new URL("http://140.82.112.21/range"), { headers: { Range: "bytes=0-1" } });
      expect(await ranged.text()).toBe("");
      expect(sent).toEqual([
        { "content-length": "2", "user-agent": "node", "accept-encoding": "br, gzip, deflate, zstd" },
        { "user-agent": "node", "accept-encoding": "gzip, deflate" },
        { "User-Agent": "kept", "Accept-Encoding": "identity" },
        { Range: "bytes=0-1", "user-agent": "node", "accept-encoding": "identity" },
      ]);
    } finally {
      vi.doUnmock("node:http");
      vi.doUnmock("node:https");
      vi.resetModules();
    }
  });

  // A name the address check let through at a public address, which this
  // host's DNS answers with a private one by the time of the connection: every
  // request on its origin, and a redirect that stays there, goes to the checked
  // address and never asks the name again. A redirect that leaves the origin is
  // checked, and a name that answers the metadata address is refused.
  it("connects a checked server to its checked address, its own redirects included", async () => {
    const network = rebindingNetwork((url) => {
      if (url.pathname === "/mcp") return { status: 307, headers: { location: "/mcp/" } };
      if (url.pathname === "/out") return { status: 307, headers: { location: "https://meta.example/latest" } };
      return { status: 200, body: "answered" };
    }, "169.254.169.254");
    try {
      const fresh = await import("./public-fetch.ts");
      const send = fresh.pinnedFetch("https://rebind.example/mcp", "140.82.112.21");
      const answer = await send("https://rebind.example/mcp", { method: "POST", body: "{}" });
      expect(await answer.text()).toBe("answered");
      expect(network.dialled.map(({ url, address, body }) => `${url} ${address} ${body}`)).toEqual([
        "https://rebind.example/mcp 140.82.112.21 {}",
        "https://rebind.example/mcp/ 140.82.112.21 {}",
      ]);
      expect(network.asked).toEqual([]);
      await expect(send("https://rebind.example/out")).rejects.toThrow(/public internet/);
      expect(network.dialled.map(({ address }) => address)).not.toContain("169.254.169.254");
      expect(network.asked).toContain("meta.example");
      expect(() => fresh.pinnedFetch("https://rebind.example/mcp", "rebind.example")).toThrow(/not valid/);
    } finally {
      network.restore();
    }
  });

  it("stops a redirect that never leaves its origin after a few hops", async () => {
    const loop: typeof fetch = async () => new Response(null, { status: 307, headers: { location: "/again" } });
    await expect(guardedFetch("http://127.0.0.1:9001/start", {}, loop)).rejects.toThrow(/Too many redirects/);
  });
});
