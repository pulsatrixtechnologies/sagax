// The path a turn takes to a server inside one person's Tailscale network: the
// mounted address is a loopback endpoint with a path nobody else holds, and the
// call it opens ends inside that person's own environment. The in-sandbox side is
// a fake here: a local socket playing the part of their node's proxy. Every name
// and address is an example, never a real tailnet one.
import { connect, createServer, type Server, type Socket } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { RemoteMcpClient } from "../mcp/mcp-http.ts";
import { personalMcpFetch } from "./personal-mcp-fetch.ts";
import { attachTailnetRoute, closeTailnetRoute, MAX_ADVERTISED_PER_SERVER, MAX_KEYS_PER_PERSON, MAX_MOUNTS_PER_PERSON, mountTailnetUrl, ROUTE_KEY_HEADER, tailnetMountCount, tailnetRouteReady, throughTailnetRoute } from "./personal-mcp-route.ts";

const ADA = "http://workstation.example.ts.net:9001/mcp";
const NIMBUS = "https://laptop.example.ts.net:8443/mcp";
/** the path an SSE server of theirs advertises for the posts that follow */
const MESSAGES = "/messages?sessionId=s-9";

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

/** How the fake answers, once it has read the request: a plain body, a stream it
 * keeps open, an SSE stream naming its message path (`sseData`: a path of its
 * own, or a whole address of their network), a redirect (with the address it
 * names, or the address it names for its nth call), a 502 of the proxy itself,
 * or nothing at all, like a proxy that takes the connection while the server
 * behind it is gone. */
type Answer = "plain" | "streaming" | "sse" | "redirect" | "dead" | "bad-gateway" | RawAnswer;
/** An answer written as its own bytes, for the request it is given (the nth of
 * this proxy): whatever a server of theirs may send. */
type RawAnswer = (request: { line: string; headers: string; body: string }, call: number) => string | Buffer;

/** A socket that answers like the userspace proxy inside a person's sandbox: it
 * takes an absolute-form request, or a `CONNECT` and then the request that
 * travels inside the tunnel. */
function fakeProxy(answer: Answer = "plain", location: string | ((call: number) => string) = "/moved/mcp", sseData = MESSAGES): Promise<FakeProxy> {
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
      if (typeof answer === "function") {
        proxy.lastWriteAt = Date.now();
        socket.write(answer(request, proxy.calls.length));
        socket.end();
        return;
      }
      // an SSE server names, inside the stream, the path its posts come to
      if (answer === "sse" && /accept:[^\n]*text\/event-stream/i.test(request.headers)) {
        const event = `event: endpoint\r\ndata: ${sseData}\r\n\r\n`;
        proxy.lastWriteAt = Date.now();
        socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
        socket.write(`${Buffer.byteLength(event).toString(16)}\r\n${event}\r\n`);
        // the stream stays open, as theirs does, until the caller leaves it
        return;
      }
      if (answer === "redirect") {
        proxy.lastWriteAt = Date.now();
        const named = typeof location === "function" ? location(proxy.calls.length) : location;
        socket.write(`HTTP/1.1 302 Found\r\nlocation: ${named}\r\ncontent-length: 0\r\n\r\n`);
        socket.end();
        return;
      }
      if (answer === "bad-gateway") {
        // their node's own proxy, answering for a node or a server that is gone
        proxy.lastWriteAt = Date.now();
        socket.write("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        socket.end();
        return;
      }
      if (answer === "dead") {
        // the pipe opened, the request was written, and nothing ever answered
        proxy.lastWriteAt = Date.now();
        socket.end();
        return;
      }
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

/** The route key each person's engine holds for its conversation: what a mount
 * hands over in the server's headers, and what every call must present. */
const routeKeys = new Map<string, Record<string, string>>();

/** The url a turn mounts for one server of theirs, remembering the headers its
 * engine is handed with it. */
async function mountUrl(input: { principalId: string; server: string; url: string }, conversation = "c1"): Promise<string | null> {
  const mounted = await mountTailnetUrl({ ...input, conversation });
  if (!mounted) return null;
  routeKeys.set(input.principalId, mounted.headers);
  return mounted.url;
}

/** A call of a mounted path as that person's engine makes it: with the route key
 * it was handed, beside whatever headers the call has of its own. */
function ask(url: string | URL, init: RequestInit = {}, principalId = "pr_ada"): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(routeKeys.get(principalId) ?? {})) headers.set(name, value);
  return fetch(url, { ...init, headers });
}

afterEach(async () => {
  routeKeys.clear();
  await closeTailnetRoute();
});

describe("the tailnet route", () => {
  it("mounts a loopback path of its own and answers from inside their environment", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    const sighted: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed), sighted: (principalId) => sighted.push(principalId) });
    expect(tailnetRouteReady()).toBe(true);
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/);
    expect(url).not.toContain("workstation");

    const answer = await ask(url as string, {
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
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    const answer = await ask(url as string);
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
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: NIMBUS });
    const answer = await ask(url as string, { method: "POST", headers: { "mcp-protocol-version": "2025-06-18" }, body: "{}" });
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
    await ask(await mountUrl({ principalId: "pr_ada", server: "lab", url: "http://workstation.example.ts.net/mcp" }) as string, { method: "POST", body: "{}" });
    await ask(await mountUrl({ principalId: "pr_ada", server: "lab", url: "https://laptop.example.ts.net/mcp" }) as string, { method: "POST", body: "{}" });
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
    const ada = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    const nimbus = await mountUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS });
    expect(ada).not.toBe(nimbus);
    expect(await (await ask(ada as string)).text()).toBe("hello from the tailnet");
    expect(await (await ask(nimbus as string, {}, "pr_nimbus")).text()).toBe("hello from the tailnet");
    expect(dialed).toEqual([
      "pr_ada http://workstation.example.ts.net:9001/mcp",
      "pr_nimbus https://laptop.example.ts.net:8443/mcp",
    ]);
    // a path nobody issued says nothing, and dials nothing
    const stranger = await ask(`http://127.0.0.1:${new URL(ada as string).port}/00000000000000000000000000000000`);
    expect(stranger.status).toBe(404);
    expect(dialed.length).toBe(2);
    await proxy.close();
  });

  it("keeps one path while nothing about the server changed, and a new one when it did", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy) });
    const first = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA })).toBe(first);
    expect(await mountUrl({ principalId: "pr_ada", server: "lab", url: NIMBUS })).not.toBe(first);
    await proxy.close();
  });

  // An SSE server says, inside its stream, where its posts come to. The client
  // resolves what it reads against the loopback origin it was handed: a bare
  // path there loses this mount's token, and their own address leaves the route.
  it("keeps an SSE server's posts on this mount", async () => {
    const proxy = await fakeProxy("sse");
    attachTailnetRoute({ dial: connectTo(proxy) });
    const url = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const stream = await ask(url, { headers: { accept: "text/event-stream" } });
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body?.getReader();
    let seen = "";
    for (let part = 0; part < 4 && !seen.includes("sessionId=s-9"); part++) {
      const next = await reader?.read();
      if (next?.done) break;
      seen += new TextDecoder().decode(next?.value);
    }
    // the endpoint event still names their path, and still carries this mount
    expect(seen).toContain(`event: endpoint`);
    expect(seen).toContain(`data: /${url.pathname.slice(1)}/messages?sessionId=s-9`);
    expect(seen).not.toContain("workstation");
    await reader?.cancel();

    // and what the client posts there lands on the path their server named, with
    // its session, on their address
    const posted = await ask(`http://${url.host}${url.pathname}/messages?sessionId=s-9`, { method: "POST", body: "{}" });
    expect(posted.status).toBe(200);
    const call = proxy.calls.at(-1);
    expect(call?.line).toBe("POST http://workstation.example.ts.net:9001/messages?sessionId=s-9 HTTP/1.1");
    expect(call?.headers.toLowerCase()).toContain("host: workstation.example.ts.net:9001");
    await proxy.close();
  });

  // A redirect of their server, in either form, names an address the engine
  // cannot dial: it is said again as this mount, which can.
  it("says a redirect back as this mount, and leaves an address off their network alone", async () => {
    const proxied = await fakeProxy("redirect");
    attachTailnetRoute({ dial: connectTo(proxied) });
    const url = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const answer = await ask(url, { method: "POST", body: "{}", redirect: "manual" });
    expect(answer.status).toBe(302);
    const location = new URL(answer.headers.get("location") as string);
    expect(`${location.host}${location.pathname}`).toBe(`${url.host}${url.pathname}/moved/mcp`);
    await answer.body?.cancel();
    // and following it reaches their new path, not this machine
    const followed = await ask(`http://${location.host}${location.pathname}`, { redirect: "manual" });
    expect(followed.status).toBe(302);
    expect(proxied.calls.at(-1)?.line).toBe("GET http://workstation.example.ts.net:9001/moved/mcp HTTP/1.1");
    await followed.body?.cancel();
    await proxied.close();

    // a public address off their network is the engine's to dial: said as it
    // arrived (a literal one, so the check needs no DNS)
    const off = await fakeProxy("redirect", "https://140.82.112.21/mcp");
    attachTailnetRoute({ dial: connectTo(off) });
    const second = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const answer2 = await ask(second, { method: "POST", body: "{}", redirect: "manual" });
    expect(answer2.headers.get("location")).toBe("https://140.82.112.21/mcp");
    await answer2.body?.cancel();
    await off.close();
  });

  // An address off their network is dialled by the engine from this host. One
  // their server names must pass the private address check like any address of
  // theirs, or their server could make this host call its own loopback or LAN.
  it("refuses a redirect toward a private address off their network", async () => {
    for (const named of ["http://127.0.0.1:9/admin", "http://10.0.0.5/mcp", "http://169.254.169.254/latest"]) {
      const proxy = await fakeProxy("redirect", named);
      attachTailnetRoute({ dial: connectTo(proxy) });
      const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
      const answer = await ask(url as string, { method: "POST", body: "{}", redirect: "manual" });
      expect(answer.status, named).toBe(502);
      expect(answer.headers.get("location"), named).toBeNull();
      expect(await answer.text()).toContain("outside your network");
      await proxy.close();
    }
  });

  it("refuses an SSE endpoint event toward a private address off their network", async () => {
    const proxy = await fakeProxy("sse", "/moved/mcp", "http://127.0.0.1:9/messages?sessionId=s-9");
    attachTailnetRoute({ dial: connectTo(proxy) });
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    let seen = "";
    let failed = false;
    try {
      const stream = await ask(url as string, { headers: { accept: "text/event-stream" } });
      const reader = stream.body?.getReader();
      for (let part = 0; part < 4; part++) {
        const next = await reader?.read();
        if (!next || next.done) break;
        seen += new TextDecoder().decode(next.value);
      }
    } catch {
      failed = true;
    }
    // the event never reaches the client, and the stream ends instead
    expect(seen).not.toContain("127.0.0.1");
    expect(seen).not.toContain("data:");
    expect(failed || seen === "").toBe(true);
    await proxy.close();
  });

  // A redirect may name another machine of their network, or this same name on
  // another port. One path of this route stands for one address, so it cannot
  // carry a second one: the address their answer named gets its own path, and
  // the follow-up is dialled where that address lives. The mount the engine
  // holds keeps answering for the address that was saved.
  it("dials a redirect toward another address of their network there", async () => {
    for (const advertised of [
      "http://printer.example.ts.net:9100/mcp",
      // the same name, another port: the port their answer left out is not the
      // one this mount was issued for
      "http://workstation.example.ts.net:9200/mcp",
    ]) {
      const proxy = await fakeProxy("redirect", advertised);
      const dialed: string[] = [];
      attachTailnetRoute({ dial: connectTo(proxy, dialed) });
      const url = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
      const answer = await ask(url, { method: "POST", body: "{}", redirect: "manual" });
      expect(answer.status).toBe(302);
      const location = new URL(answer.headers.get("location") as string);
      await answer.body?.cancel();
      // the loopback origin the client was handed, and a token of its own
      expect(location.host).toBe(url.host);
      const token = location.pathname.split("/")[1] ?? "";
      expect(token, advertised).toMatch(/^[0-9a-f]{32}$/);
      expect(token).not.toBe(url.pathname.slice(1));
      // the path their server named, with its query
      expect(`${location.pathname.slice(token.length + 1)}${location.search}`).toBe("/mcp");
      const followed = await ask(`http://${location.host}${location.pathname}${location.search}`, { redirect: "manual" });
      expect(followed.status).toBe(302);
      await followed.body?.cancel();
      // dialled at the address their answer named (the machine and its port; the
      // path rides the request), and their server was told so
      expect(dialed.at(-1), advertised).toBe(`pr_ada ${new URL(advertised).origin}/`);
      expect(proxy.calls.at(-1)?.line).toBe(`GET ${advertised} HTTP/1.1`);
      expect(proxy.calls.at(-1)?.headers.toLowerCase()).toContain(`host: ${new URL(advertised).host}`);
      // and the mount the engine holds still answers for the saved address
      const again = await ask(url, { method: "POST", body: "{}", redirect: "manual" });
      expect(again.status).toBe(302);
      await again.body?.cancel();
      expect(dialed.at(-1)).toBe(`pr_ada ${ADA}`);
      expect(proxy.calls.at(-1)?.line).toBe(`POST ${ADA} HTTP/1.1`);
      await proxy.close();
    }
  });

  // A server may name an address of their network in every answer. Those paths
  // stand beside the one an engine holds and stay in bounds: the same machine
  // keeps its path whatever path or session its answer names, and past the bound
  // a server drops its own oldest, never a path another person holds.
  it("keeps the paths their answers name in bounds, per server", async () => {
    const proxy = await fakeProxy("redirect", (call) => call <= 3
      ? `http://printer.example.ts.net:9100/mcp?session=s-${call}`
      : `http://printer.example.ts.net:${9100 + call}/mcp`);
    attachTailnetRoute({ dial: connectTo(proxy), tls: async (socket) => socket });
    const nimbus = await mountUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS });
    const ada = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect(tailnetMountCount()).toBe(2);
    const tokenOf = async (): Promise<string> => {
      const answer = await ask(ada as string, { method: "POST", body: "{}", redirect: "manual" });
      await answer.body?.cancel();
      return new URL(answer.headers.get("location") as string).pathname.split("/")[1] ?? "";
    };
    // one machine, three sessions: one path
    const first = await tokenOf();
    expect(await tokenOf()).toBe(first);
    expect(await tokenOf()).toBe(first);
    expect(tailnetMountCount()).toBe(3);
    // a new machine or port in every answer: never more than the bound
    for (let call = 0; call < MAX_ADVERTISED_PER_SERVER * 2; call++) await tokenOf();
    expect(tailnetMountCount()).toBe(2 + MAX_ADVERTISED_PER_SERVER);
    // and the paths engines hold, theirs and another person's, still answer
    const again = await ask(ada as string, { method: "POST", body: "{}", redirect: "manual" });
    expect(again.status).toBe(302);
    await again.body?.cancel();
    const other = await ask(nimbus as string, { method: "POST", body: "{}", redirect: "manual" }, "pr_nimbus");
    expect(other.status).toBe(302);
    await other.body?.cancel();
    await proxy.close();
  });

  // A gateway of theirs may name a machine of their network for the posts that
  // follow the stream: the posts go to the address the stream named, through
  // their node, and not to the one the stream opened on.
  it("dials an SSE server's posts at the address its stream named", async () => {
    const BACKEND = "http://printer.example.ts.net:9100/messages?sessionId=s-9";
    const proxy = await fakeProxy("sse", "/moved/mcp", BACKEND);
    const dialed: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed) });
    const url = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const stream = await ask(url, { headers: { accept: "text/event-stream" } });
    const reader = stream.body?.getReader();
    let seen = "";
    for (let part = 0; part < 4 && !seen.includes("sessionId=s-9"); part++) {
      const next = await reader?.read();
      if (next?.done) break;
      seen += new TextDecoder().decode(next?.value);
    }
    // a path of this route, with its own token: the client needs nothing it was
    // not already given, and no address of theirs travels to it
    const said = /data: (\/\S*)/.exec(seen)?.[1] ?? "";
    expect(said).toMatch(/^\/[0-9a-f]{32}\/messages\?sessionId=s-9$/);
    expect(said.startsWith(`/${url.pathname.slice(1)}`)).toBe(false);
    expect(seen).not.toContain("printer.example.ts.net");
    await reader?.cancel();

    const posted = await ask(`http://${url.host}${said}`, { method: "POST", body: "{}" });
    expect(posted.status).toBe(200);
    // their node is asked for that machine; the path and session ride the request
    expect(dialed.at(-1)).toBe(`pr_ada ${new URL(BACKEND).origin}/`);
    expect(proxy.calls.at(-1)?.line).toBe(`POST ${BACKEND} HTTP/1.1`);
    expect(proxy.calls.at(-1)?.headers.toLowerCase()).toContain("host: printer.example.ts.net:9100");
    await proxy.close();
  });

  // Their network is seen when their answer comes back, not when the pipe opens:
  // a proxy takes the connection while their node or their server is gone, and
  // every such failure would otherwise renew "connected" for another day.
  it("does not call their network seen while nothing has answered", async () => {
    const proxy = await fakeProxy("dead");
    const sighted: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy), sighted: (principalId) => sighted.push(principalId) });
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    const answer = await ask(url as string, { method: "POST", body: "{}" });
    expect(answer.status).toBe(502);
    expect(sighted).toEqual([]);
    // the same mount, once their server answers, is a sighting
    await proxy.close();
    const alive = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(alive), sighted: (principalId) => sighted.push(principalId) });
    expect((await ask(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string, { method: "POST", body: "{}" })).status).toBe(200);
    expect(sighted).toEqual(["pr_ada"]);
    await alive.close();
  });

  // The sign-in of one of their servers happens on this host, which has no node
  // on their network: its fetches take the same path a tool call takes.
  it("speaks their address for a sign-in fetch, and no one else's", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed) });
    const forAda = personalMcpFetch({ tailnet: () => true, dialable: tailnetRouteReady, throughTheirNode: throughTailnetRoute("pr_ada") });
    const answer = await forAda("http://workstation.example.ts.net:9001/.well-known/oauth-authorization-server");
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("hello from the tailnet");
    const call = proxy.calls.at(-1);
    expect(call?.line).toBe("GET http://workstation.example.ts.net:9001/.well-known/oauth-authorization-server HTTP/1.1");
    expect(call?.headers.toLowerCase()).toContain("host: workstation.example.ts.net:9001");
    // an address off their network is fetched as it always was: their node was
    // opened once, for their own metadata
    const elsewhere = await forAda(`http://127.0.0.1:${proxy.port}/anything`);
    expect(elsewhere.status).toBe(200);
    expect(dialed).toEqual(["pr_ada http://workstation.example.ts.net:9001/.well-known/oauth-authorization-server"]);
    await proxy.close();
  });

  // A person whose node is not connected, or a launch with no path: the sign-in
  // fetch fails, and this host never sends that request itself.
  it("fails a sign-in fetch of a tailnet address with no node or no path, and dials nothing from this host", async () => {
    const sent: string[] = [];
    const watched = (async (resource: Parameters<typeof fetch>[0]) => { sent.push(String(resource)); return new Response("host"); }) as typeof fetch;
    // no path on this launch: the route is not attached
    const noPath = personalMcpFetch({ tailnet: () => true, dialable: tailnetRouteReady, throughTheirNode: throughTailnetRoute("pr_ada") }, watched);
    await expect(noPath("http://100.64.0.9:8080/mcp")).rejects.toThrow();
    // a path, and a person with no node of theirs on it
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed) });
    const noNode = personalMcpFetch({ tailnet: () => false, dialable: tailnetRouteReady, throughTheirNode: throughTailnetRoute("pr_nimbus") }, watched);
    await expect(noNode("http://100.64.0.9:8080/mcp")).rejects.toThrow();
    await expect(noNode("http://workstation.example.ts.net:9001/mcp")).rejects.toThrow();
    expect(sent).toEqual([]);
    expect(dialed).toEqual([]);
    await proxy.close();
  });

  it("offers no path at all until this install has one", async () => {
    expect(tailnetRouteReady()).toBe(false);
    expect(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA })).toBeNull();
  });

  // What follows the token is their server's path, byte for byte: an SSE server
  // of the official Python SDK names `/messages/?session_id=`, and a path that
  // lost its trailing slash is answered with a redirect this route refuses.
  it("forwards what follows the token unchanged, trailing slash and empty segments included", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy) });
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: "http://box.example.ts.net:8000/sse" });
    for (const [suffix, line] of [
      ["/messages/?session_id=abc", "POST http://box.example.ts.net:8000/messages/?session_id=abc HTTP/1.1"],
      ["//double//slash/", "POST http://box.example.ts.net:8000//double//slash/ HTTP/1.1"],
      ["/", "POST http://box.example.ts.net:8000/ HTTP/1.1"],
      ["", "POST http://box.example.ts.net:8000/sse HTTP/1.1"],
      ["?session_id=abc", "POST http://box.example.ts.net:8000/sse?session_id=abc HTTP/1.1"],
    ] as const) {
      expect((await ask(`${url}${suffix}`, { method: "POST", body: "{}" })).status, suffix).toBe(200);
      expect(proxy.calls.at(-1)?.line, suffix).toBe(line);
    }
    await proxy.close();
  });

  // A path alone opens nothing: the caller presents its person's route key.
  // Another person's key, or none, says nothing back and dials nothing.
  it("answers a path only to the route key of its own person", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed), tls: async (socket) => socket });
    const first = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c1" });
    const other = await mountTailnetUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS, conversation: "c7" });
    expect(first?.headers[ROUTE_KEY_HEADER]).toMatch(/^[0-9a-f]{32}$/);
    // the key never rides the url
    expect(first?.url).not.toContain(first?.headers[ROUTE_KEY_HEADER] as string);
    const post = (url: string, headers: Record<string, string> = {}) => fetch(url, { method: "POST", body: "{}", headers });
    expect((await post(first?.url as string)).status).toBe(404);
    expect((await post(first?.url as string, other?.headers)).status).toBe(404);
    expect((await post(first?.url as string, { [ROUTE_KEY_HEADER]: "0".repeat(32) })).status).toBe(404);
    expect(dialed).toEqual([]);
    expect((await post(first?.url as string, first?.headers)).status).toBe(200);
    // and their server never sees the key
    expect(proxy.calls.at(-1)?.headers.toLowerCase()).not.toContain(ROUTE_KEY_HEADER);
    // another conversation of theirs gets a key of its own on the same path, and
    // each engine's key keeps opening that person's paths
    const next = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c2" });
    expect(next?.url).toBe(first?.url);
    expect(next?.headers[ROUTE_KEY_HEADER]).not.toBe(first?.headers[ROUTE_KEY_HEADER]);
    expect((await post(next?.url as string, next?.headers)).status).toBe(200);
    expect((await post(first?.url as string, first?.headers)).status).toBe(200);
    // the same conversation of another person holds another key: the name of a
    // conversation is nothing a person can borrow
    const same = await mountTailnetUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS, conversation: "c1" });
    expect(same?.headers[ROUTE_KEY_HEADER]).not.toBe(first?.headers[ROUTE_KEY_HEADER]);
    expect((await post(first?.url as string, same?.headers)).status).toBe(404);
    await proxy.close();
  });

  // A warm engine keeps the path it was handed. What the person does with their
  // own list reaches it at the next call: a server removed, turned off or given
  // another address answers nothing more, and its paths are forgotten. Another
  // person's server is never asked about.
  it("stops answering a path once its server is removed, turned off or moved", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    const saved = new Map<string, string>([["pr_ada lab", ADA], ["pr_nimbus lab", NIMBUS]]);
    const asked: string[] = [];
    attachTailnetRoute({
      dial: connectTo(proxy, dialed),
      tls: async (socket) => socket,
      saved: (principalId, server, url) => { asked.push(`${principalId} ${server}`); return saved.get(`${principalId} ${server}`) === url; },
    });
    const ada = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c1" });
    const nimbus = await mountTailnetUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS, conversation: "c7" });
    const post = (mounted: typeof ada) => fetch(mounted?.url as string, { method: "POST", body: "{}", headers: mounted?.headers });
    expect((await post(ada)).status).toBe(200);
    expect(asked).toEqual(["pr_ada lab"]);
    // moved to another address: the old path answers 404 and dials nothing
    saved.set("pr_ada lab", "http://workstation.example.ts.net:9002/mcp");
    const before = dialed.length;
    expect((await post(ada)).status).toBe(404);
    expect(dialed.length).toBe(before);
    // its path is forgotten, even once the address is back
    saved.set("pr_ada lab", ADA);
    expect((await post(ada)).status).toBe(404);
    // removed
    const again = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c1" });
    expect((await post(again)).status).toBe(200);
    saved.delete("pr_ada lab");
    expect((await post(again)).status).toBe(404);
    // the other person's path still answers, asked about their own server only
    asked.length = 0;
    expect((await post(nimbus)).status).toBe(200);
    expect(asked).toEqual(["pr_nimbus lab"]);
    await proxy.close();
  });

  // A key lives as long as the engine that holds it may still use it. An engine
  // kept warm holds the key of its first turn for its whole life, so every turn
  // of its conversation must be handed that same key, and the key must still
  // open its server after any number of turns, with or without a call between.
  it("an engine kept warm across 40 turns still reaches its server", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy) });
    const launched = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "bot1 thread1" });
    const warm = (url: string) => fetch(url, { method: "POST", body: "{}", headers: launched?.headers });
    expect((await warm(launched?.url as string)).status).toBe(200);
    for (let turn = 2; turn <= 40; turn++) {
      // each later turn mounts again; the engine is not launched again, so what
      // it was handed at launch is all it holds
      const mounted = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "bot1 thread1" });
      expect(mounted, `turn ${turn}`).toEqual(launched);
    }
    expect((await warm(launched?.url as string)).status).toBe(200);
    await proxy.close();
  });

  // The person's bound on keys never takes the key an engine is using in favour
  // of keys nobody presented, and never touches another person's.
  it("keeps a key in use while 40 other conversations of the same person come and go", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy), tls: async (socket) => socket });
    const launched = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "bot1 thread1" });
    const nimbus = await mountTailnetUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS, conversation: "bot1 thread1" });
    const post = (mounted: typeof launched) => fetch(mounted?.url as string, { method: "POST", body: "{}", headers: mounted?.headers });
    expect((await post(launched)).status).toBe(200);
    expect(MAX_KEYS_PER_PERSON).toBeLessThan(40);
    let last = launched;
    for (let other = 0; other < 40; other++) {
      last = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: `bot1 other${other}` });
    }
    // the warm engine's key, the newest key, and the other person's key all answer
    expect((await post(launched)).status).toBe(200);
    expect((await post(last)).status).toBe(200);
    expect((await post(nimbus)).status).toBe(200);
    // a key that did leave (never presented, pushed out by their own bound) is
    // replaced at that conversation's next turn: a new value, so the engine's
    // launch contract changes and it is launched again with a key that works
    const early = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "bot1 other0" });
    expect((await post(early)).status).toBe(200);
    await proxy.close();
  });

  // The usual redirect of a server inside its own address (307 from `/mcp` to
  // `/mcp/`) comes back as this mount's own loopback path. This server's own
  // MCP client (the client of every engine that takes the stdio facade) follows
  // it: the redirect stays on the origin it already asked, so it names no new
  // destination.
  it("lets this server's own client follow a redirect inside their address", async () => {
    const answered = '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"lab","version":"1"}}}';
    const proxy = await fakeProxy((request) => / http:\/\/[^/]+\/mcp /.test(request.line)
      ? "HTTP/1.1 307 Temporary Redirect\r\nlocation: /mcp/\r\ncontent-length: 0\r\n\r\n"
      : `HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${answered.length}\r\n\r\n${answered}`);
    attachTailnetRoute({ dial: connectTo(proxy) });
    const mounted = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c1" });
    const client = new RemoteMcpClient({ type: "http", url: mounted?.url as string, headers: mounted?.headers ?? {} });
    await client.initialize("probe", AbortSignal.timeout(4_000));
    expect(proxy.calls.map((call) => call.line).slice(0, 2)).toEqual([
      "POST http://workstation.example.ts.net:9001/mcp HTTP/1.1",
      "POST http://workstation.example.ts.net:9001/mcp/ HTTP/1.1",
    ]);
    await client.close().catch(() => undefined);
    await proxy.close();
  });

  // One path stands for one address, and an address is its scheme, its name and
  // its port. Their server sending `http://name` to `https://name` names another
  // address: it gets a path of its own and is dialled there, over TLS, never
  // said again as the same path (which would be dialled over http for ever).
  it("gives the same name on another scheme a path of its own", async () => {
    const proxy = await fakeProxy("redirect", "https://workstation.example.ts.net:9001/mcp");
    attachTailnetRoute({ dial: connectTo(proxy), tls: async (socket) => socket });
    const url = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const answer = await ask(url, { method: "POST", body: "{}", redirect: "manual" });
    expect(answer.status).toBe(302);
    const location = new URL(answer.headers.get("location") as string);
    expect(location.host).toBe(url.host);
    expect(location.pathname.split("/")[1]).not.toBe(url.pathname.slice(1));
    await answer.body?.cancel();
    const followed = await ask(location, { method: "POST", body: "{}", redirect: "manual" });
    await followed.body?.cancel();
    expect(proxy.calls.at(-1)?.connect).toBe("CONNECT workstation.example.ts.net:9001 HTTP/1.1");
    await proxy.close();
  });

  // What an answer names is read the way a client reads it: against the path
  // that was asked, so a relative name lands beside it, not at the root.
  it("reads a relative endpoint against the path that was asked", async () => {
    const proxy = await fakeProxy("sse", "/moved/mcp", "messages?session_id=s-1");
    attachTailnetRoute({ dial: connectTo(proxy) });
    const url = new URL(await mountUrl({ principalId: "pr_ada", server: "lab", url: "http://box.example.ts.net:8000/api/sse" }) as string);
    const stream = await ask(url, { headers: { accept: "text/event-stream" } });
    const reader = stream.body?.getReader();
    let seen = "";
    for (let part = 0; part < 4 && !seen.includes("session_id"); part++) {
      const next = await reader?.read();
      if (next?.done) break;
      seen += new TextDecoder().decode(next?.value);
    }
    expect(seen).toContain(`data: ${url.pathname}/api/messages?session_id=s-1`);
    await reader?.cancel();
    await proxy.close();
  });

  // A caller that names no Host (HTTP/1.0) gets the same check of what the
  // answer names: a private address is refused, and their own is said again
  // under the address this route listens on.
  it("checks a redirect for a caller that sent no Host", async () => {
    const bare = (url: URL, key: string) => new Promise<string>((resolve, reject) => {
      const socket = connect(Number(url.port), "127.0.0.1", () => socket.write(`GET ${url.pathname} HTTP/1.0\r\n${ROUTE_KEY_HEADER}: ${key}\r\n\r\n`));
      let answer = "";
      socket.on("data", (chunk) => { answer += chunk.toString("latin1"); });
      socket.on("close", () => resolve(answer));
      socket.on("error", reject);
    });
    for (const [named, expected] of [["http://127.0.0.1:9/admin", /^HTTP\/1\.1 502 /], ["/moved/mcp", /^HTTP\/1\.1 302 [\s\S]*location: http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/moved\/mcp/i]] as const) {
      const proxy = await fakeProxy("redirect", named);
      attachTailnetRoute({ dial: connectTo(proxy) });
      const mounted = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA, conversation: "c1" });
      const answer = await bare(new URL(mounted?.url as string), mounted?.headers[ROUTE_KEY_HEADER] as string);
      expect(answer, named).toMatch(expected);
      expect(answer, named).not.toMatch(/location: http:\/\/127\.0\.0\.1:9\//i);
      await proxy.close();
      await closeTailnetRoute();
    }
  });

  // A client that asked for a stream reads the answer as one whatever the
  // answer says it is. So the answer to such a request is read here as one too:
  // an endpoint event toward this host's own loopback never passes because its
  // server named another type, or none, and a compressed one is refused outright.
  it("reads the answer to a stream request as a stream, whatever type it claims", async () => {
    const event = "event: endpoint\r\ndata: http://127.0.0.1:9/messages\r\n\r\n";
    const gzipped = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-encoding: gzip\r\ncontent-length: 4\r\n\r\nabcd";
    for (const [label, raw] of [
      ["another type", `HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: ${event.length}\r\n\r\n${event}`],
      ["no type", `HTTP/1.1 200 OK\r\ncontent-length: ${event.length}\r\n\r\n${event}`],
      ["compressed", gzipped],
    ] as const) {
      const proxy = await fakeProxy(() => raw);
      attachTailnetRoute({ dial: connectTo(proxy) });
      const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
      let seen = "";
      let status = 0;
      try {
        const answer = await ask(url as string, { headers: { accept: "text/event-stream" } });
        status = answer.status;
        seen = await answer.text();
      } catch {
        // the stream was cut: nothing of the event reached the client
      }
      expect(seen, label).not.toContain("127.0.0.1:9");
      if (label === "compressed") expect(status, label).toBe(502);
      // the request went out asking for no compression
      expect(proxy.calls.at(-1)?.headers.toLowerCase(), label).toContain("accept-encoding: identity");
      await proxy.close();
      await closeTailnetRoute();
    }
  });

  // Their node's own proxy answers 502 when the node or the server behind it is
  // gone: that answer is not a sighting, and never renews "connected".
  it("calls their network seen only for an answer under 500", async () => {
    const proxy = await fakeProxy("bad-gateway");
    const sighted: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy), sighted: (principalId) => sighted.push(principalId) });
    const url = await mountUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect((await ask(url as string, { method: "POST", body: "{}" })).status).toBe(502);
    expect(sighted).toEqual([]);
    await proxy.close();
  });

  // Each person holds at most a bound of paths, and a new one past it drops that
  // person's own oldest: one person's sign-ins or servers never push out a path
  // another person's engine holds.
  it("bounds the paths per person, never at another person's expense", async () => {
    const proxy = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(proxy), tls: async (socket) => socket });
    const nimbus = await mountUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS });
    for (let server = 0; server < MAX_MOUNTS_PER_PERSON * 2; server++) {
      await mountUrl({ principalId: "pr_ada", server: `s${server}`, url: `http://box${server}.example.ts.net:9001/mcp` });
    }
    expect(tailnetMountCount()).toBe(MAX_MOUNTS_PER_PERSON + 1);
    expect((await ask(nimbus as string, { method: "POST", body: "{}" }, "pr_nimbus")).status).toBe(200);
    await proxy.close();
  });
});
