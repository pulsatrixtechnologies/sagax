// The path a turn takes to a server inside one person's Tailscale network: the
// mounted address is a loopback endpoint with a path nobody else holds, and the
// call it opens ends inside that person's own environment. The in-sandbox side is
// a fake here: a local socket playing the part of their node's proxy. Every name
// and address is an example, never a real tailnet one.
import { connect, createServer, type Server, type Socket } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { attachTailnetRoute, closeTailnetRoute, mountTailnetUrl, tailnetRouteReady } from "./personal-mcp-route.ts";

const ADA = "http://workstation.example.ts.net:9001/mcp";
const NIMBUS = "https://laptop.example.ts.net:8443/mcp";

interface SeenCall {
  /** the address this endpoint dialed for it */
  asked: string;
  /** the request line the proxy was given (`CONNECT host:port` for https) */
  connect: string | null;
  /** the request line of the call itself */
  line: string;
  headers: string;
  body: string;
}

interface FakeProxy {
  port: number;
  calls: Array<SeenCall>;
  /** when the answer's last byte left, for the streaming case */
  lastWriteAt: number;
  close(): Promise<void>;
}

/** A socket that answers like the userspace proxy inside a person's sandbox: it
 * takes an absolute-form request, or a `CONNECT` and then the request that
 * travels inside the tunnel. */
function fakeProxy(answer: "plain" | "streaming" = "plain"): Promise<FakeProxy> {
  const proxy: FakeProxy = { port: 0, calls: [], lastWriteAt: 0, close: async () => {} };
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let buffered = Buffer.alloc(0);
    let asked = "";
    let connect: string | null = null;
    const readRequest = (): { line: string; headers: string; body: string; size: number } | null => {
      const end = buffered.indexOf("\r\n\r\n");
      if (end < 0) return null;
      const head = buffered.subarray(0, end).toString("utf8");
      const [line, ...rest] = head.split("\r\n");
      const headers = rest.join("\r\n");
      const declared = /content-length:\s*(\d+)/i.exec(headers)?.[1];
      const length = declared ? Number(declared) : 0;
      if (buffered.length < end + 4 + length) return null;
      const body = buffered.subarray(end + 4, end + 4 + length).toString("utf8");
      buffered = buffered.subarray(end + 4 + length);
      return { line, headers, body, size: end + 4 + length };
    };
    const onData = () => {
      const request = readRequest();
      if (!request) return;
      if (!connect && !asked && request.line.startsWith("CONNECT ")) {
        connect = request.line;
        proxy.lastWriteAt = Date.now();
        socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        // whatever came with the CONNECT is the start of the request inside it
        onData();
        return;
      }
      if (!asked) {
        // the first request this connection carries: what this endpoint asked
        // the proxy for, in the form the proxy reads
        asked = /^https?:\/\//.test(request.line.split(" ")[1] ?? "") ? (request.line.split(" ")[1] as string) : "";
      }
      proxy.calls.push({ asked, connect, line: request.line, headers: request.headers, body: request.body });
      if (answer === "streaming") {
        proxy.lastWriteAt = Date.now();
        socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n3\r\none\r\n");
        setTimeout(() => {
          proxy.lastWriteAt = Date.now();
          socket.write("3\r\ntwo\r\n0\r\n\r\n");
          socket.end();
        }, 400);
        return;
      }
      const payload = "hello from the tailnet";
      proxy.lastWriteAt = Date.now();
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: ${payload.length}\r\n\r\n${payload}`);
      socket.end();
    };
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      onData();
    });
  });
  // the address this endpoint dialed for a call: recorded by the dialer below
  return new Promise<FakeProxy>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      proxy.port = address && typeof address === "object" ? address.port : 0;
      proxy.close = async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((done) => server.close(() => done()));
      };
      resolve(proxy);
    });
  });
}

/** The dialer the boot wiring hands this module (their own sandbox handle), here
 * ending in a local socket instead, and recording who was asked for what. */
function connectTo(proxy: FakeProxy, dialed: string[] = []) {
  return async (input: { principalId: string; url: string }) => {
    dialed.push(`${input.principalId} ${input.url}`);
    return await new Promise<Socket>((resolve, reject) => {
      const socket = connect(proxy.port, "127.0.0.1", () => resolve(socket));
      socket.once("error", reject);
    });
  };
}

afterEach(async () => {
  await closeTailnetRoute();
});

describe("the tailnet route", () => {
  it("mounts a loopback path of its own and answers from inside their environment", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    const sighted: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed), sighted: (principalId) => sighted.push(principalId) });
    expect(tailnetRouteReady()).toBe(true);
    const url = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/);
    expect(url).not.toContain("workstation");

    const answer = await fetch(url as string, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer their-own-token", "mcp-session-id": "s-1" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("hello from the tailnet");

    // their node was asked for their address, and their server got its own Host,
    // its session id and its token; none of this machine's names travelled
    expect(dialed).toEqual(["pr_ada http://workstation.example.ts.net:9001/mcp"]);
    const call = proxy.calls.at(-1);
    expect(call?.line).toBe("POST http://workstation.example.ts.net:9001/mcp HTTP/1.1");
    expect(call?.headers.toLowerCase()).toContain("host: workstation.example.ts.net:9001");
    expect(call?.headers.toLowerCase()).toContain("authorization: bearer their-own-token");
    expect(call?.headers.toLowerCase()).toContain("mcp-session-id: s-1");
    expect(call?.body).toContain("initialize");
    // a call that answered is a sighting of their node
    expect(sighted).toEqual(["pr_ada"]);
    await proxy.close();
  });

  it("carries a streamed answer as it arrives, not after it ends", async () => {
    const proxy = await fakeProxy("streaming");
    attachTailnetRoute({ dial: connectTo(proxy) });
    const url = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    const answer = await fetch(url as string);
    const reader = answer.body?.getReader();
    expect(reader).toBeTruthy();
    const first = await reader?.read();
    const firstAt = Date.now();
    expect(new TextDecoder().decode(first?.value)).toBe("one");
    expect(first?.done).toBe(false);
    const second = await reader?.read();
    expect(new TextDecoder().decode(second?.value)).toBe("two");
    // the first part was read while the second was still on its way
    expect(firstAt).toBeLessThan(proxy.lastWriteAt);
    await proxy.close();
  });

  it("tunnels an https address and speaks to their server inside it", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy), tls: async (socket) => socket });
    const url = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: NIMBUS });
    const answer = await fetch(url as string, { method: "POST", headers: { "mcp-protocol-version": "2025-06-18" }, body: "{}" });
    expect(answer.status).toBe(200);
    const call = proxy.calls.at(-1);
    // the proxy only ever sees a tunnel to their address; the request inside it
    // keeps its own path and Host, and TLS was wrapped around it
    expect(call?.connect).toBe("CONNECT laptop.example.ts.net:8443 HTTP/1.1");
    expect(call?.line).toBe("POST /mcp HTTP/1.1");
    expect(call?.headers.toLowerCase()).toContain("host: laptop.example.ts.net:8443");
    expect(call?.headers.toLowerCase()).toContain("mcp-protocol-version: 2025-06-18");
    await proxy.close();
  });

  it("names the port the proxy must dial, even when the saved address left it out", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy), tls: async (socket) => socket });
    await fetch(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: "http://workstation.example.ts.net/mcp" }) as string, { method: "POST", body: "{}" });
    await fetch(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: "https://laptop.example.ts.net/mcp" }) as string, { method: "POST", body: "{}" });
    // to a proxy an address without a port is a dialing error, never the
    // scheme's default: what it is asked for always carries one
    expect(proxy.calls[0]?.line).toBe("POST http://workstation.example.ts.net:80/mcp HTTP/1.1");
    expect(proxy.calls[1]?.connect).toBe("CONNECT laptop.example.ts.net:443 HTTP/1.1");
    expect(proxy.calls[1]?.line).toBe("POST /mcp HTTP/1.1");
    // and their server still reads the name it was saved under, port left out
    expect(proxy.calls[0]?.headers.toLowerCase()).toContain("host: workstation.example.ts.net\r\n");
    await proxy.close();
  });

  it("issues its own path per person, and nobody else's turn can ride it", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    // the TLS wrap is a pass-through here: what matters is whose node each path
    // opens, not the handshake
    attachTailnetRoute({ dial: connectTo(proxy, dialed), tls: async (socket) => socket });
    const ada = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    const nimbus = await mountTailnetUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS });
    expect(ada).not.toBe(nimbus);
    expect(await (await fetch(ada as string)).text()).toBe("hello from the tailnet");
    expect(await (await fetch(nimbus as string)).text()).toBe("hello from the tailnet");
    expect(dialed).toEqual([
      "pr_ada http://workstation.example.ts.net:9001/mcp",
      "pr_nimbus https://laptop.example.ts.net:8443/mcp",
    ]);
    // a path nobody issued says nothing, and dials nothing
    const stranger = await fetch(`http://127.0.0.1:${new URL(ada as string).port}/00000000000000000000000000000000`);
    expect(stranger.status).toBe(404);
    expect(dialed.length).toBe(2);
    await proxy.close();
  });

  it("keeps one path while nothing about the server changed, and a new one when it did", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy) });
    const first = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA })).toBe(first);
    expect(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: NIMBUS })).not.toBe(first);
    await proxy.close();
  });

  it("offers no path at all until this install has one", async () => {
    expect(tailnetRouteReady()).toBe(false);
    expect(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA })).toBeNull();
  });
});
