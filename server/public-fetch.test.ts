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

  // The route key of a server on a person's tailnet opens that person's paths
  // on this host's own route. A redirect that leaves the origin it was sent to
  // is asked without it; their own token travels as it did before. The public
  // address is never dialed here: the request that would dial it is a double.
  it("drops the tailnet route key from a redirect that leaves its origin", async () => {
    const sent: Array<Record<string, string>> = [];
    vi.resetModules();
    vi.doMock("node:http", async (original) => ({
      ...(await original<typeof import("node:http")>()),
      request: (_url: URL, options: { headers: Record<string, string> }, onAnswer: (incoming: EventEmitter) => void) => {
        sent.push(options.headers);
        const request = new EventEmitter() as EventEmitter & { write(): void; end(): void };
        request.write = () => {};
        request.end = () => {
          const incoming = Object.assign(new EventEmitter(), { headers: {}, statusCode: 200 });
          onAnswer(incoming);
          incoming.emit("end");
        };
        return request;
      },
    }));
    try {
      const fresh = await import("./public-fetch.ts");
      const inner: typeof fetch = async () => new Response(null, { status: 307, headers: { location: "http://140.82.112.21/mcp" } });
      const headers = { authorization: "Bearer theirs", "x-sagax-route-key": "k".repeat(32) };
      const answer = await fresh.guardedFetch("http://127.0.0.1:9001/token/mcp", { method: "POST", body: "{}", headers }, inner);
      expect(answer.status).toBe(200);
      // the length of the body it keeps is sent with it, as the platform's fetch sends it,
      // and so are the user-agent and accept-encoding that fetch adds on http
      expect(sent).toEqual([{ authorization: "Bearer theirs", "content-length": "2", "user-agent": "node", "accept-encoding": "gzip, deflate" }]);
    } finally {
      vi.doUnmock("node:http");
      vi.resetModules();
    }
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
