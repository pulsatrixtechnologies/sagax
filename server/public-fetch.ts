// Fetch that does not follow a redirect until the target is a public address,
// then connects to the address that check resolved. The first request is
// unchanged: a probe of 127.0.0.1 in a test still runs. Only a Location is
// re-checked. 301/302/303 become GET. 307/308 keep the method and body.
//
// A redirect that stays on the origin of the first request names no new
// destination (the usual 307 from `/mcp` to `/mcp/`): it is asked the way that
// first request was, with no address check, because whoever made the first
// request already chose that origin. This is what lets a server reached through
// a local route (a person's tailnet server, mounted as a loopback path) redirect
// inside its own address. The first hop that leaves that origin is checked and
// pinned, and so is every hop after it, back to that origin included.
//
// That hop is asked with the first request's own fetch: for a server whose
// first request was itself checked and pinned (`checkedFetch`, `pinnedFetch`),
// it goes to the same checked address, and a name that answers a private
// address by then is never asked again.
//
// What a request carries is for the server it was sent to. A hop that leaves
// that server (`sameServer`: its origin, or the https side of its own http
// address) is a plain read: it keeps the `PLAIN_HEADERS` and nothing else, so
// no key, custom header or session id goes to an address a Location chose, and
// none comes back later in the same chain. A request that is not a read (an MCP
// POST and its body, a DELETE) is not sent there at all: it fails with a
// sentence naming the address, which the person may save instead.

import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate, createZstdDecompress } from "node:zlib";

import { isPublicDomainAddress } from "./custom-domain.ts";
import { TAILNET_ROUTE_KEY_HEADER } from "./people/personal-mcp-path.ts";
import { personalMcpHostRefusal } from "./people/personal-mcp-address.ts";

const MAX_HOPS = 3;
const REDIRECT = new Set([301, 302, 303, 307, 308]);
/** Answers that carry no body (a Response refuses one for them). */
const NULL_BODY = new Set([204, 205, 304]);

export async function guardedFetch(input: Parameters<typeof fetch>[0], init: RequestInit = {}, inner: typeof fetch = fetch): Promise<Response> {
  const first = await inner(input, { ...init, redirect: "manual" });
  if (!REDIRECT.has(first.status)) return first;
  const location = first.headers.get("location");
  await first.body?.cancel().catch(() => undefined);
  if (!location) throw new Error("Too many redirects.");
  const from = new URL(requestUrl(input));
  return followRedirect(from, new URL(location, from), init, first.status, 1, { origin: from.origin, inner });
}

/** `first`: the origin of the first request and the fetch that made it, while
 * every hop so far stayed on that origin; null once one left it. */
async function followRedirect(from: URL, next: URL, init: RequestInit, status: number, hops: number, first: { origin: string; inner: typeof fetch } | null): Promise<Response> {
  if (hops > MAX_HOPS) throw new Error("Too many redirects.");
  if (next.protocol !== "http:" && next.protocol !== "https:") throw new Error("That address is not valid.");
  const becomeGet = status === 301 || status === 302 || status === 303;
  let nextInit: RequestInit = becomeGet ? { ...init, method: "GET", body: undefined } : init;
  if (!sameServer(from, next)) nextInit = plainRead(nextInit, next);
  const stays = first !== null && next.origin === first.origin ? first : null;
  let response: Response;
  if (stays) {
    response = await stays.inner(next, { ...nextInit, redirect: "manual" });
  } else {
    const headers = new Headers(nextInit.headers);
    headers.delete(TAILNET_ROUTE_KEY_HEADER);
    response = await checkedRequest(next, { ...nextInit, headers });
  }
  if (!REDIRECT.has(response.status)) return response;
  const location = response.headers.get("location");
  await response.body?.cancel().catch(() => undefined);
  if (!location) throw new Error("Too many redirects.");
  return followRedirect(next, new URL(location, next), nextInit, response.status, hops + 1, stays);
}

/** The headers a read keeps when a redirect takes it to another server. */
const PLAIN_HEADERS = new Set(["accept", "accept-encoding", "accept-language", "range", "user-agent"]);

/** `next` is the server `from` is: the same origin, or the same name moving
 * from http to https on their usual ports (the server that already read this
 * request, now over TLS). */
function sameServer(from: URL, next: URL): boolean {
  if (next.origin === from.origin) return true;
  return from.protocol === "http:" && next.protocol === "https:" && from.hostname === next.hostname && !from.port && !next.port;
}

/** The request as another server may receive it. */
function plainRead(init: RequestInit, next: URL): RequestInit {
  const method = (init.method ?? "GET").toUpperCase();
  if ((method !== "GET" && method !== "HEAD") || init.body != null) throw new RedirectedAwayError(next.origin);
  const headers = new Headers();
  new Headers(init.headers).forEach((value, name) => { if (PLAIN_HEADERS.has(name)) headers.set(name, value); });
  return { ...init, headers };
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The address check refused this address: its message is the check's own
 * sentence, said to the person as it stands. */
export class AddressRefusedError extends Error {}

/** A server answered a request that is not a read with a redirect to another
 * server: nothing was sent there. */
export class RedirectedAwayError extends AddressRefusedError {
  constructor(origin: string) {
    super(`This server sends its requests to another address: ${origin}. If that is the right server, save its address instead.`);
  }
}

/** The sentence of a refusal of the address check, or undefined for any other
 * failure (a network error keeps the words its caller has for it). */
export function addressRefusal(error: unknown): string | undefined {
  return error instanceof AddressRefusedError ? error.message : undefined;
}

/** One request of this host to an address it did not choose itself: the one
 * address check (`personalMcpHostRefusal`), then the connection to a public
 * address of that name, resolved again and pinned, so a name that answers a
 * private address by then is refused. It never follows a redirect: the answer
 * is returned as it came. */
export async function checkedRequest(url: URL, init: RequestInit): Promise<Response> {
  const refusal = await personalMcpHostRefusal(url.href);
  if (refusal) throw new AddressRefusedError(refusal);
  return pinnedRequest(url, init, await pinPublicAddress(url.hostname));
}

/** `checkedRequest` as a fetch, for a server shared by several people
 * (D-20261210-018): `redirect: "error"` throws on a redirect answer, as the
 * platform's fetch does; `manual` returns it; a followed redirect goes through
 * `guardedFetch`, so every hop is checked and pinned too. */
export function checkedFetch(input: Parameters<typeof fetch>[0], init: RequestInit = {}): Promise<Response> {
  return redirecting((target, options) => checkedRequest(target, options))(input, init);
}

/** The fetch of one server whose name the address check already let through at
 * `address` (a person's own server, mounted on a shared server): a request on
 * that server's origin connects to that address and never resolves the name
 * again, so a name that answers a private address after the check reaches
 * nothing private. A request or a redirect that leaves that origin is checked
 * and pinned (`checkedRequest`); a redirect that stays on it goes to the same
 * address. Redirect modes are those of `checkedFetch`. */
export function pinnedFetch(url: string, address: string): typeof fetch {
  const origin = new URL(url).origin;
  if (!isIP(address)) throw new AddressRefusedError("That address is not valid.");
  return redirecting((target, options) => target.origin === origin ? pinnedRequest(target, options, address) : checkedRequest(target, options));
}

/** A fetch made of one request that never follows a redirect: a followed
 * redirect goes through `guardedFetch` with that request as its fetch, so every
 * hop is asked the same way; `manual` returns a redirect answer; `error` throws
 * on one, as the platform's fetch does. */
function redirecting(request: (target: URL, init: RequestInit) => Promise<Response>): typeof fetch {
  const once = (target: Parameters<typeof fetch>[0], options: RequestInit = {}) => request(new URL(requestUrl(target)), options);
  return async (input, init = {}) => {
    if (init.redirect !== "error" && init.redirect !== "manual") return guardedFetch(input, init, once);
    const response = await once(input, init);
    if (init.redirect === "manual" || !REDIRECT.has(response.status)) return response;
    await response.body?.cancel().catch(() => undefined);
    throw new TypeError("fetch failed: redirect mode is set to error");
  };
}

async function pinPublicAddress(hostname: string): Promise<string> {
  const host = hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await dnsLookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
  const pinned = addresses.find((address) => isPublicDomainAddress(address));
  if (!pinned) throw new AddressRefusedError("A personal MCP server must be on the public internet: this address is private to the server's network.");
  return pinned;
}

function headerRecord(headers: RequestInit["headers"]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  const pairs = headers instanceof Headers ? [...headers.entries()] : Array.isArray(headers) ? headers : Object.entries(headers);
  for (const [key, value] of pairs) out[key] = String(value);
  return out;
}

function bodyBuffer(body: RequestInit["body"]): Buffer | undefined {
  if (body == null) return undefined;
  if (typeof body === "string") return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  throw new Error("This redirect cannot be followed.");
}

function headerKey(headers: Record<string, string>, name: string): string | undefined {
  return Object.keys(headers).find((key) => key.toLowerCase() === name);
}

/** Headers the platform fetch adds when the caller left them out. A firewall
 * that refuses an empty user-agent must still accept this hop. A Range asks
 * for identity, as that fetch does, so the range itself is not compressed. */
function withPlatformHeaders(url: URL, headers: Record<string, string>): Record<string, string> {
  const out = { ...headers };
  if (!headerKey(out, "user-agent")) out["user-agent"] = "node";
  const encoding = headerKey(out, "accept-encoding");
  if (headerKey(out, "range")) {
    if (encoding) out[encoding] = `${out[encoding]}, identity`;
    else out["accept-encoding"] = "identity";
  } else if (!encoding) {
    out["accept-encoding"] = url.protocol === "https:" ? "br, gzip, deflate, zstd" : "gzip, deflate";
  }
  return out;
}

function contentCodings(value: string | string[] | undefined): string[] {
  const raw = Array.isArray(value) ? value.join(",") : (value ?? "");
  return raw.split(",").map((part) => (part.trim().toLowerCase().split(";")[0] ?? "").trim()).filter((coding) => coding.length > 0 && coding !== "identity");
}

function codingDecoder(coding: string): Transform | undefined {
  if (coding === "gzip" || coding === "x-gzip") return createGunzip();
  if (coding === "deflate") return createInflate();
  if (coding === "br") return createBrotliDecompress();
  if (coding === "zstd") return createZstdDecompress();
  return undefined;
}

/** Decode from the outside in. The body is pushed through as each chunk
 * arrives, never held until the end. */
function decoderChain(codings: string[]): Transform[] | Error {
  const chain: Transform[] = [];
  for (const coding of [...codings].reverse()) {
    const decoder = codingDecoder(coding);
    if (!decoder) return new Error(`Unsupported content encoding: ${coding}`);
    chain.push(decoder);
  }
  return chain;
}

function responseBody(incoming: IncomingMessage, req: { destroy(): void }, chain: Transform[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      const settle = (step: () => void) => { try { step(); } catch { /* cancelled */ } };
      const fail = (error: Error) => settle(() => controller.error(error));
      const sink = chain.at(-1);
      const head = chain[0];
      if (sink && head) {
        incoming.on("data", (chunk: Buffer) => { if (!head.write(chunk)) incoming.pause(); });
        incoming.on("end", () => { head.end(); });
        head.on("drain", () => { incoming.resume(); });
        for (let index = 0; index < chain.length - 1; index++) {
          const current = chain[index];
          const next = chain[index + 1];
          current?.on("data", (chunk: Buffer) => { next?.write(chunk); });
          current?.on("end", () => { next?.end(); });
          current?.on("error", fail);
        }
        sink.on("data", (chunk: Buffer) => settle(() => controller.enqueue(new Uint8Array(chunk))));
        sink.on("end", () => settle(() => controller.close()));
        sink.on("error", fail);
      } else {
        incoming.on("data", (chunk: Buffer) => settle(() => controller.enqueue(new Uint8Array(chunk))));
        incoming.on("end", () => settle(() => controller.close()));
      }
      incoming.on("error", fail);
    },
    cancel() {
      req.destroy();
      for (const decoder of chain) decoder.destroy();
    },
  });
}

function pinnedRequest(url: URL, init: RequestInit, address: string): Promise<Response> {
  const family = isIP(address) === 6 ? 6 : 4;
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const method = init.method ?? "GET";
  const payload = method === "GET" || method === "HEAD" ? undefined : bodyBuffer(init.body);
  // the length the platform's fetch would send, so a server that refuses a
  // chunked request (some token endpoints) reads this one as it would that one
  const headers = withPlatformHeaders(url, headerRecord(init.headers));
  if (payload && !headerKey(headers, "content-length")) headers["content-length"] = String(payload.byteLength);
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method,
      headers,
      agent: false,
      lookup: (_hostname, options, callback) => {
        const done = typeof options === "function" ? options : callback;
        if (options && typeof options === "object" && options.all) done(null, [{ address, family }]);
        else done(null, address, family);
      },
      signal: init.signal ?? undefined,
    }, (incoming) => {
      const answered = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) for (const item of value) answered.append(key, item);
        else answered.set(key, value);
      }
      // The body is handed on as it arrives, so an event stream (a legacy SSE
      // server, or a sign-in probe of one) is read as it comes, never held
      // until an end that a stream does not have. A compressed body is
      // inflated the same way: advertising an encoding without decoding it
      // would hand gzip to a caller that expects the bytes the platform
      // fetch would have returned.
      const status = incoming.statusCode ?? 502;
      const chain = decoderChain(contentCodings(incoming.headers["content-encoding"]));
      if (!(chain instanceof Error) && chain.length > 0) {
        answered.delete("content-encoding");
        answered.delete("content-length");
      }
      const body = chain instanceof Error
        ? new ReadableStream<Uint8Array>({ start(controller) { controller.error(chain); } })
        : responseBody(incoming, req, chain);
      if (chain instanceof Error) incoming.destroy();
      resolve(new Response(NULL_BODY.has(status) ? null : body, { status, headers: answered }));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
