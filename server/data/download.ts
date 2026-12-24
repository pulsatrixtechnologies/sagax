// The guarded https download behind a confined data_load (organization
// server, 2026-10-16).
//
// A confined DuckDB database has no network at all (engine.ts
// confinementStatements): an https source is fetched here by the server and
// read back from the scope's own folder. The URL comes from a model, so the
// fetch goes through guardedFetch (server/data/guarded-fetch.ts), the one
// guarded hop loop the server's outgoing fetches share with the plugin site
// mark (#10491): every hop checked (every address its name resolves to must
// be public), the socket connects to the address that was checked (a
// `lookup` hook, so a rebinding DNS cannot answer differently), redirects are
// followed by hand (5 at most) and must stay on https, and the body is capped
// in bytes and in time. Here the bytes land in the download's file; errors
// name the host only, never the path, the query or a token.
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { type BlockReason, type MediaProxyResolver, MediaProxyBlockedError, parseMediaProxyAllowList } from "../media/media-proxy-guard.ts";
import { GuardedBodyTooLargeError, GuardedTransportError, type DownloadTransport, guardedFetch } from "./guarded-fetch.ts";
import { DataFailure } from "./types.ts";

// The transport and its pinned lookup live with the shared guarded fetch;
// re-exported for the callers that name them here.
export { httpsDownloadTransport, pinnedLookup } from "./guarded-fetch.ts";
export type { DownloadResponse, DownloadTransport } from "./guarded-fetch.ts";

/** The largest body a confined load downloads. */
export const DATA_DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024;
/** The whole download, every hop included. */
export const DATA_DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
export const DATA_DOWNLOAD_MAX_REDIRECTS = 5;

/** Nothing private is allowed, whatever the media proxy's environment says. */
const DATA_DOWNLOAD_POLICY = parseMediaProxyAllowList("");

const HINT = "On an organization server, Data downloads only from public https addresses (no private network, loopback, link-local or cloud metadata address, no http redirect). Publish the file at a public https address, or put it in this bot's workspace, and load it again.";

export interface DownloadOptions {
  /** DNS of the guard (tests pass a fake one). */
  resolver?: MediaProxyResolver;
  /** The request itself (tests pass a fake one). Default: node:https pinned
   * to the checked address. */
  transport?: DownloadTransport;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface DownloadResult {
  bytes: number;
}

const refusal = (message: string, extra: { retryable?: boolean } = {}) =>
  new DataFailure({ code: "source_unsupported", message, hint: HINT, ...extra });

/** A network or TLS failure: its text may echo the URL, so only the host and
 * a plain errno code go out. */
const failed = (host: string, code: unknown) =>
  refusal(`The download from ${host} failed${typeof code === "string" && /^[A-Z_]+$/.test(code) ? ` (${code})` : ""}.`, { retryable: true });

function blockedMessage(reason: BlockReason, host: string): string {
  switch (reason) {
    case "scheme": return `Only https addresses can be downloaded on an organization server (${host}).`;
    case "port": return `The address ${host} uses a port other than 443; Data downloads only from standard https ports.`;
    case "unresolved": return `The address ${host} could not be resolved.`;
    case "too-many-redirects": return `The download from ${host} redirected more than ${DATA_DOWNLOAD_MAX_REDIRECTS} times.`;
    default: return `The address ${host} is not on the public internet (${reason}); Data does not download from it.`;
  }
}

function tooLarge(host: string, maxBytes: number): DataFailure {
  return new DataFailure({
    code: "source_unsupported",
    message: `The file at ${host} is larger than ${Math.round(maxBytes / 1024 / 1024)} MiB, the most Data downloads on an organization server.`,
    hint: "Load a smaller extract, or put the file in this bot's workspace and load it from there.",
  });
}

/**
 * Downloads `source` (https only) into `destination`, through the guard.
 * Throws DataFailure: source_unsupported for a refused destination, a
 * redirect off https or to a non-public address, a body over the cap;
 * source_not_found for a 404 or 410; timeout or cancelled.
 */
export async function downloadGuarded(source: string, destination: string, options: DownloadOptions = {}): Promise<DownloadResult> {
  const maxBytes = options.maxBytes ?? DATA_DOWNLOAD_MAX_BYTES;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DATA_DOWNLOAD_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    throw refusal("That is not a valid https address.");
  }
  let host = parsed.hostname;
  try {
    const result = await guardedFetch(parsed, {
      transport: options.transport,
      resolver: options.resolver,
      policy: DATA_DOWNLOAD_POLICY,
      maxBytes,
      maxRedirects: DATA_DOWNLOAD_MAX_REDIRECTS,
      signal,
    });
    host = result.url.hostname;
    const status = result.status;
    if (status < 200 || status >= 300) {
      result.body.resume();
      if (status === 404 || status === 410) throw new DataFailure({ code: "source_not_found", message: `The server at ${host} answered HTTP ${status}.` });
      throw refusal(`The server at ${host} answered HTTP ${status}.`, status >= 500 || status === 429 ? { retryable: true } : {});
    }
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    let bytes = 0;
    try {
      await pipeline(result.body, new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > maxBytes) callback(tooLarge(host, maxBytes));
          else callback(null, chunk);
        },
      }), createWriteStream(destination, { mode: 0o600 }), { signal });
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
    return { bytes };
  } catch (error) {
    if (error instanceof DataFailure) throw error;
    if (options.signal?.aborted) throw new DataFailure({ code: "cancelled", message: "The download was cancelled." });
    if (timeout.aborted) throw new DataFailure({ code: "timeout", message: `The download from ${host} took too long.`, retryable: true });
    // A guard refusal, a capped body, a failed connection or a redirect
    // without a usable destination: each names the host only.
    if (error instanceof MediaProxyBlockedError) throw refusal(blockedMessage(error.reason, error.host));
    if (error instanceof GuardedBodyTooLargeError) throw tooLarge(error.host, error.maxBytes);
    if (error instanceof GuardedTransportError) throw failed(error.host, error.code);
    throw failed(host, (error as NodeJS.ErrnoException | undefined)?.code);
  }
}
