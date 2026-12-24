// The guarded https fetch behind the server's outgoing fetches: one function
// every hop goes through, so no caller holds a second copy of the address
// rule (#10491). The confined data_load download (server/data/download.ts)
// and the plugin site mark (server/plugins/plugin-site-icon.ts) both call
// guardedFetch: the destination guard (server/media/media-proxy-guard.ts)
// checks every address the name resolves to before the request, the socket
// connects to the address that was checked (a `lookup` hook, so a rebinding
// DNS cannot answer differently), redirects are followed by hand (each hop
// checked before its request) and only over https, and the body is capped in
// bytes. Errors name the host only, never the path, the query or a token.
import type { IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import type { Readable } from "node:stream";

import {
  MediaProxyBlockedError,
  checkMediaDestination,
  parseMediaProxyAllowList,
  type MediaProxyPolicy,
  type MediaProxyResolver,
  type ResolvedAddress,
} from "../media/media-proxy-guard.ts";

/** One response as a guarded fetch reads it: a status, headers and the body. */
export type DownloadResponse = Readable & { statusCode?: number; headers: IncomingHttpHeaders };

/** Opens one GET to `target`, connected to `address` (already checked), with
 * the caller's headers when it has any. */
export type DownloadTransport = (target: URL, address: ResolvedAddress, signal: AbortSignal, headers?: Record<string, string>) => Promise<DownloadResponse>;

/** The socket's DNS answer is the address the guard checked, and only it. */
export function pinnedLookup(pinned: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) (callback as unknown as (error: null, addresses: ResolvedAddress[]) => void)(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  };
}

/** One https GET, connected to the checked address. TLS still verifies the
 * certificate against the URL's host name. */
export const httpsDownloadTransport: DownloadTransport = (target, address, signal, headers) =>
  new Promise<DownloadResponse>((resolve, reject) => {
    const req = httpsRequest(
      {
        hostname: target.hostname.replace(/^\[|\]$/g, ""),
        port: target.port || 443,
        path: target.pathname + target.search,
        method: "GET",
        headers: { accept: "*/*", "accept-encoding": "identity", "user-agent": "Sagax-Data", ...headers },
        agent: false,
        lookup: pinnedLookup(address),
        signal,
      },
      (response) => resolve(response as DownloadResponse),
    );
    req.on("error", reject);
    req.end();
  });

/** Nothing private is allowed, whatever the media proxy's environment says. */
export const STRICT_FETCH_POLICY = parseMediaProxyAllowList("");

/** The body went over the cap: the guard refuses it, the caller keeps nothing. */
export class GuardedBodyTooLargeError extends Error {
  readonly host: string;
  readonly maxBytes: number;
  constructor(host: string, maxBytes: number) {
    super(`the body from ${host} is larger than ${maxBytes} bytes`);
    this.name = "GuardedBodyTooLargeError";
    this.host = host;
    this.maxBytes = maxBytes;
  }
}

/** The connection itself failed (a transport rejection): the host it was
 * going to, and the errno code when the failure carries one. */
export class GuardedTransportError extends Error {
  readonly host: string;
  readonly code: string | undefined;
  constructor(host: string, cause: unknown) {
    const code = (cause as NodeJS.ErrnoException | undefined)?.code;
    super(`the request to ${host} failed${typeof code === "string" && /^[A-Z_]+$/.test(code) ? ` (${code})` : ""}`);
    this.name = "GuardedTransportError";
    this.host = host;
    this.code = typeof code === "string" && /^[A-Z_]+$/.test(code) ? code : undefined;
  }
}

export interface GuardedFetchOptions {
  /** The request itself (tests pass a fake one). Default: node:https pinned
   * to the checked address. */
  transport?: DownloadTransport;
  /** DNS of the guard (tests pass a fake one). */
  resolver?: MediaProxyResolver;
  /** The destination policy. Default: nothing private is allowed. */
  policy?: MediaProxyPolicy;
  /** Headers the request carries (a page view for a site mark, #10466). */
  headers?: Record<string, string>;
  /** The most body bytes, declared or streamed. */
  maxBytes: number;
  /** Redirects followed by hand, each checked before its request. Default 5. */
  maxRedirects?: number;
  /** The whole fetch, every hop included. Absent: only `signal` bounds it. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GuardedFetchResult {
  status: number;
  headers: IncomingHttpHeaders;
  /** The response body, as the transport answered it: the caller reads it
   * (capping the bytes as it goes) or drops it (a redirect's body is dropped
   * here). The declared length was already checked against the cap. */
  body: Readable;
  /** Where the last hop landed (the redirects resolved against each other). */
  url: URL;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Fetches `source` (https only) through the guard: every hop checked before
 * its request, the socket pinned to the checked address, redirects followed
 * by hand and only over https, and a declared body length over the cap
 * refused before the body is read (the caller caps what it streams). Throws
 * MediaProxyBlockedError for a refused destination (scheme, port, unresolved,
 * private, loopback, link-local, metadata, reserved, too many redirects),
 * GuardedBodyTooLargeError over the cap, GuardedTransportError for a failed
 * connection, and a plain Error for a redirect without a usable destination.
 * A non-2xx status comes back as the result: the caller reads `status`.
 */
export async function guardedFetch(source: string | URL, options: GuardedFetchOptions): Promise<GuardedFetchResult> {
  const transport = options.transport ?? httpsDownloadTransport;
  const resolver = options.resolver;
  const policy = options.policy ?? STRICT_FETCH_POLICY;
  const maxRedirects = options.maxRedirects ?? 5;
  const timeout = options.timeoutMs === undefined ? undefined : AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal
    ? (timeout ? AbortSignal.any([options.signal, timeout]) : options.signal)
    : timeout;
  let current: URL;
  try {
    current = typeof source === "string" ? new URL(source) : source;
  } catch {
    throw new Error("That is not a valid address.");
  }
  for (let hop = 0; ; hop++) {
    const host = current.hostname;
    if (current.protocol !== "https:") throw new MediaProxyBlockedError("scheme", host);
    const pinned = await checkMediaDestination(current, policy, resolver);
    signal?.throwIfAborted();
    let response: DownloadResponse;
    try {
      response = await transport(current, pinned, signal ?? new AbortController().signal, options.headers);
    } catch (error) {
      if (error instanceof MediaProxyBlockedError) throw error;
      throw new GuardedTransportError(host, error);
    }
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400 && status !== 304) {
      response.resume();
      const location = headerValue(response.headers.location);
      if (!location) throw new Error(`The server at ${host} answered a redirect without a destination.`);
      if (hop >= maxRedirects) throw new MediaProxyBlockedError("too-many-redirects", host);
      try {
        current = new URL(location, current);
      } catch {
        throw new Error(`The server at ${host} redirected to an address that is not valid.`);
      }
      continue;
    }
    const declared = Number(headerValue(response.headers["content-length"]));
    if (Number.isFinite(declared) && declared > options.maxBytes) {
      response.destroy();
      throw new GuardedBodyTooLargeError(host, options.maxBytes);
    }
    return { status, headers: response.headers, body: response, url: current };
  }
}
