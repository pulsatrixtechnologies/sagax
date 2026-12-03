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
// sends, and this endpoint forwards it and forgets it. A path alone opens
// nothing either: the caller must also present the route key of that path's
// person (`ROUTE_KEY_HEADER`), a secret issued per person and per turn
// generation that travels in the mounted server's headers, never in a url.
import { createServer, request as httpRequest, type ClientRequestArgs, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect as tlsConnect } from "node:tls";
import { randomBytes } from "node:crypto";
import { PassThrough, Transform, type Duplex } from "node:stream";

import { personalMcpHostRefusal, personalMcpPrivateAllowed } from "./person-connections.ts";
import { personalMcpRoute, TAILNET_ROUTE_KEY_HEADER, urlOnTailnet } from "./personal-mcp-path.ts";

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
  /** Its address was named by one of their answers, not saved by the person: it
   * stands beside the path an engine holds for that server's name, never in
   * place of it (`tokenFor` leaves these alone). */
  advertised?: boolean;
}

/** A mount nobody has called in a day: the engine that held it is long gone,
 * and the next turn issues a fresh path. */
const MOUNT_IDLE_MS = 24 * 60 * 60_000;
/** The paths one person may hold at once: one per server of theirs, the paths
 * their answers name and the sign-ins under way. A new one past it drops that
 * person's own oldest, never a path another person holds. */
export const MAX_MOUNTS_PER_PERSON = 64;
/** The route keys one person may hold at once: one per turn generation still in
 * use. A new one past it drops that person's own oldest. */
const MAX_KEYS_PER_PERSON = 32;
/** The header a caller presents with every call of a path: the route key of the
 * path's person. Dropped before the call goes on to their server. */
export const ROUTE_KEY_HEADER = TAILNET_ROUTE_KEY_HEADER;
/** The paths one server's answers may name beside the one an engine holds for
 * it: a gateway naming a few machines of their network fits, and a server
 * naming a new address in every answer drops its own oldest, never a path
 * another person holds. */
export const MAX_ADVERTISED_PER_SERVER = 16;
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
const DROP_REQUEST = new Set(["connection", "keep-alive", "keepalive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "expect", "host", ROUTE_KEY_HEADER]);
const DROP_RESPONSE = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "date"]);

let wiring: TailnetRouteWiring | null = null;
let listener: Server | null = null;
let listening: Promise<number> | null = null;
/** token -> the mount it was issued for. A token is 16 random bytes: guessing
 * one is not a way in, and it names no person. */
const mounts = new Map<string, TailnetMount>();
/** route key -> the person it stands for and the turn generation it was issued
 * to. 16 random bytes, like a token, and never part of a url. A warm engine of an
 * earlier generation keeps the key it was spawned with (its spawn contract masks
 * the value, so a new key never relaunches it), and that key keeps opening the
 * person's own paths while it is in use. */
const keys = new Map<string, { principalId: string; generation: string; lastSeen: number }>();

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

/** Drop a mount or a key nobody used for a day and, when one person is at their
 * bound, that person's own oldest: one person's paths never push out another's. */
function sweep(now: number, principalId: string): void {
  for (const [token, mount] of mounts) {
    if (now - mount.lastSeen > MOUNT_IDLE_MS) mounts.delete(token);
  }
  for (const [key, held] of keys) {
    if (now - held.lastSeen > MOUNT_IDLE_MS) keys.delete(key);
  }
  const own = [...mounts.entries()].filter(([, mount]) => mount.principalId === principalId).sort((a, b) => a[1].lastSeen - b[1].lastSeen);
  while (own.length >= MAX_MOUNTS_PER_PERSON) {
    const oldest = own.shift();
    if (oldest) mounts.delete(oldest[0]);
  }
}

/** The route key of one person for one turn generation: the same for every path
 * that turn mounts, a new one for the next generation, so a key read from one
 * turn's configuration stops opening anything once that turn is long gone. */
function keyFor(principalId: string, generation: string, now: number): string {
  for (const [key, held] of keys) {
    if (held.principalId === principalId && held.generation === generation) {
      held.lastSeen = now;
      return key;
    }
  }
  const own = [...keys.entries()].filter(([, held]) => held.principalId === principalId).sort((a, b) => a[1].lastSeen - b[1].lastSeen);
  while (own.length >= MAX_KEYS_PER_PERSON) {
    const oldest = own.shift();
    if (oldest) keys.delete(oldest[0]);
  }
  const key = randomBytes(16).toString("hex");
  keys.set(key, { principalId, generation, lastSeen: now });
  return key;
}

/** Whether a call presents the route key of this path's person. */
function presentsKey(req: IncomingMessage, mount: TailnetMount, now: number): boolean {
  const presented = req.headers[ROUTE_KEY_HEADER];
  const held = typeof presented === "string" ? keys.get(presented) : undefined;
  if (!held || held.principalId !== mount.principalId) return false;
  held.lastSeen = now;
  return true;
}

/** The token of one person's own server, kept while nothing about it changed so
 * an engine that stays warm between turns keeps the address it already has. */
function tokenFor(input: { principalId: string; server: string; url: string }, now: number): string {
  for (const [token, mount] of mounts) {
    // A path issued for an address one of their answers named stands beside
    // this one: it never takes the place of the path an engine holds for a
    // server name, and it is never replaced by it.
    if (mount.advertised || mount.principalId !== input.principalId || mount.server !== input.server) continue;
    if (mount.url !== input.url) mounts.delete(token);
    else { mount.lastSeen = now; return token; }
  }
  return issueMount(input, now);
}

/** A path of this route for one address, and the token that names it. Every new
 * path sweeps first, so the map stays in its bounds whoever asks for one: a
 * turn's mount, a sign-in's fetch, or an address one of their answers named. */
function issueMount(input: { principalId: string; server: string; url: string; advertised?: boolean }, now: number): string {
  sweep(now, input.principalId);
  const token = randomBytes(16).toString("hex");
  mounts.set(token, { ...input, lastSeen: now });
  return token;
}

/** The path standing for an address one of their answers named (its origin
 * only): the one already issued for that address while it lives, else a new
 * one. One server holds at
 * most `MAX_ADVERTISED_PER_SERVER` of these, and a new one past that drops that
 * server's own oldest, so a server naming a new address in every answer can
 * neither grow the map nor push out the paths other people hold. */
function advertisedToken(input: { principalId: string; server: string; url: string }, now: number): string {
  const own: Array<[string, TailnetMount]> = [];
  for (const [token, mount] of mounts) {
    if (!mount.advertised || mount.principalId !== input.principalId || mount.server !== input.server) continue;
    if (mount.url === input.url) {
      mount.lastSeen = now;
      return token;
    }
    own.push([token, mount]);
  }
  own.sort((a, b) => a[1].lastSeen - b[1].lastSeen);
  while (own.length >= MAX_ADVERTISED_PER_SERVER) {
    const oldest = own.shift();
    if (oldest) mounts.delete(oldest[0]);
  }
  return issueMount({ ...input, advertised: true }, now);
}

/** What a turn mounts instead of a tailnet address: the loopback url, and the
 * headers that carry its person's route key for this turn generation (merged
 * into the server's own headers). Null when this launch has no path to their
 * network: the address then stays out of the turn. */
export async function mountTailnetUrl(input: { principalId: string; server: string; url: string; generation: string }): Promise<{ url: string; headers: Record<string, string> } | null> {
  if (!wiring) return null;
  let target: URL;
  try {
    target = new URL(input.url);
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;
  const now = Date.now();
  const token = tokenFor({ principalId: input.principalId, server: input.server, url: input.url }, now);
  const key = keyFor(input.principalId, input.generation, now);
  const port = await listenOnce();
  // Only the token is on the path: the address, its port and its path stay in
  // this process, so nothing a person typed leaks into a url an engine holds.
  return { url: `http://127.0.0.1:${port}/${token}`, headers: { [ROUTE_KEY_HEADER]: key } };
}

/** A fetch that speaks one person's own network for them: the sign-in of a
 * server of theirs (its metadata, its authorization server, its token endpoint)
 * all happens on this host, which has no node on their tailnet, so an address of
 * theirs is fetched through their node exactly as a tool call is. Which address
 * is theirs is the route the mount reads (`personalMcpRoute`, with `tailnet`:
 * their node is up right now). Any other address, and a launch with no path,
 * fetch as they always did.
 *
 * The path is keyed by the address being fetched, not by the server's name: one
 * sign-in reads three addresses that may be three servers, and none of it may
 * disturb the path an engine already holds for that server. */
export function tailnetAwareFetch(principalId: string, tailnet: () => boolean): typeof fetch {
  const inner = fetch;
  return async (resource, init) => {
    const href = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url;
    let target: URL;
    try {
      target = new URL(href);
    } catch {
      return inner(resource, init);
    }
    if (!wiring || (target.protocol !== "http:" && target.protocol !== "https:") || personalMcpRoute(target.href, { tailnet: tailnet() }) !== "tailnet") {
      return inner(resource, init);
    }
    const routed = await mountTailnetUrl({ principalId, server: `sign-in ${target.host}`, url: target.href, generation: "sign-in" });
    if (!routed) return inner(href, init);
    const headers = new Headers(resource instanceof Request ? resource.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    for (const [name, value] of Object.entries(routed.headers)) headers.set(name, value);
    return inner(routed.url, { ...init, headers });
  };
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

/** What an answer advertises (the `endpoint` event of a streamed answer, a
 * `Location`), read against the address they saved, as the path of the mount
 * that can answer it. A client of a mounted server resolves what it reads
 * against the loopback origin it was handed: a bare path there loses a token and
 * answers 404, and their own address leaves the route, where nothing can dial
 * it.
 *
 * The token is the one that stands for the address being advertised. Their
 * answer naming this mount's own address gives this mount's token; naming
 * another machine of their network, or this same name on another port, gets a
 * path of its own for that address, because one token stands for one address and
 * this mount would otherwise dial the address it was issued for and answer from
 * the wrong machine.
 *
 * An address off their network is one the engine dials itself, from this host,
 * so it passes the host's private address check first (`personalMcpHostRefusal`,
 * the guard every address of a person's own server passes): a public one keeps
 * its own words, and anything else is refused with the reason, because their
 * server would otherwise make this host post to its own loopback or its LAN. */
type Advertised = { path: string } | { keep: true } | { refused: string };

async function advertisedPath(value: string, mount: TailnetMount, token: string): Promise<Advertised> {
  const target = new URL(mount.url);
  let next: URL;
  try {
    next = new URL(value, `${target.protocol}//${authority(target)}/`);
  } catch {
    return { refused: "your MCP server named an address that cannot be read" };
  }
  if (next.protocol !== "http:" && next.protocol !== "https:") return { refused: "your MCP server named an address that is not http or https" };
  // the path their server named, query included: the token goes in front of it
  const path = `${next.pathname}${next.search}`;
  if (next.host === target.host) return { path: mountPathFor(path, token) };
  if (urlOnTailnet(next.href)) {
    // the token stands for the address (scheme, machine, port); the path their
    // answer named rides after it, so a stream that names a new session in every
    // answer keeps one path per machine
    return { path: mountPathFor(path, advertisedToken({ principalId: mount.principalId, server: mount.server, url: `${next.protocol}//${next.host}/` }, Date.now())) };
  }
  const refusal = await personalMcpHostRefusal(next.href, { allowPrivate: personalMcpPrivateAllowed() });
  return refusal ? { refused: `your MCP server named an address outside your network that this server may not reach: ${refusal}` } : { keep: true };
}

/** The path of this mount standing for an advertised path, with its token in
 * front: what comes back here is forwarded to the path their server named. */
function mountPathFor(advertised: string, token: string): string {
  return `/${token}${advertised}`;
}

/** Where a streamed answer ends a line: `\n`, or `\r\n`. A `\r` with no `\n`
 * after it (yet) is part of the line being read, not an ending. */
function lineEnd(buffer: Buffer): { end: number, length: number } | null {
  const newline = buffer.indexOf(0x0a);
  if (newline < 0) return null;
  if (newline > 0 && buffer[newline - 1] === 0x0d) return { end: newline - 1, length: 2 };
  return { end: newline, length: 1 };
}

/** The two lines of a streamed answer this route reads at all. */
const FIELDS = ["data", "event"];

/** Whether bytes read so far could still become a line worth reading: one that
 * starts a field, or the start of such a word. Everything else goes out as it
 * arrived, so a streamed answer stays streamed. */
function maybeField(buffer: Buffer): boolean {
  if (!buffer.length) return true;
  const text = buffer.toString("ascii", 0, Math.min(buffer.length, 5)).toLowerCase();
  return FIELDS.some((name) => name.startsWith(text) || text.startsWith(name));
}

/** One line of a streamed answer: the `data:` line of an `endpoint` event, said
 * again as a path of this mount; every other byte as it arrived. Only whole
 * lines are ever read, so nothing is decoded across two parts. An endpoint the
 * check refuses is never passed on: the stream fails with the reason instead. */
function sseEndpointRewriter(rewrite: (data: string) => Promise<Advertised>): Transform {
  let held: Buffer = Buffer.alloc(0);
  /** the `event:` name of the event being read, dropped by its blank line */
  let event = "";
  /** whether what comes next starts a line, rather than the middle of one this
   * route already gave up on */
  let atLineStart = true;
  const line = async (text: Buffer): Promise<string | null> => {
    const value = text.toString("utf8");
    const named = /^event[ \t]*:[ \t]*(.*)$/.exec(value);
    if (named) { event = named[1].trim(); return null; }
    if (!value.trim()) { event = ""; return null; }
    if (event !== "endpoint") return null;
    const data = /^(data[ \t]*:[ \t]*)(.*)$/.exec(value);
    if (!data) return null;
    const said = await rewrite(data[2].trim());
    if ("refused" in said) throw new Error(said.refused);
    return "path" in said ? `${data[1]}${said.path}` : null;
  };
  const read = async (chunk: Buffer): Promise<Buffer | undefined> => {
    held = held.length ? Buffer.concat([held, chunk]) : chunk;
    const out: Buffer[] = [];
    for (;;) {
      const cut = lineEnd(held);
      if (!cut) break;
      const raw = held.subarray(0, cut.end);
      const terminator = held.subarray(cut.end, cut.end + cut.length);
      held = held.subarray(cut.end + cut.length);
      const rewritten = atLineStart ? await line(raw) : null;
      out.push(rewritten === null ? raw : Buffer.from(rewritten, "utf8"), terminator);
      atLineStart = true;
    }
    // an unfinished line: kept only while it may still name a field, never
    // looked at again once it has proved it does not, and never held past
    // 64 KiB, whatever an odd server writes
    if (held.length && (!atLineStart || held.length > 64 * 1024 || !maybeField(held))) {
      out.push(held);
      held = Buffer.alloc(0);
      atLineStart = false;
    }
    return out.length ? Buffer.concat(out) : undefined;
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      // one part at a time: the next is not read before this one is written
      read(chunk).then((out) => callback(null, out), (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))));
    },
    flush(callback) {
      const rest = held;
      held = Buffer.alloc(0);
      callback(null, rest.length ? rest : undefined);
    },
  });
}

/** The path their server gets: the saved address's own path, or, when the engine
 * asked past this mount's token, what it asked there, byte for byte (an SSE
 * server names a path of its own for the posts that follow, and a trailing
 * slash or an empty segment is part of it). Written the way their proxy reads
 * it. */
function upstreamPath(target: URL, rest: string, search: string): string {
  const suffix = rest ? `${rest}${search}` : `${target.pathname}${search || target.search}`;
  if (target.protocol === "https:") return suffix;
  return `${target.protocol}//${authority(target)}${suffix}`;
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
/** The token a request names, and what it asked past it, raw: the rest of its
 * path (trailing slash and empty segments included) and its query. */
function splitRequest(url: string): { token: string; rest: string; search: string } | null {
  const named = /^\/([0-9a-f]{32})(?=[/?]|$)/.exec(url);
  if (!named) return null;
  const after = url.slice(named[0].length);
  const query = after.indexOf("?");
  return { token: named[1], rest: query < 0 ? after : after.slice(0, query), search: query < 0 ? "" : after.slice(query) };
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const attach = wiring;
  const asked = splitRequest(req.url ?? "/");
  const token = asked?.token ?? "";
  const mount = asked ? mounts.get(token) : undefined;
  const now = Date.now();
  if (!attach || !asked || !mount || !presentsKey(req, mount, now)) {
    // A path nobody issued, or one asked without its person's route key, is no
    // one's business, and says nothing back.
    refuse(res, 404, "not found");
    return;
  }
  mount.lastSeen = now;
  // What the engine asked past this mount's token, and its own query: an SSE
  // server advertises a path of its own, and its posts come to it here.
  const { rest, search } = asked;
  // The origin the engine asked this mount on: a rewrite of an answer says the
  // same address back, it never invents a name or a port.
  const host = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
  let socket: Duplex;
  try {
    socket = await within(openSocket(mount, attach), OPEN_MS, "your server environment did not open a path to your network");
  } catch (error) {
    refuse(res, 502, error instanceof Error ? error.message : "the tailnet call could not be opened");
    return;
  }
  const target = new URL(mount.url);
  const asMountPath = (value: string): Promise<Advertised> => advertisedPath(value, mount, token);
  const upstream = httpRequest(
    {
      // The request is spoken on the pipe we opened, not on a socket Node would
      // pick: a `createConnection` is only honored when it reads its options and
      // no `agent` is named, so this stays on the default agent (which keeps no
      // connection alive here: every call ends with its pipe).
      createConnection: (_connectOptions: ClientRequestArgs) => socket,
      method: req.method,
      path: upstreamPath(target, rest, search),
      headers: forwardedHeaders(req, target),
    },
    (answer) => void respond(answer).catch(() => {
      socket.destroy();
      if (!res.headersSent) refuse(res, 502, "the call to your MCP server was interrupted");
      else res.destroy();
    }),
  );
  const respond = async (answer: IncomingMessage): Promise<void> => {
    clearTimeout(timer);
    // Their answer is on the wire: their node carried it. The pipe alone
    // proves nothing (a proxy takes the connection while their server is
    // dead), and neither does an answer of 500 or more: their node's own
    // proxy answers 502 when the node or the server behind it is gone. Only
    // an answer under 500 is a sighting.
    if ((answer.statusCode ?? 502) < 500) attach.sighted?.(mount.principalId);
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(answer.headers)) {
      if (value === undefined || DROP_RESPONSE.has(name.toLowerCase())) continue;
      headers[name] = Array.isArray(value) ? value.map(String) : String(value);
    }
    // A redirect to an address of their network is said again as a path of
    // this route: their address is nothing the engine can dial. Their own
    // address stays on this mount; another machine of theirs gets a path of
    // its own, which is dialled where it lives.
    // An address off their network is dialled by the engine from this host,
    // so a `Location` naming one passes the private address check, or the
    // answer is refused here.
    const location = headers.location;
    if (host && location !== undefined) {
      const said = async (value: string): Promise<string> => {
        const next = await asMountPath(value);
        if ("refused" in next) throw new Error(next.refused);
        return "path" in next ? `http://${host}${next.path}` : value;
      };
      try {
        headers.location = Array.isArray(location) ? await Promise.all(location.map(said)) : await said(location);
      } catch (error) {
        answer.destroy();
        socket.destroy();
        refuse(res, 502, error instanceof Error ? error.message : "your MCP server named an address this server may not reach");
        return;
      }
    }
    // A streamed answer names its message endpoint inside the stream: same
    // rewrite, line by line. The length no longer describes what goes out.
    const streamed = String(headers["content-type"] ?? "").toLowerCase().includes("text/event-stream");
    if (streamed) delete headers["content-length"];
    res.writeHead(answer.statusCode ?? 502, headers);
    const body = streamed ? answer.pipe(sseEndpointRewriter(asMountPath)) : answer;
    // an endpoint event the check refused: the stream fails, never passes it on
    body.on("error", () => {
      answer.destroy();
      socket.destroy();
      res.destroy();
    });
    body.pipe(res);
    body.on("end", () => res.end());
  };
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
  keys.clear();
  listening = null;
  const server = listener;
  listener = null;
  if (!server) return;
  await new Promise<void>((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}
