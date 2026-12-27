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
// person (`ROUTE_KEY_HEADER`), a secret each conversation of theirs is handed
// and that travels in the mounted server's headers, never in a url. A key is
// bound to its person: it opens the paths that person holds, whichever of
// their conversations mounted them, and nobody else's. A path answers only
// while the server it stands for is still saved as it was: removed, turned off
// or given another address, it answers 404 from the next call on.
//
// The two paths a person chooses for a server (`via`, #9928) use the same
// listener, keys and checks, each with its own wiring: a computer they enrolled
// for remote access, over their remote session there, and their private network,
// over their own desktop tunnel (server/index-leaves/personalViaPath.ts).
//
// No answer of their server can stop or hold this process: every error of
// their socket and of the parser that reads their answer ends that one call
// (`forwardCall`, server/people/personal-mcp-response.ts).
import { createServer, request as httpRequest, type ClientRequestArgs, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect as tlsConnect } from "node:tls";
import { randomBytes } from "node:crypto";
import { PassThrough, type Duplex } from "node:stream";

import { personalMcpHostRefusal, personalMcpPrivateAllowed } from "./person-connections.ts";
import type { PersonalMcpFetchPerson } from "./personal-mcp-fetch.ts";
import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { personalMcpViaKey, TAILNET_ROUTE_KEY_HEADER, urlOnOwnComputer, urlOnTailnet } from "./personal-mcp-path.ts";
import { PERSONAL_MCP_RESPONSE_MS, personalMcpResponseTooLarge, pipePersonalMcpResponse } from "./personal-mcp-response.ts";
import { sseEndpointRewriter } from "./sse-endpoint-rewriter.ts";

/** Opens a byte connection that ends inside one person's server environment, at
 * their proxy. Provided by the boot wiring (their own sandbox handle); tests
 * hand a fake. `conversation`: the one whose route key the call presents, so a
 * path with a rule per bot asks it for the bot that calls. */
export type TailnetDialer = (input: { principalId: string; url: string; conversation: string; via?: PersonalMcpVia }) => Promise<Duplex>;
/** Wraps a tunneled socket in TLS. The proxy carries `CONNECT` for an https
 * address; everything after that is end to end with their server. */
export type TailnetTlsWrapper = (socket: Duplex, servername: string) => Promise<Duplex>;

export interface TailnetRouteWiring {
  dial: TailnetDialer;
  /** The stream ends at their server itself, not at a proxy that dials it. */
  direct?: boolean;
  /** The path carries one call at a time: the stream a client keeps open to
   * listen (a GET) is answered 405, as a server without one answers it. */
  oneAtATime?: boolean;
  /** How long this path may take to open (`OPEN_MS`). */
  openMs?: number;
  /** A call came back through their node: their own network is up right now
   * (server/people/personal-tailnet.ts bounds the answer by this). */
  sighted?: (principalId: string) => void;
  /** Only a test replaces it. */
  tls?: TailnetTlsWrapper;
  /** How long their server may take to start its answer, and how long a plain
   * answer may stay silent (`PERSONAL_MCP_RESPONSE_MS`). Only a test replaces it. */
  responseTimeoutMs?: number;
  /** Whether that address is still one of that person's own saved servers, on
   * and under that name. Asked at every call: a server they removed, turned off
   * or moved to another address stops answering at once, even for an engine
   * kept warm with its path. */
  saved?: (principalId: string, server: string, url: string, via?: PersonalMcpVia) => boolean;
}

interface TailnetMount {
  principalId: string;
  server: string;
  url: string;
  /** The path the person chose; absent for their tailnet. */
  via?: PersonalMcpVia;
  /** The last call that went through: a mount nobody uses is dropped. */
  lastSeen: number;
  /** Its address was named by one of their answers, not saved by the person: it
   * stands beside the path an engine holds for that server's name, never in
   * place of it (`tokenFor` leaves these alone). */
  advertised?: boolean;
  /** The server they saved that this path stands for (its name and address),
   * checked at every call (`TailnetRouteWiring.saved`). Absent for a sign-in's
   * own fetch, which reads a server before it is saved. */
  saved?: { server: string; url: string };
}

/** A mount nobody has called in a day: the engine that held it is long gone,
 * and the next turn issues a fresh path. */
const MOUNT_IDLE_MS = 24 * 60 * 60_000;
/** The paths one person may hold at once: one per server of theirs, the paths
 * their answers name and the sign-ins under way. A new one past it drops that
 * person's own oldest, never a path another person holds. */
export const MAX_MOUNTS_PER_PERSON = 64;
/** The route keys one person may hold at once: one per conversation of theirs
 * that mounted a server of their network in the last day. A new one past it
 * drops one of that person's own, never another person's: a key no call ever
 * presented first, then the one used longest ago. */
export const MAX_KEYS_PER_PERSON = 32;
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

type RoutePath = "tailnet" | PersonalMcpVia["path"];
const wirings = new Map<RoutePath, TailnetRouteWiring>();
const wiringOf = (via: PersonalMcpVia | undefined): TailnetRouteWiring | undefined => wirings.get(via?.path ?? "tailnet");
let listener: Server | null = null;
let listening: Promise<number> | null = null;
/** token -> the mount it was issued for. A token is 16 random bytes: guessing
 * one is not a way in, and it names no person. */
const mounts = new Map<string, TailnetMount>();
/** route key -> the person it stands for and the conversation it was issued to.
 * 16 random bytes, like a token, and never part of a url. A key lives as long as
 * the engine that holds it may still use it: every turn of a conversation is
 * handed the same key while it lives, so an engine kept warm across any number
 * of turns keeps a key that opens its person's paths. A key that left (a day
 * with no turn and no call, or the person's bound) is replaced at that
 * conversation's next turn, and the new value is part of the engine's launch
 * contract (server/drivers/spawn-contract.ts), so the engine is launched again
 * with it: no engine is ever left holding a key that opens nothing. */
const keys = new Map<string, { principalId: string; conversation: string; lastSeen: number; presented: boolean }>();

/** Called once at boot, with the handle of this install's server environments.
 * Without it the route is not ready and no turn mounts a tailnet address. */
export function attachTailnetRoute(next: TailnetRouteWiring): void {
  wirings.set("tailnet", next);
}

/** The same for a path a person chooses. */
export function attachViaRoute(path: PersonalMcpVia["path"], next: TailnetRouteWiring): void {
  wirings.set(path, next);
}

/** Whether that chosen path is wired on this launch. */
export function viaRouteReady(path: PersonalMcpVia["path"]): boolean {
  return wirings.has(path);
}

/** Whether this launch can dial a tailnet address for a person: the second half
 * of the mount's answer (server/index-leaves/personalHostRefusalCached.ts). */
export function tailnetRouteReady(): boolean {
  return wirings.has("tailnet");
}

/** The loopback origin this route serves, starting the listener on demand. An
 * ephemeral port on 127.0.0.1: this is never the port a person opens a page on,
 * and it never leaves this machine. */
function listenOnce(): Promise<number> {
  if (listening) return listening;
  listening = new Promise<number>((resolve, reject) => {
    const server = createServer((req, res) => {
      // No answer of a person's server may end this process: an error of either
      // side of a call is heard here, and ends that call alone.
      res.on("error", () => res.destroy());
      req.on("error", () => res.destroy());
      void handle(req, res).catch(() => refuse(res, 502, INTERRUPTED));
    });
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

/** The route key of one person for one conversation: the same for every turn of
 * it and for every path it mounts. It is bound to its person, not to that
 * conversation: it opens any path that person holds (`presentsKey`), and no
 * path of anyone else. It leaves after a day without a turn or a call. */
function keyFor(principalId: string, conversation: string, now: number): string {
  for (const [key, held] of keys) {
    if (held.principalId === principalId && held.conversation === conversation) {
      held.lastSeen = now;
      return key;
    }
  }
  // The person's bound: a key nobody ever presented leaves before one an engine
  // has used, and among equals the one seen longest ago. Only their own keys
  // are counted and only their own leave.
  const own = [...keys.entries()].filter(([, held]) => held.principalId === principalId)
    .sort((a, b) => Number(a[1].presented) - Number(b[1].presented) || a[1].lastSeen - b[1].lastSeen);
  while (own.length >= MAX_KEYS_PER_PERSON) {
    const oldest = own.shift();
    if (oldest) keys.delete(oldest[0]);
  }
  const key = randomBytes(16).toString("hex");
  keys.set(key, { principalId, conversation, lastSeen: now, presented: false });
  return key;
}

/** The conversation whose route key a call presents, when that key is one of
 * this path's person; null for anyone else's, or none. */
function presentsKey(req: IncomingMessage, mount: TailnetMount, now: number): string | null {
  const presented = req.headers[ROUTE_KEY_HEADER];
  const held = typeof presented === "string" ? keys.get(presented) : undefined;
  if (!held || held.principalId !== mount.principalId) return null;
  held.lastSeen = now;
  held.presented = true;
  return held.conversation;
}

/** The token of one person's own server, kept while nothing about it changed so
 * an engine that stays warm between turns keeps the address it already has. */
function tokenFor(input: { principalId: string; server: string; url: string; via?: PersonalMcpVia; saved?: TailnetMount["saved"] }, now: number): string {
  for (const [token, mount] of mounts) {
    // A path issued for an address one of their answers named stands beside
    // this one: it never takes the place of the path an engine holds for a
    // server name, and it is never replaced by it.
    if (mount.advertised || mount.principalId !== input.principalId || mount.server !== input.server) continue;
    if (mount.url !== input.url || personalMcpViaKey(mount.via) !== personalMcpViaKey(input.via)) mounts.delete(token);
    else { mount.lastSeen = now; return token; }
  }
  return issueMount(input, now);
}

/** A path of this route for one address, and the token that names it. Every new
 * path sweeps first, so the map stays in its bounds whoever asks for one: a
 * turn's mount, a sign-in's fetch, or an address one of their answers named. */
function issueMount(input: { principalId: string; server: string; url: string; via?: PersonalMcpVia; advertised?: boolean; saved?: TailnetMount["saved"] }, now: number): string {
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
function advertisedToken(input: { principalId: string; server: string; url: string; saved?: TailnetMount["saved"] }, now: number): string {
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

/** What a turn mounts instead of an address only one person's path reaches
 * (their tailnet, or the path they chose, `via`): the loopback url, and the
 * headers that carry its person's route key for this conversation (merged into
 * the server's own headers). Null when this launch has no path to their
 * network: the address then stays out of the turn. */
export function mountTailnetUrl(input: { principalId: string; server: string; url: string; conversation: string; via?: PersonalMcpVia }): Promise<{ url: string; headers: Record<string, string> } | null> {
  return routeFor(input, { server: input.server, url: input.url });
}

/** The path of one address, for a server they saved (`saved`, checked at every
 * call) or for a sign-in's own fetch (none). */
async function routeFor(input: { principalId: string; server: string; url: string; conversation: string; via?: PersonalMcpVia }, saved?: TailnetMount["saved"]): Promise<{ url: string; headers: Record<string, string> } | null> {
  if (!wiringOf(input.via)) return null;
  let target: URL;
  try {
    target = new URL(input.url);
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;
  const now = Date.now();
  const token = tokenFor({ principalId: input.principalId, server: input.server, url: input.url, ...(input.via ? { via: input.via } : {}), ...(saved ? { saved } : {}) }, now);
  const key = keyFor(input.principalId, input.conversation, now);
  const port = await listenOnce();
  // Only the token is on the path: the address, its port and its path stay in
  // this process, so nothing a person typed leaks into a url an engine holds.
  return { url: `http://127.0.0.1:${port}/${token}`, headers: { [ROUTE_KEY_HEADER]: key } };
}

/** One request of a person's sign-in, spoken through their own node: the
 * `throughTheirNode` of their sign-in's fetch (server/people/personal-mcp-fetch.ts,
 * which has already judged the address as theirs and as one their node dials).
 * The sign-in of a server of theirs (its metadata, its authorization server, its
 * token endpoint) all happens on this host, which has no node on their tailnet,
 * so such an address is fetched exactly as a tool call is. Null when this launch
 * has no path: the fetch then fails, and nothing is dialed from this host.
 *
 * The path is keyed by the address being fetched, not by the server's name: one
 * sign-in reads three addresses that may be three servers, and none of it may
 * disturb the path an engine already holds for that server. */
export function throughTailnetRoute(principalId: string): NonNullable<PersonalMcpFetchPerson["throughTheirNode"]> {
  return async (target, resource, init) => {
    const routed = await routeFor({ principalId, server: `sign-in ${target.host}`, url: target.href, conversation: "sign-in" });
    if (!routed) return null;
    const headers = new Headers(resource instanceof Request ? resource.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    for (const [name, value] of Object.entries(routed.headers)) headers.set(name, value);
    return fetch(routed.url, { ...init, headers });
  };
}

/** Fails when a step takes longer than its budget, and tells the step to stop
 * (`abort`): a path still opening is closed, not left behind. */
function within<T>(work: Promise<T>, ms: number, message: string, abort: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { abort(); reject(new Error(message)); }, ms);
    timer.unref?.();
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error instanceof Error ? error : new Error(message)); },
    );
  });
}

const INTERRUPTED = "the call to your MCP server was interrupted";

/** Ends one call with its reason, for its caller only. Once the answer's
 * headers went out there is nothing left to say: the connection is cut, never
 * ended, because their answer's body may still be on its way to it (ending it
 * there is a write after the end, which nothing would hear). */
function refuse(res: ServerResponse, status: number, text: string): void {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) {
    res.destroy();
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
  // an answer this route may have to read (a stream's `endpoint` event) is
  // asked for as it is, never compressed
  headers["accept-encoding"] = "identity";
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

async function advertisedPath(value: string, mount: TailnetMount, token: string, asked: string): Promise<Advertised> {
  const target = new URL(mount.url);
  let next: URL;
  try {
    // read against the path that was asked, as a client reads it: a relative
    // name (`messages?session=1`) lands beside that path, not at the root
    next = new URL(value, new URL(asked, `${target.protocol}//${authority(target)}/`));
  } catch {
    return { refused: "your MCP server named an address that cannot be read" };
  }
  if (next.protocol !== "http:" && next.protocol !== "https:") return { refused: "your MCP server named an address that is not http or https" };
  // the path their server named, query included: the token goes in front of it
  const path = `${next.pathname}${next.search}`;
  // this mount's own address is its origin: the same name on another scheme or
  // port is another address, with a path of its own (or the check below)
  // (on an enrolled computer every spelling of its loopback is one address)
  const samePort = next.protocol === target.protocol && next.port === target.port;
  if (next.origin === target.origin || (mount.via?.path === "enrolled" && samePort && urlOnOwnComputer(next.href))) return { path: mountPathFor(path, token) };
  if (!mount.via && urlOnTailnet(next.href)) {
    // the token stands for the address (scheme, machine, port); the path their
    // answer named rides after it, so a stream that names a new session in every
    // answer keeps one path per machine
    return { path: mountPathFor(path, advertisedToken({ principalId: mount.principalId, server: mount.server, url: `${next.protocol}//${next.host}/`, ...(mount.saved ? { saved: mount.saved } : {}) }, Date.now())) };
  }
  const refusal = await personalMcpHostRefusal(next.href, { allowPrivate: personalMcpPrivateAllowed() });
  return refusal ? { refused: `your MCP server named an address outside your network that this server may not reach: ${refusal}` } : { keep: true };
}

/** The path of this mount standing for an advertised path, with its token in
 * front: what comes back here is forwarded to the path their server named. */
function mountPathFor(advertised: string, token: string): string {
  return `/${token}${advertised}`;
}

/** The path their server gets: the saved address's own path, or, when the engine
 * asked past this mount's token, what it asked there, byte for byte (an SSE
 * server names a path of its own for the posts that follow, and a trailing
 * slash or an empty segment is part of it). Written the way their proxy reads
 * it. */
function upstreamPath(target: URL, rest: string, search: string, direct: boolean): string {
  const suffix = rest ? `${rest}${search}` : `${target.pathname}${search || target.search}`;
  if (direct || target.protocol === "https:") return suffix;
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
async function openSocket(mount: TailnetMount, attach: TailnetRouteWiring, conversation: string, signal: AbortSignal): Promise<Duplex> {
  const target = new URL(mount.url);
  const source = await attach.dial({ principalId: mount.principalId, url: mount.url, conversation, ...(mount.via ? { via: mount.via } : {}) });
  const cancel = () => { source.destroy(); };
  source.on("error", cancel);
  source.once("close", () => signal.removeEventListener("abort", cancel));
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) {
    cancel();
    throw new Error(INTERRUPTED);
  }
  if (target.protocol !== "https:") return asSocket(source);
  try {
    const tunneled = attach.direct ? source : await expectTunnel(source, target);
    const secure = await (attach.tls ?? plainTls)(tunneled, target.hostname);
    secure.on("error", cancel);
    if (signal.aborted) {
      secure.destroy();
      throw new Error(INTERRUPTED);
    }
    return asSocket(secure);
  } catch (error) {
    cancel();
    throw error;
  }
}

/** Whether the server a path stands for is still theirs as they saved it. A
 * sign-in's own path stands for none and is not asked. */
function stillSaved(attach: TailnetRouteWiring, mount: TailnetMount): boolean {
  return !mount.saved || !attach.saved || attach.saved(mount.principalId, mount.saved.server, mount.saved.url, mount.via);
}

/** Every path that stands for that one server of that one person. */
function forgetSaved(mount: TailnetMount): void {
  const saved = mount.saved;
  if (!saved) return;
  for (const [token, held] of mounts) {
    if (held.principalId === mount.principalId && held.saved?.server === saved.server && held.saved.url === saved.url) mounts.delete(token);
  }
}

/** The token a request names, and what it asked past it, raw: the rest of its
 * path (trailing slash and empty segments included) and its query. */
function splitRequest(url: string): { token: string; rest: string; search: string } | null {
  const named = /^\/([0-9a-f]{32})(?=[/?]|$)/.exec(url);
  if (!named) return null;
  const after = url.slice(named[0].length);
  const query = after.indexOf("?");
  return { token: named[1], rest: query < 0 ? after : after.slice(0, query), search: query < 0 ? "" : after.slice(query) };
}

/** One call of one mount: the engine's request, spoken again where their node
 * can answer it. */
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const asked = splitRequest(req.url ?? "/");
  const token = asked?.token ?? "";
  const mount = asked ? mounts.get(token) : undefined;
  const attach = mount && wiringOf(mount.via);
  const now = Date.now();
  const conversation = mount ? presentsKey(req, mount, now) : null;
  if (!attach || !asked || !mount || conversation === null) {
    // A path nobody issued, or one asked without its person's route key, is no
    // one's business, and says nothing back.
    refuse(res, 404, "not found");
    return;
  }
  if (!stillSaved(attach, mount)) {
    // They removed that server, turned it off or gave it another address: its
    // paths are forgotten, and a warm engine holding one reaches nothing.
    forgetSaved(mount);
    refuse(res, 404, "not found");
    return;
  }
  mount.lastSeen = now;
  if (attach.oneAtATime && req.method === "GET") {
    res.setHeader("allow", "POST, DELETE");
    refuse(res, 405, "this path keeps no listening stream open");
    return;
  }
  // What the engine asked past this mount's token, and its own query: an SSE
  // server advertises a path of its own, and its posts come to it here.
  const { rest, search } = asked;
  // The origin the engine asked this mount on: a rewrite of an answer says the
  // same address back, it never invents a name or a port.
  // A caller that names none (HTTP/1.0) is answered under the address this
  // route listens on, so what its answer names is checked all the same.
  const listening = req.socket.localPort;
  const host = (Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host) || `127.0.0.1:${listening}`;
  const opening = new AbortController();
  const cancelOpening = () => opening.abort();
  res.once("close", cancelOpening);
  let socket: Duplex;
  try {
    socket = await within(openSocket(mount, attach, conversation, opening.signal), attach.openMs ?? OPEN_MS, mount.via ? "your computer did not open a path to your MCP server in time" : "your server environment did not open a path to your network", cancelOpening);
  } catch (error) {
    refuse(res, 502, error instanceof Error ? error.message : "the tailnet call could not be opened");
    return;
  }
  // the caller left while the path opened
  if (res.destroyed) { socket.destroy(); return; }
  forwardCall(req, res, socket, { attach, mount, token, rest, search, host });
}

/** The call, spoken on the path that opened, and its answer sent back. Every
 * way their server's answer can go wrong ends here, on this call: `fail` says
 * the reason while the caller can still be told one, and cuts the connection
 * after that. */
function forwardCall(req: IncomingMessage, res: ServerResponse, socket: Duplex, context: {
  attach: TailnetRouteWiring; mount: TailnetMount; token: string; rest: string; search: string; host: string;
}): void {
  const { attach, mount, token, rest, search, host } = context;
  const target = new URL(mount.url);
  // the path their server is asked for, without the proxy's absolute form: what
  // an answer names is read against it
  const askedPath = rest ? `${rest}${search}` : `${target.pathname}${search || target.search}`;
  const asMountPath = (value: string): Promise<Advertised> => advertisedPath(value, mount, token, askedPath);
  const timeoutMs = attach.responseTimeoutMs ?? PERSONAL_MCP_RESPONSE_MS;
  const fail = (status: number, message: string) => {
    clearTimeout(timer);
    refuse(res, status, message);
    socket.destroy();
  };
  const upstream = httpRequest({
    // The request is spoken on the pipe we opened, not on a socket Node would
    // pick: a `createConnection` is only honored when it reads its options and
    // no `agent` is named, so this stays on the default agent (which keeps no
    // connection alive here: every call ends with its pipe).
    createConnection: (_connectOptions: ClientRequestArgs) => socket,
    method: req.method,
    path: upstreamPath(target, rest, search, attach.direct === true),
    headers: forwardedHeaders(req, target),
  }, (answer) => {
    answer.on("error", () => fail(502, INTERRUPTED));
    void respond(answer).catch(() => fail(502, INTERRUPTED));
  });
  const respond = async (answer: IncomingMessage): Promise<void> => {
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
    if (location !== undefined) {
      const said = async (value: string): Promise<string> => {
        const next = await asMountPath(value);
        if ("refused" in next) throw new Error(next.refused);
        return "path" in next ? `http://${host}${next.path}` : value;
      };
      try {
        headers.location = Array.isArray(location) ? await Promise.all(location.map(said)) : await said(location);
      } catch (error) {
        fail(502, error instanceof Error ? error.message : "your MCP server named an address this server may not reach");
        return;
      }
    }
    // A streamed answer names its message endpoint inside the stream: same
    // rewrite, line by line. The length no longer describes what goes out.
    // A client that asked for a stream reads its answer as one whatever type the
    // answer claims, so the answer to such a request is read here as one too.
    const streamed = String(headers["content-type"] ?? "").toLowerCase().includes("text/event-stream")
      || (req.method === "GET" && String(req.headers.accept ?? "").toLowerCase().includes("text/event-stream"));
    // A compressed stream cannot be read line by line here, and the request went
    // out asking for none (`forwardedHeaders`): it is refused, never passed unread.
    const encoding = String(headers["content-encoding"] ?? "").trim().toLowerCase();
    if (streamed && encoding && encoding !== "identity") {
      fail(502, "your MCP server compressed its event stream, which this server cannot read");
      return;
    }
    if (!streamed && personalMcpResponseTooLarge(answer)) {
      fail(502, "your MCP server sent a response larger than the limit");
      return;
    }
    if (res.destroyed || res.writableEnded) return;
    clearTimeout(timer);
    if (streamed) delete headers["content-length"];
    res.writeHead(answer.statusCode ?? 502, headers);
    const endpointSaid = async (data: string): Promise<string | null> => {
      const next = await asMountPath(data);
      if ("refused" in next) throw new Error(next.refused);
      return "path" in next ? next.path : null;
    };
    pipePersonalMcpResponse(answer, res, streamed ? sseEndpointRewriter(endpointSaid) : undefined, timeoutMs);
  };
  const timer = setTimeout(() => fail(504, mount.via ? "your MCP server did not answer" : "your MCP server on your Tailscale network did not answer"), timeoutMs);
  timer.unref();
  // An error of their socket or of the parser reading their answer (a byte past
  // its declared length, a broken chunk, a header block too long) arrives here,
  // before or after the answer's headers went out.
  upstream.on("error", () => fail(502, INTERRUPTED));
  // an answer that switches protocols is not one this route carries
  upstream.on("upgrade", (_answer, upgraded) => {
    upgraded.destroy();
    fail(502, INTERRUPTED);
  });
  res.on("close", () => {
    clearTimeout(timer);
    upstream.destroy();
    socket.destroy();
  });
  req.pipe(upstream);
}

/** The mounts this launch is holding (a status line and tests). */
export function tailnetMountCount(): number {
  return mounts.size;
}

/** Stop listening and forget every path: a restart, or a test worker ending. */
export async function closeTailnetRoute(): Promise<void> {
  wirings.clear();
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
