// The path from a turn on the Sagax host into one person's own Tailscale
// network. The engine connects from this host, and this host has no node on
// their tailnet: only their own server environment does, with its userspace
// tailscaled and its local proxy (server/bots/bot-tailscale-sandbox.ts). So a
// turn never dials their address itself. It dials an endpoint of this module,
// and this module opens the call inside their environment
// (server/sandbox/sandbox-tailnet-dial.ts) and speaks it there, over their node
// and nobody else's.
//
// What the person saves stays what they saved: only the mounted url points
// here. Each mount gets its own unguessable path on a listener bound to
// 127.0.0.1, and a path answers only for the person and the server it was
// issued for, so another person's turn on the same host cannot reach their
// network through it. No ingress, no public address, no shared node, and no
// secret in the url: their own token still rides in the headers the engine
// sends, and this endpoint forwards it and forgets it.
import { createServer, request as httpRequest, type ClientRequestArgs, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect as tlsConnect } from "node:tls";
import { randomBytes } from "node:crypto";
import { PassThrough, type Duplex } from "node:stream";

/** Opens a byte connection that ends inside one person's server environment, at
 * their proxy. Provided by the boot wiring (their own sandbox handle); tests
 * hand a fake. */
export type TailnetDialer = (input: { principalId: string; url: string }) => Promise<Duplex>;
/** Wraps a tunneled socket in TLS. The proxy carries `CONNECT` for an https
 * address; everything after that is end to end with their server. */
export type TailnetTlsWrapper = (socket: Duplex, servername: string) => Promise<Duplex>;

export interface TailnetRouteWiring {
  dial: TailnetDialer;
  /** A call came back through their node: their own network is up right now
   * (server/people/personal-tailnet.ts bounds the answer by this). */
  sighted?: (principalId: string) => void;
  /** Only a test replaces it. */
  tls?: TailnetTlsWrapper;
}

interface TailnetMount {
  principalId: string;
  server: string;
  url: string;
  /** The last call that went through: a mount nobody uses is dropped. */
  lastSeen: number;
}

/** A mount nobody has called in a day: the engine that held it is long gone,
 * and the next turn issues a fresh path. */
const MOUNT_IDLE_MS = 24 * 60 * 60_000;
/** A mount per person per server, plus room for the ones still warming. */
const MAX_MOUNTS = 500;
/** How long the proxy may take to answer a `CONNECT`. */
const TUNNEL_MS = 15_000;
/** How long the server behind it may take to start its answer. A streamed
 * answer (SSE) is never cut once it has started. */
const ANSWER_MS = 30_000;
/** How long a path may take to open: their environment starting, the command
 * inside it, their node, the handshake. Nothing upstream answers this, so the
 * person gets an answer of their own instead of a turn that waits forever. */
const OPEN_MS = 20_000;

/** Headers this endpoint answers for, never passes on as they arrived. The
 * body travels as it arrived, byte for byte, so a declared content-length still
 * describes it and is kept; `transfer-encoding` is not, because the request is
 * written on a fresh connection and chunking is this connection's business. */
const DROP_REQUEST = new Set(["connection", "keep-alive", "keepalive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "expect", "host"]);
const DROP_RESPONSE = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "date"]);

let wiring: TailnetRouteWiring | null = null;
let listener: Server | null = null;
let listening: Promise<number> | null = null;
/** token -> the mount it was issued for. A token is 16 random bytes: guessing
 * one is not a way in, and it names no person. */
const mounts = new Map<string, TailnetMount>();

/** Called once at boot, with the handle of this install's server environments.
 * Without it the route is not ready and no turn mounts a tailnet address. */
export function attachTailnetRoute(next: TailnetRouteWiring): void {
  wiring = next;
}

/** Whether this launch can dial a tailnet address for a person: the second half
 * of the mount's answer (server/index-leaves/personalHostRefusalCached.ts). */
export function tailnetRouteReady(): boolean {
  return wiring !== null;
}

/** The loopback origin this route serves, starting the listener on demand. An
 * ephemeral port on 127.0.0.1: this is never the port a person opens a page on,
 * and it never leaves this machine. */
function listenOnce(): Promise<number> {
  if (listening) return listening;
  listening = new Promise<number>((resolve, reject) => {
    const server = createServer((req, res) => void handle(req, res));
    server.once("error", (error) => { listener = null; reject(error); });
    server.listen(0, "127.0.0.1", () => {
      listener = server;
      const address = server.address();
      if (address && typeof address === "object") resolve(address.port);
      else reject(new Error("the tailnet route could not bind to this machine"));
    });
    // A listener of its own never keeps the process, or a test worker, alive.
    server.unref();
  }).catch((error: unknown) => {
    listening = null;
    throw error;
  });
  return listening;
}

/** Drop a mount nobody called for a day, and the oldest when the map is full. */
function sweep(now: number): void {
  for (const [token, mount] of mounts) {
    if (now - mount.lastSeen > MOUNT_IDLE_MS) mounts.delete(token);
  }
  while (mounts.size >= MAX_MOUNTS) {
    const oldest = [...mounts.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
    if (!oldest) break;
    mounts.delete(oldest[0]);
  }
}

/** The token of one person's own server, kept while nothing about it changed so
 * an engine that stays warm between turns keeps the address it already has. */
function tokenFor(input: { principalId: string; server: string; url: string }, now: number): string {
  for (const [token, mount] of mounts) {
    if (mount.principalId === input.principalId && mount.server === input.server) {
      if (mount.url !== input.url) mounts.delete(token);
      else { mount.lastSeen = now; return token; }
    }
  }
  const token = randomBytes(16).toString("hex");
  mounts.set(token, { ...input, lastSeen: now });
  return token;
}

/** The url a turn mounts instead of a tailnet address, or null when this launch
 * has no path to their network (the address then stays out of the turn). */
export async function mountTailnetUrl(input: { principalId: string; server: string; url: string }): Promise<string | null> {
  if (!wiring) return null;
  let target: URL;
  try {
    target = new URL(input.url);
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;
  const now = Date.now();
  sweep(now);
  const token = tokenFor(input, now);
  const port = await listenOnce();
  // Only the token is on the path: the address, its port and its path stay in
  // this process, so nothing a person typed leaks into a url an engine holds.
  return `http://127.0.0.1:${port}/${token}`;
}

/** Fails when a step takes longer than its budget. The step itself is left
 * alone: whoever opened it is closed by the caller's own cleanup. */
function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    timer.unref?.();
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error instanceof Error ? error : new Error(message)); },
    );
  });
}

function refuse(res: ServerResponse, status: number, text: string): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end(`${text}\n`);
}

/** The address as a proxy must be asked for it, port always written out: a
 * proxy dials that text as an address, and an address with no port is a dialing
 * error there, never a default. The url a person saved may well leave the port
 * out, so this writes the one its scheme means. */
function authority(target: URL): string {
  if (target.port) return target.host;
  return `${target.hostname}:${target.protocol === "https:" ? "443" : "80"}`;
}

/** The headers their server gets: what the engine sent, less what this endpoint
 * answers for, with the Host of the address they saved (a server that serves
 * several names reads that, not this loopback one). */
function forwardedHeaders(req: IncomingMessage, target: URL): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || DROP_REQUEST.has(name.toLowerCase())) continue;
    headers[name] = value;
  }
  headers.host = target.host;
  return headers;
}

/** A Duplex is not a socket: a pooled HTTP client asks for these five. */
function asSocket(stream: Duplex): Duplex {
  const socket = stream as Duplex & Record<string, unknown>;
  for (const name of ["setTimeout", "setNoDelay", "setKeepAlive", "ref", "unref"]) {
    if (typeof socket[name] !== "function") socket[name] = () => stream;
  }
  return socket;
}

/** The proxy's answer to `CONNECT`, with everything it sent after the header
 * line put back in front of the stream the TLS handshake reads next. */
async function expectTunnel(source: Duplex, target: URL): Promise<Duplex> {
  let buffered = Buffer.alloc(0);
  const rest = await new Promise<Duplex>((resolve, reject) => {
    let done = false;
    const settle = (next: Duplex | Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      source.removeListener("data", onData);
      source.removeListener("error", onError);
      if (next instanceof Error) reject(next);
      else resolve(next);
    };
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf("\r\n\r\n");
      if (end < 0) {
        if (buffered.length > 8192) settle(new Error("the proxy's answer to the tunnel was too long"));
        return;
      }
      const statusLine = buffered.subarray(0, buffered.indexOf("\r\n") > 0 ? buffered.indexOf("\r\n") : end).toString("utf8");
      if (!/^HTTP\/1\.[01] 2\d\d/.test(statusLine)) {
        settle(new Error(`the proxy in your server environment refused the tunnel (${statusLine.slice(0, 48)})`));
        return;
      }
      const tail = buffered.subarray(end + 4);
      if (typeof (source as unknown as { unshift?: (chunk: Buffer) => void }).unshift === "function") {
        (source as unknown as { unshift: (chunk: Buffer) => void }).unshift(tail);
        settle(source);
        return;
      }
      // A plain Duplex (a test double) cannot take bytes back: put them in
      // front of a stream that then carries the rest.
      const carry = new PassThrough();
      if (tail.length) carry.write(tail);
      source.pipe(carry);
      source.on("end", () => carry.end());
      settle(carry);
    };
    const onError = (error: Error) => settle(error);
    const timer = setTimeout(() => settle(new Error("the proxy in your server environment did not answer")), TUNNEL_MS);
    timer.unref?.();
    source.on("data", onData);
    source.on("error", onError);
    const asked = authority(target);
    source.write(`CONNECT ${asked} HTTP/1.1\r\nHost: ${asked}\r\n\r\n`);
  });
  return rest;
}

const plainTls: TailnetTlsWrapper = (socket, servername) => new Promise<Duplex>((resolve, reject) => {
  const secure = tlsConnect({ socket, servername, ALPNProtocols: ["http/1.1"] }, () => {
    secure.removeListener("error", onError);
    resolve(secure);
  });
  const onError = (error: Error) => reject(error);
  secure.once("error", onError);
});

/** A byte stream that ends at their saved address: inside their environment,
 * through their proxy, inside TLS when they saved an https address. */
async function openSocket(mount: TailnetMount, attach: TailnetRouteWiring): Promise<Duplex> {
  const target = new URL(mount.url);
  const source = await attach.dial({ principalId: mount.principalId, url: mount.url });
  if (target.protocol !== "https:") return asSocket(source);
  const tunneled = await expectTunnel(source, target);
  const secure = await (attach.tls ?? plainTls)(tunneled, target.hostname);
  return asSocket(secure);
}

/** One call of one mount: the engine's request, spoken again where their node
 * can answer it. */
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const attach = wiring;
  const token = (req.url ?? "/").split("?")[0].split("/").filter(Boolean)[0] ?? "";
  const mount = mounts.get(token);
  if (!attach || !mount) {
    // A path nobody issued is no one's business, and says nothing back.
    refuse(res, 404, "not found");
    return;
  }
  mount.lastSeen = Date.now();
  let socket: Duplex;
  try {
    socket = await within(openSocket(mount, attach), OPEN_MS, "your server environment did not open a path to your network");
  } catch (error) {
    refuse(res, 502, error instanceof Error ? error.message : "the tailnet call could not be opened");
    return;
  }
  const target = new URL(mount.url);
  const upstream = httpRequest(
    {
      // The request is spoken on the pipe we opened, not on a socket Node would
      // pick: a `createConnection` is only honored when it reads its options and
      // no `agent` is named, so this stays on the default agent (which keeps no
      // connection alive here: every call ends with its pipe).
      createConnection: (_connectOptions: ClientRequestArgs) => socket,
      method: req.method,
      // an https address already sits inside TLS here, so the request keeps its
      // own path; an http one is given to the proxy in absolute form, with its
      // port written out, which is how that proxy reads it
      path: target.protocol === "https:" ? `${target.pathname}${target.search}` : `${target.protocol}//${authority(target)}${target.pathname}${target.search}`,
      headers: forwardedHeaders(req, target),
    },
    (answer) => {
      clearTimeout(timer);
      const headers: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(answer.headers)) {
        if (value === undefined || DROP_RESPONSE.has(name.toLowerCase())) continue;
        headers[name] = Array.isArray(value) ? value.map(String) : String(value);
      }
      res.writeHead(answer.statusCode ?? 502, headers);
      answer.pipe(res);
      answer.on("end", () => res.end());
    },
  );
  const timer = setTimeout(() => {
    if (res.headersSent) return;
    refuse(res, 504, "your MCP server on your Tailscale network did not answer");
    socket.destroy();
    upstream.destroy();
  }, ANSWER_MS);
  timer.unref?.();
  upstream.on("error", () => {
    clearTimeout(timer);
    socket.destroy();
    if (!res.headersSent) refuse(res, 502, "the call to your MCP server was interrupted");
    else res.end();
  });
  res.on("close", () => {
    clearTimeout(timer);
    socket.destroy();
  });
  req.on("aborted", () => {
    socket.destroy();
    upstream.destroy();
  });
  attach.sighted?.(mount.principalId);
  req.pipe(upstream);
}

/** The mounts this launch is holding (a status line and tests). */
export function tailnetMountCount(): number {
  return mounts.size;
}

/** Stop listening and forget every path: a restart, or a test worker ending. */
export async function closeTailnetRoute(): Promise<void> {
  wiring = null;
  mounts.clear();
  listening = null;
  const server = listener;
  listener = null;
  if (!server) return;
  await new Promise<void>((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}
