// The forwarding half of the sidecar.
//
// A device's request arrives here, is checked against the allowlist, and is
// replayed to the harness on 127.0.0.1 as a request from this machine. The
// response comes back scrubbed.
//
// The reason this works with an unmodified harness is worth stating plainly,
// because it is the whole basis of the design: the harness rejects any
// request whose Host is not loopback — a DNS-rebinding defence — and a
// request this process makes to 127.0.0.1 satisfies that by construction. So
// the sidecar does NOT forward the device's Host or Origin. It speaks to the
// harness as itself, from the machine the harness is already willing to
// serve. Packaged harnesses also require a private per-launch relay capability,
// attached only after authenticating the phone and authorizing its route.
import { COMPANION_TRANSPORT_HEADER, companionTransport } from "./transport.ts";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex, Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { createGzip, type Gzip } from "node:zlib";

import { bearerToken } from "./devices.ts";
import {
  COMPANION_ENDPOINT_KINDS,
  MAX_COMPANION_ENDPOINTS,
  type CompanionEndpoint,
} from "./endpoints.ts";
import { createJsonScrubber } from "./json-scrub.ts";
import {
  denyReason,
  isBrowserControlAccess,
  isCloudDesktopAccess,
  isMessageFileDownload,
  isSandboxViewerAccess,
} from "./routes.ts";
import { proxyHeadersTimeoutMs } from "./proxy-timeout.ts";
import { attachRelayErrorHandlers } from "./relay-sockets.ts";
import { acceptsGzip, gzipCandidate, sendTunnelJson, varyOnEncoding } from "./tunnel-gzip.ts";
import { CompanionViewerRelay, requestTarget } from "./viewer-relay.ts";
import { createSseScrubber, isJson, scrub } from "./wire.ts";

export { proxyHeadersTimeoutMs };

/** True when the harness is gone mid-restart (connection refused/reset). */
export function isHarnessRestartError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ECONNREFUSED" || code === "ECONNRESET";
}

/** What the forwarding handler needs from the process around it. */
export interface ProxyOptions {
  /** Where the harness is listening on loopback. */
  harnessPort: number;
  /** Private Electron capability; null means bootstrap is not ready yet.
   * Undefined keeps standalone sidecars compatible with a plain Node harness. */
  mutationToken?: () => string | null;
  /** Does this bearer token belong to a paired device? */
  authenticate: (
    token: string | undefined,
  ) => { id?: string; cloudDesktopAccess: boolean; browserControlAccess: boolean } | null;
  /** Redeem a pairing code. Handled here and never forwarded: the harness
   * has no such route and no idea devices exist — pairing is the sidecar's
   * own concern, and the one thing a device does before it has a token. */
  redeem: (
    code: string,
    deviceName: unknown,
    pairRequestId?: unknown,
    replacesToken?: unknown,
    source?: string,
  ) => { token: string; device: unknown } | { error: string; code?: string; retryAt?: number };
  /** What the phone should call this computer in its connection list. */
  serverName: () => string;
  /** Every host the phone could dial later, best first — sent with the
   * pairing response so the app can fall back when the address it paired on
   * stops resolving. Optional and advisory: a phone that never receives it
   * simply keeps dialing the one host it paired with. */
  hosts?: () => string[];
  /** Complete connection URLs for current mobile clients. `hosts` remains
   * alongside this field for builds that predate typed endpoints. */
  endpoints?: () => CompanionEndpoint[];
  /** The computer's public credential-encryption key, the one a pairing QR
   * carries. A phone paired without it (an older app, a typed code) learns it
   * from the endpoint snapshot; whether to trust the route it came by is the
   * phone's decision. Null where nothing here could open what it seals. */
  secretPublicKey?: () => string | null;
  /** Register one authenticated, live event stream. The tracker can terminate
   * it synchronously when that device is revoked; the returned disposer is
   * called exactly once when either side closes it. */
  connected?: (deviceId: string, disconnect: () => void) => () => void;
  /** How long the harness may take to produce response *headers*. Optional,
   * and only ever set by tests — the default is the one that ships. */
  headersTimeoutMs?: number;
  /** Tests only: a lower whole-body ceiling, so a reply past it need not be tens of MiB. */
  wholeJsonBodyBytes?: number;
}

export interface CompanionEndpointSnapshot {
  serverName: string;
  endpoints: CompanionEndpoint[];
  /** What a phone needs to seal a credential for this computer: its own
   * identity here and the computer's public key. */
  secureEntry?: { deviceId: string; publicKey: string };
}

/** A JSON reply up to this size is scrubbed whole; past it, it is scrubbed as it streams, so a long history reaches a
 * paired device as it reaches the desktop. Whole, the companion briefly holds several times the body (bytes, text,
 * parsed objects, the re-serialised copy). */
const WHOLE_JSON_BODY_BYTES = 32 * 1024 * 1024;

/** Read a JSON body, bounded. An unbounded read on an unauthenticated route
 * is a way to be memory-exhausted by anyone who can reach the port. */
const readJson = (req: IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        const parsed: unknown = JSON.parse(text);
        resolve(parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
  });

const isPlainValue = (value: unknown): value is string | number | null | undefined =>
  value == null || typeof value === "string" || typeof value === "number";

/** Answer with JSON the sidecar wrote itself — a refusal, or a pairing
 * result. Anything from the harness goes out through the proxy path instead.
 *
 * Unless the response has already begun. Once a byte is on the wire the
 * status line is spent and `writeHead` throws ERR_HTTP_HEADERS_SENT, which
 * on the failure paths — an upstream dying long after SSE headers were
 * flushed — would be a second, fatal error raised inside an error handler
 * with nothing to catch it. Dropping the socket is the only honest ending
 * left there: the device sees a truncated response and reconnects, which is
 * what it already does for any dropped connection. */
const PRIVATE_RESPONSE_HEADERS = {
  "cache-control": "private, no-store",
  "cdn-cache-control": "no-store",
  "cloudflare-cdn-cache-control": "no-store",
  pragma: "no-cache",
  vary: "Authorization",
} as const;

/** Device responses can cross a public CDN when the managed HTTPS endpoint
 * is enabled. Never let chat JSON, images, audio, pairing responses, or even
 * authorization failures become shared cache entries. These values override
 * anything the loopback harness supplied. */
const privateHeaders = (headers: IncomingMessage["headers"] = {}): IncomingMessage["headers"] => {
  const out: IncomingMessage["headers"] = { ...headers, ...PRIVATE_RESPONSE_HEADERS };
  // A ranged media body must reach the device as the stored bytes: keep the
  // harness's no-transform so a CDN in front of the tunnel never compresses
  // a response whose Content-Length and Content-Range describe those bytes.
  const upstream = headers["cache-control"];
  if (typeof upstream === "string" && /\bno-transform\b/i.test(upstream)) {
    out["cache-control"] = `${PRIVATE_RESPONSE_HEADERS["cache-control"]}, no-transform`;
  }
  return out;
};

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const text = JSON.stringify(body);
  const headers = { "content-type": "application/json", ...PRIVATE_RESPONSE_HEADERS };
  if (sendTunnelJson(res, status, headers, text)) return;
  res.writeHead(status, { ...headers, "content-length": Buffer.byteLength(text) });
  res.end(text);
};

/** Writes to a device and holds `source` back until that write has reached the socket. Paced by the write's own
 * callback, not the response's 'drain': on Node 24 on Linux a chunked response that wrote a large piece can finish
 * flushing with `writableNeedDrain` still set and never emit 'drain', which left the reply stalled for good. */
function toDevice(res: ServerResponse, data: string | Buffer, source: Readable): void {
  let held = false;
  held = !res.write(data, () => {
    if (held) source.resume();
  });
  if (held) source.pause();
}

/** A JSON reply past the whole-body ceiling, scrubbed as it streams. Bytes that were never JSON go on verbatim, as a
 * small body's do; a body that stops being JSON after its start is out can only be cut off. */
function streamScrubbedJson(harness: IncomingMessage, res: ServerResponse, held: Buffer[]): void {
  const status = harness.statusCode ?? 200;
  const scrubber = createJsonScrubber();
  const decoder = new StringDecoder("utf8");
  const head = Buffer.concat(held);
  let first: string;
  try {
    first = scrubber.write(decoder.write(head));
  } catch {
    res.writeHead(status, privateHeaders(harness.headers));
    toDevice(res, head, harness);
    harness.on("data", (chunk: Buffer) => toDevice(res, chunk, harness));
    harness.on("end", () => res.end());
    return;
  }
  const headers = { ...harness.headers };
  delete headers["content-length"];
  delete headers["content-encoding"];
  delete headers["transfer-encoding"];
  const reply = privateHeaders(headers);
  let zip: Gzip | null = null;
  if (gzipCandidate(res, status, reply, first)) {
    const vary = varyOnEncoding(reply.vary ?? res.getHeader("vary"));
    if (acceptsGzip(res.req.headers["accept-encoding"])) {
      res.writeHead(status, { ...reply, vary, "content-encoding": "gzip" });
      zip = createGzip();
      const gzipped = zip;
      gzipped.on("data", (chunk: Buffer) => toDevice(res, chunk, gzipped));
      gzipped.on("end", () => res.end());
      gzipped.on("error", () => res.destroy());
      gzipped.on("drain", () => harness.resume());
    } else {
      res.writeHead(status, { ...reply, vary });
    }
  } else {
    res.writeHead(status, reply);
  }
  const send = (text: string): void => {
    if (!zip) toDevice(res, text, harness);
    else if (!zip.write(text)) harness.pause();
  };
  const finish = (text: string): void => {
    if (zip) zip.end(text);
    else res.end(text);
  };
  const cut = (): void => {
    harness.destroy();
    zip?.destroy();
    res.destroy();
  };
  send(first);
  harness.on("data", (chunk: Buffer) => {
    let text: string;
    try {
      text = scrubber.write(decoder.write(chunk));
    } catch {
      return cut();
    }
    if (text) send(text);
  });
  harness.on("end", () => {
    let rest: string;
    try {
      rest = scrubber.write(decoder.end()) + scrubber.end();
    } catch {
      return cut();
    }
    finish(rest);
  });
}

/** Reduce live endpoint metadata to the same tiny public shape returned at
 * pairing time. The hook is internal, but this still validates and caps it at
 * the network boundary so a future producer cannot accidentally publish an
 * extra field, path-bearing URL, or unbounded list. */
const endpointSnapshot = (options: ProxyOptions, deviceId: string | undefined): CompanionEndpointSnapshot => {
  const endpoints: CompanionEndpoint[] = [];
  const seen = new Set<string>();
  for (const candidate of options.endpoints?.() ?? []) {
    if (endpoints.length >= MAX_COMPANION_ENDPOINTS) break;
    if (
      !candidate ||
      !COMPANION_ENDPOINT_KINDS.includes(candidate.kind) ||
      typeof candidate.url !== "string" ||
      !Number.isSafeInteger(candidate.priority) ||
      candidate.priority < 0 ||
      candidate.priority > 10_000 ||
      Buffer.byteLength(candidate.url) > 2_048
    ) {
      continue;
    }
    let parsed: URL;
    try {
      parsed = new URL(candidate.url);
    } catch {
      continue;
    }
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      (parsed.pathname !== "" && parsed.pathname !== "/") ||
      parsed.search ||
      parsed.hash
    ) {
      continue;
    }
    const url = parsed.origin;
    if (seen.has(url)) continue;
    seen.add(url);
    endpoints.push({
      kind: candidate.kind,
      priority: candidate.priority,
      url,
    });
  }
  const publicKey = deviceId ? options.secretPublicKey?.() : null;
  return {
    serverName: [...options.serverName()].slice(0, 200).join(""),
    endpoints,
    ...(deviceId && publicKey ? { secureEntry: { deviceId, publicKey } } : {}),
  };
};

/** Who is asking, as the harness hears it from this sidecar: the companion
 * marker, and for an authenticated phone its registry id and the private
 * relay token. Shared by the proxy and the companion's own notices
 * (harness-notice.ts), so both speak to the harness the same way. */
export function companionIdentityHeaders(authenticatedDeviceId?: string, mutationToken?: string): Record<string, string> {
  const out: Record<string, string> = {
    // Lets a response whose URL is intentionally loopback-only (the VPS SSH
    // viewer) fail before opening a tunnel a phone cannot reach. This header
    // carries no authority; it only narrows behavior at the harness.
    "x-openmausbot-companion": "1",
  };
  // Never forward a caller-supplied device header. This value comes only
  // from the registry entry which authenticated the bearer above, allowing
  // the harness to bind an encrypted credential (and a Live call) to the
  // same paired phone.
  if (authenticatedDeviceId && /^[\w-]{1,128}$/.test(authenticatedDeviceId)) {
    out["x-openmausbot-companion-device"] = authenticatedDeviceId;
    if (mutationToken) out["x-openmausbot-companion-auth"] = mutationToken;
  }
  return out;
}

/** Headers worth carrying to the harness. An allowlist rather than a
 * blocklist: `host` and `origin` must not travel (see above), `authorization`
 * is the sidecar's credential and means nothing to the harness, and hop-by-hop
 * headers are by definition not ours to relay. */
const forwardHeaders = (req: IncomingMessage, authenticatedDeviceId?: string, mutationToken?: string): Record<string, string> => {
  const out: Record<string, string> = {
    accept: String(req.headers.accept ?? "*/*"),
    ...companionIdentityHeaders(authenticatedDeviceId, mutationToken),
    // the phone's own connection, never a header it sent (phone tools, transport.ts)
    [COMPANION_TRANSPORT_HEADER]: companionTransport(req),
  };
  const contentType = req.headers["content-type"];
  if (contentType) out["content-type"] = String(contentType);
  // Preserve a trustworthy byte count for bounded raw uploads. Without it,
  // the harness must grow its disk-quota reservation as each streamed chunk
  // arrives. Node has already parsed this as one request header; keep an
  // additional canonical-decimal check before replaying it upstream.
  const contentLength = req.headers["content-length"];
  if (
    typeof contentLength === "string"
    && /^(?:0|[1-9]\d*)$/.test(contentLength)
    && Number.isSafeInteger(Number(contentLength))
  ) {
    out["content-length"] = contentLength;
  }
  // Last-Event-ID is how a reconnecting client asks for the gap. Dropping it
  // would turn every resume into a full re-hydration, silently.
  const lastEventId = req.headers["last-event-id"];
  if (lastEventId) out["last-event-id"] = String(lastEventId);
  // Range is how a player seeks inside a voice note; dropping it would turn
  // every scrub into a full re-download on metered phones. Only the
  // canonical single-range shapes travel — anything else stays behind and
  // the harness answers the complete file, which is always correct.
  const range = req.headers.range;
  if (typeof range === "string") {
    const canonical = range.trim();
    if (/^bytes=\d*-\d*$/.test(canonical)) out.range = canonical;
  }
  return out;
};

/** The device-facing handler: refuse a browser, check the allowlist, check
 * the token, then replay the request to the harness over loopback and scrub
 * what comes back. Pairing is the one route that stops here. */
/** Ask the harness, as the paired device, whether a control lease still
 * holds a bot's computer. Read-only (`action: "check"`); every failure —
 * no token yet, a refusal, a timeout, an unreadable answer — is "no". */
function harnessControlCheck(options: ProxyOptions) {
  return (deviceId: string, botId: string, controlLeaseId: string): Promise<boolean> => new Promise((resolve) => {
    const mutationToken = options.mutationToken?.();
    if (options.mutationToken && !mutationToken) return resolve(false);
    const body = JSON.stringify({ action: "check", controlLeaseId });
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)),
      "x-openmausbot-companion": "1",
      "x-openmausbot-companion-device": deviceId,
    };
    if (mutationToken) headers["x-openmausbot-companion-auth"] = mutationToken;
    const request = httpRequest({
      hostname: "127.0.0.1",
      port: options.harnessPort,
      path: `/api/bots/${encodeURIComponent(botId)}/computer/control`,
      method: "POST",
      headers,
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 16_384) return request.destroy();
        chunks.push(chunk);
      });
      response.once("end", () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { owned?: unknown };
          resolve(response.statusCode === 200 && parsed.owned === true);
        } catch {
          resolve(false);
        }
      });
      response.once("error", () => resolve(false));
    });
    request.setTimeout(5_000, () => request.destroy());
    request.once("error", () => resolve(false));
    request.end(body);
  });
}

export function createProxyHandler(options: ProxyOptions) {
  const viewers = new CompanionViewerRelay({ checkControl: harnessControlCheck(options) });
  /** Open SSE streams that exist only because of a per-device capability,
   * keyed by device, so revoking the capability can close them. */
  const capabilityStreams = new Map<string, Set<() => void>>();
  const handle = function handle(req: IncomingMessage, res: ServerResponse): void {
    const target = requestTarget(req.url);
    if (!target) return sendJson(res, 400, { error: "invalid request target" });
    const path = (req.url ?? "/").split("?")[0];
    const method = req.method ?? "GET";

    // A native app sends no Origin. Anything that does is a browser that has
    // found this port, and a browser has no business on it — refused before
    // the token is even looked at, and regardless of what the origin says.
    if (req.headers.origin) {
      return sendJson(res, 403, { error: "forbidden: cross-origin request" });
    }

    const token = bearerToken(req.headers.authorization);
    const device = options.authenticate(token);
    const browserRequest = isBrowserControlAccess(method, path);
    const browserRefusal = () => {
      if (!browserRequest) return null;
      const current = options.authenticate(token);
      if (!current || current.id !== device?.id) {
        return { status: 401, error: "pair this device from Remote access settings on the host computer" };
      }
      return current.browserControlAccess ? null : {
        status: 403,
        error: "browser control is off for this device — enable it in Remote access settings on the host computer",
      };
    };
    if (viewers.isViewerPath(req.url)) {
      viewers.handleHttp(req, res, device);
      return;
    }
    const denial = denyReason({
      path,
      method,
      // `bearerToken` is the registry's own parser, imported rather than
      // reimplemented: this file used to have a second one, and two parsers
      // that disagree about what a credential looks like means the header a
      // phone sends authenticates on one code path and not the other.
      authenticated: Boolean(device),
    });
    if (denial) return sendJson(res, denial.status, { error: denial.error });

    // Pairing a phone grants the ordinary companion surface, not a browser
    // session with every credential that may exist inside a bot's computer.
    // The computer owner enables this capability per device, off by default.
    if (isCloudDesktopAccess(method, path) && !device?.cloudDesktopAccess) {
      return sendJson(res, 403, {
        error: "computer access is off for this device — enable it in Sagax → Settings → Remote access",
      });
    }

    // The same shape, and a deliberately separate grant: this one reaches a
    // browser that is normally signed into the person's own accounts.
    if (isBrowserControlAccess(method, path) && !device?.browserControlAccess) {
      return sendJson(res, 403, {
        // Naming the button matters: the Remote access pane has two
        // switches now, and every first-time user meets this message because
        // the grant is deliberately off by default.
        error: "browser control is off for this device — open Remote access on the computer and turn on \"Allow browser control\" for it",
      });
    }

    const viewerClose = /^\/api\/bots\/([\w-]+)\/computer\/viewer-close$/.exec(path);
    if (viewerClose && device?.id) viewers.close(device.id, viewerClose[1]);

    // Pairing terminates here. Forwarding it would hand the harness a route
    // it does not have, and the 404 would read to a phone as "wrong address".
    if (method === "POST" && path === "/api/pair") {
      readJson(req).then(
        (body) => {
          // New clients redeem the high-entropy credential carried by the QR.
          // `code` remains accepted for manual entry and older mobile builds.
          const credential = body.credential ?? body.code;
          if (!isPlainValue(credential) || !isPlainValue(body.deviceName)) {
            return sendJson(res, 400, { error: "invalid pairing request" });
          }
          const result = options.redeem(
            String(credential ?? ""),
            body.deviceName,
            body.pairRequestId,
            body.replacesToken,
            // The wrong-code lock is per device address (upstream 4760).
            req.socket.remoteAddress,
          );
          if ("error" in result) {
            // A locked device waits (429), as on the server; a wrong or spent code stays 401.
            return sendJson(res, result.code === "pairing_locked" ? 429 : 401, {
              error: result.error,
              ...(result.code ? { code: result.code } : {}),
              ...(result.retryAt ? { retryAt: result.retryAt } : {}),
            });
          }
          // `hosts` rides along whichever way the phone paired — QR, typed
          // address, or discovery — so every paired device learns the full
          // fallback list, not just the ones that scanned a QR. Absent, not
          // empty, when there is nothing to offer: absent is what a sidecar
          // predating the field sends, and one decode path beats two.
          const hosts = options.hosts?.() ?? [];
          const endpoints = options.endpoints?.() ?? [];
          const response: typeof result & {
            serverName: string;
            hosts?: string[];
            endpoints?: CompanionEndpoint[];
          } = {
            ...result,
            serverName: options.serverName(),
          };
          if (hosts.length) response.hosts = hosts;
          if (endpoints.length) response.endpoints = endpoints;
          return sendJson(res, 201, response);
        },
        (error: Error) => sendJson(res, 400, { error: error.message }),
      ).catch((error: unknown) => {
        console.error("companion: pairing failed", error);
        sendJson(res, 500, { error: "could not complete the pairing" });
      });
      return;
    }

    // A paired phone refreshes connection candidates here after setup. This
    // is sidecar-owned state, so answer locally after the shared bearer and
    // default-deny checks above and never send it to the harness.
    if (method === "GET" && path === "/api/companion/endpoints") {
      return sendJson(res, 200, endpointSnapshot(options, device?.id));
    }

    const mutationToken = device ? options.mutationToken?.() : undefined;
    if (device && options.mutationToken && !mutationToken) {
      return sendJson(res, 503, { error: "The desktop connection is starting. Please try again shortly." });
    }
    const upstream = httpRequest(
      {
        hostname: "127.0.0.1",
        port: options.harnessPort,
        path: req.url,
        method,
        headers: forwardHeaders(req, device?.id, mutationToken ?? undefined),
      },
      (harness) => {
        clearTimeout(headersDeadline);
        // Opening the native browser can take time. A grant revoked during
        // that wait must not expose frames or register a stream afterwards.
        const refusal = browserRefusal();
        if (refusal) {
          harness.destroy();
          return sendJson(res, refusal.status, { error: refusal.error });
        }
        // Keep liveness tied to the actual harness. Answering from the
        // sidecar alone made a dead bot server look healthy and caused the
        // desktop to advertise a hosted route that could not serve chats.
        // The harness response is inspected under a tiny bound, then replaced
        // completely so its pid/static fields never cross the public tunnel.
        if (method === "GET" && path === "/api/health") {
          const chunks: Buffer[] = [];
          let size = 0;
          let finished = false;
          const fail = () => {
            if (finished) return;
            finished = true;
            sendJson(res, 502, { error: "Sagax is not ready on this computer" });
          };
          harness.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > 4_096) {
              harness.destroy();
              fail();
              return;
            }
            chunks.push(chunk);
          });
          harness.on("error", fail);
          harness.on("end", () => {
            if (finished) return;
            let identity: unknown;
            try {
              identity = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            } catch {
              fail();
              return;
            }
            // SAFETY: identity came from untrusted JSON, and this assertion
            // grants no domain behavior; it permits one optional property
            // read whose value must equal a fixed literal before success.
            // Both spellings the harness has answered are accepted
            // (legacy-names.mjs isOwnHealth).
            const answer = (identity as { app?: unknown } | null)?.app;
            if (
              (harness.statusCode ?? 500) < 200 ||
              (harness.statusCode ?? 500) >= 300 ||
              (answer !== "sagax" && answer !== "openmausbot")
            ) {
              fail();
              return;
            }
            finished = true;
            // Released iPhone and iPad apps compare this exact value while
            // pairing; it can change only once apps that accept both
            // spellings are in service everywhere (legacy-names.mjs HEALTH_APP).
            sendJson(res, 200, { app: "openmausbot" });
          });
          return;
        }

        const contentType = harness.headers["content-type"];
        const isStream = String(contentType ?? "").includes("text/event-stream");

        if (isStream) {
          const streamStatus = harness.statusCode ?? 500;
          const tracksDeviceConnection = method === "GET"
            && path === "/api/events"
            && streamStatus >= 200
            && streamStatus < 300
            && Boolean(device?.id);
          const currentDevice = tracksDeviceConnection ? options.authenticate(token) : device;
          if (tracksDeviceConnection && currentDevice?.id !== device?.id) {
            harness.destroy();
            return sendJson(res, 401, {
              error: "pair this device from Remote access settings on the host computer",
            });
          }
          const disconnect = () => {
            if (!harness.destroyed) harness.destroy();
            if (!res.destroyed) res.destroy();
          };
          let releaseConnection =
            tracksDeviceConnection && currentDevice?.id
              ? options.connected?.(currentDevice.id, disconnect) ?? null
              : null;
          // A stream that exists only because of a per-device capability must
          // be closable when that capability is taken away. `connected` above
          // is about the /api/events presence indicator and deliberately does
          // not cover these.
          const capabilityOwner = isBrowserControlAccess(method, path) ? device?.id : undefined;
          if (capabilityOwner) {
            const open = capabilityStreams.get(capabilityOwner) ?? new Set<() => void>();
            open.add(disconnect);
            capabilityStreams.set(capabilityOwner, open);
          }
          const release = () => {
            releaseConnection?.();
            releaseConnection = null;
            if (capabilityOwner) {
              const open = capabilityStreams.get(capabilityOwner);
              open?.delete(disconnect);
              if (open && open.size === 0) capabilityStreams.delete(capabilityOwner);
            }
          };
          // Headers first and flushed, or nothing downstream believes the
          // connection is live. content-length is meaningless here and
          // content-encoding would be a lie once we rewrite the bytes.
          res.writeHead(harness.statusCode ?? 200, {
            "content-type": "text/event-stream",
            ...PRIVATE_RESPONSE_HEADERS,
            "cache-control": "private, no-store, no-transform",
            connection: "keep-alive",
            // Nagle would hold a small frame back waiting for company. On a
            // stream whose frames are small and whose whole value is being
            // timely, that is exactly wrong.
            "x-accel-buffering": "no",
          });
          res.flushHeaders?.();
          res.socket?.setNoDelay(true);
          // The harness writes an SSE keepalive every 25 seconds. TCP
          // keepalive covers the other direction so a vanished phone cannot
          // leave the desktop indicator green indefinitely on a half-open
          // connection.
          res.socket?.setKeepAlive(true, 30_000);

          const scrubStream = createSseScrubber();
          harness.setEncoding("utf8");
          harness.on("data", (chunk: string) => {
            let rewritten: string;
            try {
              rewritten = scrubStream(chunk);
            } catch {
              // The buffer ceiling. Half an event cannot be forwarded safely,
              // so the stream ends here rather than growing without bound.
              release();
              harness.destroy();
              res.end();
              return;
            }
            if (!rewritten) return;
            // A phone on a slow link reads slower than the harness writes,
            // and the difference has to go somewhere. Ignoring what write()
            // returns puts it in this process's memory, unbounded, for as
            // long as the phone stays connected and behind. Pausing pushes it
            // back to the harness, which is where the backlog belongs.
            if (!res.write(rewritten)) harness.pause();
          });
          res.on("drain", () => harness.resume());
          harness.on("end", () => {
            release();
            res.end();
          });
          harness.on("error", () => {
            release();
            res.destroy();
          });
          // A device that hangs up must take the upstream connection with
          // it, or the harness accumulates readers nobody is listening to.
          res.on("close", () => {
            release();
            harness.destroy();
          });
          return;
        }

        const encoding = String(harness.headers["content-encoding"] ?? "")
          .trim()
          .toLowerCase();
        if (
          isMessageFileDownload(method, path)
          || !isJson(String(contentType ?? ""))
          || (encoding && encoding !== "identity")
        ) {
          // images and anything else: byte-for-byte, no parsing.
          //
          // Encoded bodies come through here too. Scrubbing one would mean
          // decompressing it, and the alternative the buffering branch would
          // otherwise reach — decode as UTF-8, re-serialise, drop the
          // content-encoding header — corrupts it silently. `forwardHeaders`
          // never sends accept-encoding, so this is a guard rather than a
          // path: if it ever fires, the body passes through unscrubbed and
          // intact rather than scrubbed and broken.
          res.writeHead(harness.statusCode ?? 200, privateHeaders(harness.headers));
          // `pipe` does not carry a failure from source to destination. An
          // upstream that dies part-way through an image would otherwise
          // leave the phone holding an open connection and a content-length
          // that will never be satisfied — it waits for the rest forever,
          // which reads as a frozen app rather than as a failed request.
          harness.on("error", () => res.destroy());
          harness.pipe(res);
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        const hold = (chunk: Buffer) => {
          size += chunk.length;
          chunks.push(chunk);
          if (size <= (options.wholeJsonBodyBytes ?? WHOLE_JSON_BODY_BYTES)) return;
          harness.off("data", hold);
          harness.off("end", finish);
          // These two are rewritten or withheld whole, so neither can start before its end.
          if (browserRequest || viewers.rewritesJoin(path)) {
            harness.destroy();
            sendJson(res, 502, { error: "the response from Sagax was too large" });
            return;
          }
          streamScrubbedJson(harness, res, chunks);
        };
        harness.on("data", hold);
        harness.on("error", () => res.destroy());
        const finish = (): void => {
          const refusal = browserRefusal();
          if (refusal) return sendJson(res, refusal.status, { error: refusal.error });
          const body = Buffer.concat(chunks).toString("utf8");

          // A body that does not parse was never JSON (or an empty 204):
          // forward it verbatim.
          let parsed: unknown;
          try {
            parsed = JSON.parse(body);
          } catch {
            forward(body, harness.headers, harness.statusCode ?? 200);
            return;
          }

          // A body that parses but will not scrub must not fall back to raw:
          // scrub keeps the resume cursors off the wire, and it recurses, so
          // deep nesting throws RangeError where JSON.parse does not.
          let text: string;
          try {
            parsed = viewers.rewriteJoinResponse(
              path,
              parsed,
              device?.id,
              target.searchParams.get("controlLeaseId"),
            );
            text = JSON.stringify(scrub(parsed));
          } catch {
            sendJson(res, 502, { error: "the response could not be prepared for this device" });
            return;
          }
          forward(text, harness.headers, harness.statusCode ?? 200);
        };
        harness.on("end", finish);

        /** The body was re-serialised, so the harness's framing headers are
         * dropped: Node's parser rejects transfer-encoding alongside
         * content-length. */
        function forward(text: string, upstreamHeaders: IncomingMessage["headers"], status: number): void {
          const headers = { ...upstreamHeaders };
          delete headers["content-length"];
          delete headers["content-encoding"];
          delete headers["transfer-encoding"];
          const reply = privateHeaders(headers);
          if (sendTunnelJson(res, status, reply, text)) return;
          res.writeHead(status, { ...reply, "content-length": Buffer.byteLength(text) });
          res.end(text);
        }
      },
    );

    // A phone can go away at any point: before the harness has answered,
    // while its own request body is still going up, or partway through a
    // large response. Every one of those leaves the harness producing for
    // nobody unless the upstream goes with it. Guarded on `writableEnded` so
    // an ordinary finished response does not tear down a keep-alive socket
    // on its way out.
    res.on("close", () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.on("error", () => upstream.destroy());

    // `http.request` has no deadline of its own for the headers phase: a
    // harness that accepts the connection and then says nothing holds the
    // device's request open until one side gives up, which neither does.
    let timedOut = false;
    const headersTimeoutMs = proxyHeadersTimeoutMs(req.url ?? "", options.headersTimeoutMs);
    const headersDeadline = setTimeout(() => {
      timedOut = true;
      upstream.destroy(new Error("the harness sent no response headers"));
    }, headersTimeoutMs);
    headersDeadline.unref?.();

    upstream.on("error", (error) => {
      clearTimeout(headersDeadline);
      // Headers already went out — a stream, or a piped body — or the
      // response is finished and this is a socket dying afterwards. There is
      // no status code left to send in either case, and writeHead here throws
      // ERR_HTTP_HEADERS_SENT out of an event handler with nothing to catch
      // it, taking the whole sidecar down over one dead connection. Dropping
      // the socket is the only honest signal, and one a client recovers from.
      if (res.headersSent || res.writableEnded) {
        res.destroy();
        return;
      }
      // A restart: 503 so the phone shows Reconnecting and retries with its
      // cursor, never a hard error toast for a sub-30 s outage.
      if (!timedOut && isHarnessRestartError(error)) {
        sendJson(res, 503, { error: "Sagax is restarting. Reconnecting…" });
        return;
      }
      sendJson(
        res,
        timedOut ? 504 : 502,
        timedOut
          ? { error: "Sagax did not respond" }
          : { error: "Sagax is not running on this computer" },
      );
    });
    req.pipe(upstream);
  };

  handle.upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (req.headers.origin) {
      socket.destroy();
      return;
    }
    const token = bearerToken(req.headers.authorization);
    const device = options.authenticate(token);
    const path = (req.url ?? "/").split("?")[0];
    if (isSandboxViewerAccess("GET", path)) {
      if (!device) {
        socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        return;
      }
      // The stream is held under its device so that revoking the device, or
      // its cloud desktop access, closes it (disconnectDevice below).
      if (!device.cloudDesktopAccess || !device.id) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      const viewerOwner = device.id;
      const mutationToken = options.mutationToken?.();
      if (options.mutationToken && !mutationToken) {
        socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        return;
      }
      if (req.method !== "GET" || String(req.headers.upgrade ?? "").toLowerCase() !== "websocket") {
        socket.destroy();
        return;
      }
      const headers: Record<string, string> = {
        connection: "Upgrade",
        upgrade: "websocket",
        ...companionIdentityHeaders(device.id, mutationToken ?? undefined),
      };
      for (const name of ["sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const upstream = httpRequest({
        hostname: "127.0.0.1",
        port: options.harnessPort,
        path: req.url,
        method: "GET",
        headers,
      });
      upstream.setTimeout(30_000, () => upstream.destroy(new Error("sandbox viewer upgrade timed out")));
      let remoteSocket: Duplex | null = null;
      const closeViewer = () => {
        socket.destroy();
        upstream.destroy();
        remoteSocket?.destroy();
      };
      const open = capabilityStreams.get(viewerOwner) ?? new Set<() => void>();
      open.add(closeViewer);
      capabilityStreams.set(viewerOwner, open);
      socket.once("close", () => {
        const held = capabilityStreams.get(viewerOwner);
        held?.delete(closeViewer);
        if (held && held.size === 0) capabilityStreams.delete(viewerOwner);
        remoteSocket?.destroy();
      });
      upstream.once("upgrade", (response, remote, remoteHead) => {
        upstream.setTimeout(0);
        remote.setTimeout(0);
        remoteSocket = remote;
        if (socket.destroyed) {
          remote.destroy();
          return;
        }
        const out: string[] = [];
        for (const name of ["upgrade", "connection", "sec-websocket-accept", "sec-websocket-protocol", "sec-websocket-extensions"]) {
          const value = response.headers[name];
          if (typeof value === "string") out.push(`${name}: ${value}`);
        }
        socket.write(
          `HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? "Switching Protocols"}\r\n`
            + `${out.join("\r\n")}\r\n\r\n`,
        );
        if (head.length) remote.write(head);
        if (remoteHead.length) socket.write(remoteHead);
        attachRelayErrorHandlers(socket, remote);
        socket.pipe(remote).pipe(socket);
      });
      upstream.once("response", (response) => {
        response.resume();
        socket.destroy();
      });
      upstream.once("error", () => socket.destroy());
      socket.once("close", () => upstream.destroy());
      upstream.end();
      return;
    }
    viewers.handleUpgrade(req, socket, head, device);
  };
  handle.disconnectDevice = (deviceId: string): void => {
    viewers.closeDevice(deviceId);
    // Revoking a capability has to reach the streams it already granted:
    // a signed-in browser's live view and a sandbox viewer alike. `connected`
    // only ever tracks /api/events.
    const open = capabilityStreams.get(deviceId);
    if (!open) return;
    capabilityStreams.delete(deviceId);
    for (const close of open) close();
  };
  // Upgraded WebSockets are not ordinary HTTP connections: closeAllConnections
  // alone can leave them open and block companion.close() forever.
  handle.closeAllRelays = (): void => {
    viewers.closeAll();
    for (const open of capabilityStreams.values()) {
      for (const close of open) close();
    }
    capabilityStreams.clear();
  };
  return handle;
}
