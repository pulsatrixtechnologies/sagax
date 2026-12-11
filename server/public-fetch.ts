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

import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

import { isPublicDomainAddress } from "./custom-domain.ts";
import { TAILNET_ROUTE_KEY_HEADER } from "./people/personal-mcp-path.ts";
import { personalMcpHostRefusal } from "./people/person-connections.ts";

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
  return followRedirect(new URL(location, from), init, first.status, 1, { origin: from.origin, inner });
}

/** `first`: the origin of the first request and the fetch that made it, while
 * every hop so far stayed on that origin; null once one left it. */
async function followRedirect(next: URL, init: RequestInit, status: number, hops: number, first: { origin: string; inner: typeof fetch } | null): Promise<Response> {
  if (hops > MAX_HOPS) throw new Error("Too many redirects.");
  if (next.protocol !== "http:" && next.protocol !== "https:") throw new Error("That address is not valid.");
  const becomeGet = status === 301 || status === 302 || status === 303;
  const nextInit: RequestInit = becomeGet ? { ...init, method: "GET", body: undefined } : init;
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
  return followRedirect(new URL(location, next), nextInit, response.status, hops + 1, stays);
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The address check refused this address: its message is the check's own
 * sentence, said to the person as it stands. */
export class AddressRefusedError extends Error {}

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
export async function checkedFetch(input: Parameters<typeof fetch>[0], init: RequestInit = {}): Promise<Response> {
  const once = (target: Parameters<typeof fetch>[0], options: RequestInit = {}) => checkedRequest(new URL(requestUrl(target)), options);
  if (init.redirect !== "error" && init.redirect !== "manual") return guardedFetch(input, init, once);
  const response = await once(input, init);
  if (init.redirect === "manual" || !REDIRECT.has(response.status)) return response;
  await response.body?.cancel().catch(() => undefined);
  throw new TypeError("fetch failed: redirect mode is set to error");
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

function pinnedRequest(url: URL, init: RequestInit, address: string): Promise<Response> {
  const family = isIP(address) === 6 ? 6 : 4;
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const method = init.method ?? "GET";
  const payload = method === "GET" || method === "HEAD" ? undefined : bodyBuffer(init.body);
  // the length the platform's fetch would send, so a server that refuses a
  // chunked request (some token endpoints) reads this one as it would that one
  const headers = headerRecord(init.headers);
  if (payload && !Object.keys(headers).some((key) => key.toLowerCase() === "content-length")) headers["content-length"] = String(payload.byteLength);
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
      // until an end that a stream does not have.
      const status = incoming.statusCode ?? 502;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          // a stream its reader cancelled takes nothing more
          const settle = (step: () => void) => { try { step(); } catch { /* cancelled */ } };
          incoming.on("data", (chunk: Buffer) => settle(() => controller.enqueue(new Uint8Array(chunk))));
          incoming.on("end", () => settle(() => controller.close()));
          incoming.on("error", (error: Error) => settle(() => controller.error(error)));
        },
        cancel() {
          req.destroy();
        },
      });
      resolve(new Response(NULL_BODY.has(status) ? null : body, { status, headers: answered }));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
