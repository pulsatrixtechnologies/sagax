// The path a turn takes to a server inside one person's Tailscale network: the
// mounted address is a loopback endpoint with a path nobody else holds, and the
// call it opens ends inside that person's own environment. The in-sandbox side is
// a fake here: a local socket playing the part of their node's proxy. Every name
// and address is an example, never a real tailnet one.
import { connect, createServer, type Server, type Socket } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { attachTailnetRoute, closeTailnetRoute, MAX_ADVERTISED_PER_SERVER, mountTailnetUrl, tailnetAwareFetch, tailnetMountCount, tailnetRouteReady } from "./personal-mcp-route.ts";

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
 * names, or the address it names for its nth call), or nothing at all, like a
 * proxy that takes the connection while the server behind it is gone. */
type Answer = "plain" | "streaming" | "sse" | "redirect" | "dead";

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

  // An SSE server says, inside its stream, where its posts come to. The client
  // resolves what it reads against the loopback origin it was handed: a bare
  // path there loses this mount's token, and their own address leaves the route.
  it("keeps an SSE server's posts on this mount", async () => {
    const proxy = await fakeProxy("sse");
    attachTailnetRoute({ dial: connectTo(proxy) });
    const url = new URL(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const stream = await fetch(url, { headers: { accept: "text/event-stream" } });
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
    const posted = await fetch(`http://${url.host}${url.pathname}/messages?sessionId=s-9`, { method: "POST", body: "{}" });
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
    const url = new URL(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const answer = await fetch(url, { method: "POST", body: "{}", redirect: "manual" });
    expect(answer.status).toBe(302);
    const location = new URL(answer.headers.get("location") as string);
    expect(`${location.host}${location.pathname}`).toBe(`${url.host}${url.pathname}/moved/mcp`);
    await answer.body?.cancel();
    // and following it reaches their new path, not this machine
    const followed = await fetch(`http://${location.host}${location.pathname}`, { redirect: "manual" });
    expect(followed.status).toBe(302);
    expect(proxied.calls.at(-1)?.line).toBe("GET http://workstation.example.ts.net:9001/moved/mcp HTTP/1.1");
    await followed.body?.cancel();
    await proxied.close();

    // an address off their network is theirs to dial: said as it arrived
    const off = await fakeProxy("redirect", "https://public.example/mcp");
    attachTailnetRoute({ dial: connectTo(off) });
    const second = new URL(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const answer2 = await fetch(second, { method: "POST", body: "{}", redirect: "manual" });
    expect(answer2.headers.get("location")).toBe("https://public.example/mcp");
    await answer2.body?.cancel();
    await off.close();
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
      const url = new URL(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
      const answer = await fetch(url, { method: "POST", body: "{}", redirect: "manual" });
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
      const followed = await fetch(`http://${location.host}${location.pathname}${location.search}`, { redirect: "manual" });
      expect(followed.status).toBe(302);
      await followed.body?.cancel();
      // dialled at the address their answer named (the machine and its port; the
      // path rides the request), and their server was told so
      expect(dialed.at(-1), advertised).toBe(`pr_ada ${new URL(advertised).origin}/`);
      expect(proxy.calls.at(-1)?.line).toBe(`GET ${advertised} HTTP/1.1`);
      expect(proxy.calls.at(-1)?.headers.toLowerCase()).toContain(`host: ${new URL(advertised).host}`);
      // and the mount the engine holds still answers for the saved address
      const again = await fetch(url, { method: "POST", body: "{}", redirect: "manual" });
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
    const nimbus = await mountTailnetUrl({ principalId: "pr_nimbus", server: "lab", url: NIMBUS });
    const ada = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    expect(tailnetMountCount()).toBe(2);
    const tokenOf = async (): Promise<string> => {
      const answer = await fetch(ada as string, { method: "POST", body: "{}", redirect: "manual" });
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
    const again = await fetch(ada as string, { method: "POST", body: "{}", redirect: "manual" });
    expect(again.status).toBe(302);
    await again.body?.cancel();
    const other = await fetch(nimbus as string, { method: "POST", body: "{}", redirect: "manual" });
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
    const url = new URL(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string);
    const stream = await fetch(url, { headers: { accept: "text/event-stream" } });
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

    const posted = await fetch(`http://${url.host}${said}`, { method: "POST", body: "{}" });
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
    const url = await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA });
    const answer = await fetch(url as string, { method: "POST", body: "{}" });
    expect(answer.status).toBe(502);
    expect(sighted).toEqual([]);
    // the same mount, once their server answers, is a sighting
    await proxy.close();
    const alive = await fakeProxy();
    attachTailnetRoute({ dial: connectTo(alive), sighted: (principalId) => sighted.push(principalId) });
    expect((await fetch(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA }) as string, { method: "POST", body: "{}" })).status).toBe(200);
    expect(sighted).toEqual(["pr_ada"]);
    await alive.close();
  });

  // The sign-in of one of their servers happens on this host, which has no node
  // on their network: its fetches take the same path a tool call takes.
  it("speaks their address for a sign-in fetch, and no one else's", async () => {
    const proxy = await fakeProxy();
    const dialed: string[] = [];
    attachTailnetRoute({ dial: connectTo(proxy, dialed) });
    const forAda = tailnetAwareFetch("pr_ada");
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

  it("offers no path at all until this install has one", async () => {
    expect(tailnetRouteReady()).toBe(false);
    expect(await mountTailnetUrl({ principalId: "pr_ada", server: "lab", url: ADA })).toBeNull();
  });
});
