// Routes Perspicax calls on this server with the link token (2026-10-11).
//
//   POST /api/org/link/directory-refresh   Bearer <link token>
//
// The directory (server/perspicax/perspicax-link.ts) is re-read every
// SAGAX_PERSPICAX_DIRECTORY_SECONDS (300 by default), so a rights change in
// Perspicax (a permission set, `sagax_bots`, a team, a
// profile) reached Sagax up to five minutes later. Perspicax calls this
// route after such a change and the directory is fetched now.
//
// Rules:
//   - the only credential is the link token this server reads from
//     SAGAX_PERSPICAX_LINK_FILE (`Authorization: Bearer <token>`), compared in
//     constant time; a session cookie, loopback trust or a console assertion
//     never opens it. 401 `{error: "unauthorized"}` whatever was wrong;
//   - failed authentications are counted per socket address (never a
//     forwarded header): 10 in 60 s and that source gets 429 with
//     Retry-After until the window passes, even with a good token;
//   - accepted calls are coalesced: at most one fetch starts every
//     DIRECTORY_REFRESH_MIN_INTERVAL_MS; a call while a fetch runs, or too
//     soon after one started, schedules exactly one more fetch after it, so
//     a change made while a fetch was in flight is never missed;
//   - accepted calls are capped too (DIRECTORY_REFRESH_MAX_PER_MINUTE per
//     minute, 429 beyond), and the body is never read;
//   - the answer is 202 `{ok: true, refresh: "started" | "queued"}`: the
//     fetch runs after the answer, and its outcome shows in the server log
//     and in GET /api/org/admin/overview like a poll's;
//   - a solo server, or an organization server without a link file, answers
//     404 `{error: "not_found"}`.
//
//   POST /api/org/link/grok-sign-in        Bearer <link token>
//
// #4192: the organization's voice service opens a live call on the Grok
// subscription of the person who owns the line. Perspicax names that person
// and this server answers the current access value of THEIR Grok sign-in
// (the engine's auth file in their own login folder), renewed first through
// the engine's own path when it expires within GROK_LIVE_FRESH_MS
// (server/engines/principal-engine-logins.ts grokLiveAccess). The reverse of
// how a person's model key travels (perspicax-link.ts resolveProviderKey:
// link token, `{sub, provider}`, 404 no key, 409 inactive).
//
//   - same caller check as above: the link token only, the same failure
//     limiter; no accepted-call cap (the answer is per person, per call);
//   - request: JSON `{"sub": "<Perspicax user id>"}` (at most
//     GROK_SIGN_IN_BODY_MAX bytes); anything else is 400
//     `{error: "invalid_request"}`;
//   - the person is the one `sub` names, of this organization (its issuer),
//     known here, active in the directory and not turned off; only their own
//     sign-in is ever read, never another person's;
//   - 200 `{provider: "xai", access_token, expires_at}` (`expires_at` RFC 3339,
//     or null when neither the file nor the value says);
//   - 404 `{error: "unknown_person"}`: no such person here;
//     409 `{error: "user_inactive"}`: turned off, or not active in the
//     directory; 404 `{error: "no_sign_in"}`: no Grok sign-in here;
//     409 `{error: "sign_in_refused"}`: the provider refused it and the
//     engine could not renew it;
//   - the value is never logged, stored or cached here: the log line says the
//     outcome code only. `cache-control: no-store` on every answer.
//
// The same route, asked with `"voice_keys": true` (the owner's decision of
// 2026-11-19): a phone line speaks on the credentials the app's own voice
// would use for the person who owns the line, in the app's order and with
// the app's rights. The answer is then what `resolveVoiceKeys`
// (server/voice/voice-mode.ts) gives for that person, the function behind
// every voice route of the app: their connected Grok account, their own
// voice key, their own xAI key in Perspicax, then the organization's Grok
// account and the organization's xAI key when they were given to them. One
// order, written once, here.
//
//   - request: JSON `{"sub": "<Perspicax user id>", "voice_keys": true}`;
//     the same caller check, the same person rules (404 `unknown_person`,
//     409 `user_inactive`);
//   - 200 `{provider: "xai", voice_keys: [{source, auth, key}]}`, in the
//     order to try them: `source` as the app names it (`grok-account`,
//     `voice-key`, `perspicax-key`, `org-account`, `org-key`, `server`),
//     `auth` how it is presented to xAI (`grok-account`: the xAI API root
//     and its CLI token header, for the person's account and the
//     organization's; `api-key`: api.x.ai);
//   - when another provider also serves, the same answer adds `providers`:
//     `[{provider, voice_keys: [{source, auth, key?}]}]`, the xAI entry
//     matching `voice_keys` and each other provider from the app's own
//     per-provider chain, for the people that chain serves in the app. An
//     older console ignores the field. A computer and a declared server are
//     named without a key: this server reaches them itself. The chains are
//     awaited for a bounded time only; past it the answer is the xAI list
//     alone. The legacy `voice_keys` stay xAI only;
//   - when a call of that person can be taken here (the xAI list serves
//     them, or one of those other providers is one this server reaches
//     itself: the person's computer, a declared speech server), the answer
//     also carries `bridge`: `{path, ticket, expires_in}`, a short ticket that
//     opens `GET /api/org/link/call-voice` (a WebSocket) for a call of that
//     person with one of their bots (server/voice/phone-call-voice.ts). An
//     older console ignores it;
//   - no key serves that person: 200 with an empty `voice_keys` and `cause`,
//     the app's own refusal cause (`no_credentials`,
//     `server_engine_not_allowed`, `payer_disabled`, `perspicax_unreachable`);
//   - 503 `{error: "voice_keys_unavailable"}` when the keys could not be
//     resolved: the caller falls back on its own;
//   - only that person's keys, never another person's; no value is logged,
//     stored or cached: the log line names the sources only;
//   - without the field the route answers the sign-in alone, as before (an
//     older Perspicax).
//
// The same route, asked with `"org_account"` and no `sub` (#5200): the
// organization's own Grok account (server/voice/org-grok-account.ts), the
// sign-in of the person the organization named in Perspicax, a team's
// account or a personal one. In a
// person's `voice_keys` it already comes at its place, as `org-account`
// (`auth: "grok-account"`); this request is for what names no person:
//
//   - `{"org_account": true}`: the voice service's own use (its probe, a
//     call no line owns). 200 `{provider: "xai", access_token, expires_at}`,
//     renewed first like a person's;
//   - `{"org_account": "test"}`: the console's test. 200 `{provider: "xai",
//     state, account_kind?, expires_at?}`, `state` `ok` or one of the codes
//     below: the value is never answered, only whether it serves, and what
//     the account is when it does (`account_kind`: `team`, `personal` or
//     `unknown`, an information for the screen). With a `sub`, the
//     same judgment of a person about to be named, before Perspicax names
//     them (a test never answers a value, so it may name a person);
//   - 404 `{error}` for `no_org_account` (none named), `unknown_person`,
//     `no_sign_in`; 409 `{error}` for `user_inactive`, `sign_in_refused`;
//   - the same caller check; nothing logged but the outcome code; a server
//     without the account answers 400 `invalid_request` (no `sub`).
import type { IncomingMessage, ServerResponse } from "node:http";

import { AuthFailureLimiter } from "../triggers/webhook-ingress.ts";
import { reportBackgroundError } from "../background-error.ts";
import { readBody } from "../harness/http.ts";
import type { GrokLiveAccess } from "../engines/principal-engine-logins.ts";
import type { OrgGrokAccess } from "../voice/org-grok-account.ts";
import { CALL_VOICE_PATH, candidateProvider, voiceKeyAuth, type VoiceKeys } from "../voice/voice-keys.ts";
import type { PhoneVoiceChain } from "../voice/voice-provider-routing.ts";

export const ORG_LINK_PREFIX = "/api/org/link/";
/** The longest a phone line's keys wait on the other providers' chains: well
 * under the wait of the service that asks, so the xAI list always arrives. */
export const VOICE_CHAINS_WAIT_MS = 2_500;
export const DIRECTORY_REFRESH_PATH = "/api/org/link/directory-refresh";
/** #4192: a person's Grok sign-in for one live call. */
export const GROK_SIGN_IN_PATH = "/api/org/link/grok-sign-in";
export const GROK_SIGN_IN_BODY_MAX = 2 * 1024;
/** Two fetches never start closer than this. */
export const DIRECTORY_REFRESH_MIN_INTERVAL_MS = 2_000;
/** Accepted calls per rolling minute before 429. */
export const DIRECTORY_REFRESH_MAX_PER_MINUTE = 60;
const MAX_TOKEN_CHARS = 1_024;

export type DirectoryRefreshOutcome = "started" | "queued";

/** Single flight plus one trailing fetch, spaced by a minimum interval. */
export class DirectoryRefreshScheduler {
  private readonly run: () => Promise<unknown>;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private running = false;
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastStart = Number.NEGATIVE_INFINITY;
  private idle: Promise<void> = Promise.resolve();
  private settle: (() => void) | null = null;

  // No parameter properties: the server runs under node's strip-only type mode.
  constructor(run: () => Promise<unknown>, minIntervalMs = DIRECTORY_REFRESH_MIN_INTERVAL_MS, now: () => number = Date.now) {
    this.run = run;
    this.minIntervalMs = minIntervalMs;
    this.now = now;
  }

  /** Ask for a fetch: now when nothing ran in the interval, else once after
   * the current one (or the interval) ends. */
  request(): DirectoryRefreshOutcome {
    if (this.running || this.timer) {
      this.pending = true;
      return "queued";
    }
    const wait = this.lastStart + this.minIntervalMs - this.now();
    if (wait > 0) {
      this.arm(wait);
      return "queued";
    }
    this.fire();
    return "started";
  }

  /** Resolves once no fetch is running or scheduled (tests). */
  whenIdle(): Promise<void> {
    return this.idle;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = false;
    this.release();
  }

  private busy(): void {
    if (this.settle) return;
    this.idle = new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  private release(): void {
    if (this.running || this.timer || this.pending) return;
    const settle = this.settle;
    this.settle = null;
    settle?.();
  }

  private arm(wait: number): void {
    this.busy();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pending = false;
      this.fire();
    }, wait);
    this.timer.unref?.();
  }

  private fire(): void {
    this.busy();
    this.running = true;
    this.lastStart = this.now();
    void Promise.resolve()
      .then(() => this.run())
      .catch(() => {
        /* the directory keeps its last good data and logs its own failure */
      })
      .finally(() => {
        this.running = false;
        if (this.pending) {
          this.pending = false;
          const wait = this.lastStart + this.minIntervalMs - this.now();
          if (wait > 0) this.arm(wait);
          else this.fire();
          return;
        }
        this.release();
      }).catch(reportBackgroundError);
  }
}

export interface OrgLinkRoutesOptions {
  /** Whether this is an organization server with a link file. */
  linked: () => boolean;
  /** Whether the presented token is the link token now (re-reading the link
   * file when it does not match the cached one: a rotation). */
  linkTokenMatches: (token: string) => boolean;
  scheduler: Pick<DirectoryRefreshScheduler, "request">;
  /** #4192: the person a Perspicax user id names on this server, or null
   * when unknown here. `active`: not turned off, and active in the
   * directory. */
  person?: (sub: string) => { principalId: string; active: boolean } | null;
  /** #4192: that person's own Grok sign-in for a live call. */
  grokSignIn?: (principalId: string) => Promise<GrokLiveAccess>;
  /** The xAI credentials the app's own voice would use for that person, in
   * its order (server/voice/voice-mode.ts resolveVoiceKeys), for a phone line
   * they own. Absent: the route answers the sign-in alone. */
  voiceKeys?: (principalId: string) => Promise<VoiceKeys>;
  /** The other providers' speech chains for that same resolution
   * (phoneVoiceChains). Absent, a failure, or no answer within
   * `voiceChainsWaitMs`: the answer stays the xAI list alone, which an
   * older console already understands. Who is served is that function's
   * rule (the app's own), never a second one here. */
  voiceChains?: (principalId: string, resolved: VoiceKeys) => Promise<PhoneVoiceChain[]>;
  /** The longest the answer waits on `voiceChains` (VOICE_CHAINS_WAIT_MS). */
  voiceChainsWaitMs?: number;
  /** The audio bridge of a call of the person with their bot
   * (server/voice/phone-call-voice.ts): `offer` adds a ticket to the voice
   * keys of every person who can act here (the socket decides what a call
   * speaks with, from its bot's settings), and `open` takes the socket that
   * presents it. Absent: no bridge is offered. */
  callVoice?: {
    offer(principalId: string): { path: string; ticket: string; expires_in: number } | undefined;
    open(req: IncomingMessage, res: ServerResponse, ticket: string): Promise<boolean>;
  };
  /** #5200: the organization's own Grok account for one live use, or why
   * there is none. Absent: the route knows persons only. */
  orgAccount?: (candidate?: string) => Promise<OrgGrokAccess>;
  limiter?: AuthFailureLimiter;
  now?: () => number;
  log?: (line: string) => void;
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): true {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
  return true;
}

function bearer(req: IncomingMessage): string {
  const raw = req.headers.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  const match = (value ?? "").match(/^Bearer\s+(\S+)\s*$/i);
  const token = match?.[1] ?? "";
  return token.length <= MAX_TOKEN_CHARS ? token : "";
}

/** A Perspicax user id as the directory carries it: printable, one line. */
const SUB = /^[\x21-\x7e]{1,255}$/;

/** The handler: true when it answered the request. */
export function createOrgLinkRoutes(options: OrgLinkRoutesOptions) {
  const limiter = options.limiter ?? new AuthFailureLimiter();
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.log(line));
  let accepted: number[] = [];
  /** The person's voice keys as the app would try them: sources in the log,
   * values in the answer only. */
  const voiceKeys = async (res: ServerResponse, principalId: string): Promise<true> => {
    let resolved: VoiceKeys;
    try {
      resolved = await options.voiceKeys!(principalId);
    } catch {
      log("org link: voice keys for a phone line (failed)");
      return send(res, 503, { error: "voice_keys_unavailable" });
    }
    // `voice_keys` stays the xAI chain an older console already reads.
    // Another provider's key is never one of those credentials.
    const keys = resolved.ok ? resolved.keys.filter((candidate) => candidateProvider(candidate) === "xai") : [];
    const cause = resolved.ok ? "no_credentials" : resolved.cause;
    const voice_keys = keys.map((candidate) => ({ source: candidate.source, auth: voiceKeyAuth(candidate), key: candidate.key }));
    let providers: PhoneVoiceChain[] | undefined;
    if (options.voiceChains) {
      // The xAI list never waits on another provider: past the wait, or on
      // a failure, the answer is that list alone.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), options.voiceChainsWaitMs ?? VOICE_CHAINS_WAIT_MS); });
      try {
        const asked = options.voiceChains(principalId, resolved);
        asked.catch(() => {});
        const chains = await Promise.race([asked, late]);
        if (chains === "late") log("org link: voice keys for a phone line (other providers slow)");
        else {
          const others = chains.filter((chain) => chain.provider !== "xai" && chain.voice_keys.length > 0);
          if (others.length) providers = [...(voice_keys.length ? [{ provider: "xai", voice_keys }] : []), ...others];
        }
      } catch {
        log("org link: voice keys for a phone line (other providers failed)");
      } finally {
        clearTimeout(timer);
      }
    }
    // The bridge is offered to every person who can act here: what a call
    // speaks with is decided at its socket, never from what answered above
    // (a chain that came late or a computer asleep must not hide it).
    const bridge = !resolved.ok && resolved.cause === "payer_disabled" ? undefined : options.callVoice?.offer(principalId);
    const named = keys.length ? keys.map((candidate) => candidate.source).join(", ") : `none: ${cause}`;
    const extra = providers?.filter((chain) => chain.provider !== "xai").map((chain) => `${chain.provider}: ${chain.voice_keys.map((entry) => entry.source).join(",")}`) ?? [];
    log(`org link: voice keys for a phone line (${[named, ...extra].join("; ")})`);
    return send(res, 200, {
      provider: "xai",
      voice_keys,
      ...(keys.length ? {} : { cause }),
      ...(providers ? { providers } : {}),
      ...(bridge ? { bridge } : {}),
    });
  };
  /** The organization's own Grok account: the value for the voice service,
   * or its state alone for a test. */
  const orgAccount = async (res: ServerResponse, test: boolean, candidate?: string): Promise<true> => {
    let access: OrgGrokAccess;
    try {
      access = await options.orgAccount!(candidate);
    } catch {
      access = { ok: false, error: "sign_in_refused" };
    }
    log(`org link: the organization's Grok account (${test ? "test: " : ""}${access.ok ? "ok" : access.error})`);
    const expires = access.ok && access.expiresAt !== null ? new Date(access.expiresAt).toISOString() : null;
    if (test) return send(res, 200, { provider: "xai", state: access.ok ? "ok" : access.error, ...(access.ok ? { account_kind: access.kind } : {}), ...(expires ? { expires_at: expires } : {}) });
    if (!access.ok) {
      const missing = access.error === "no_org_account" || access.error === "unknown_person" || access.error === "no_sign_in";
      return send(res, missing ? 404 : 409, { error: access.error });
    }
    return send(res, 200, { provider: "xai", access_token: access.accessToken, expires_at: expires });
  };
  const grokSignIn = async (req: IncomingMessage, res: ServerResponse): Promise<true> => {
    const body: unknown = await readBody(req, GROK_SIGN_IN_BODY_MAX).catch(() => null);
    const fields = body && typeof body === "object" && !Array.isArray(body) ? (body as { sub?: unknown; voice_keys?: unknown; org_account?: unknown }) : undefined;
    const sub = fields?.sub;
    if (options.orgAccount && fields?.org_account === "test" && (sub === undefined || (typeof sub === "string" && SUB.test(sub)))) return orgAccount(res, true, sub);
    if (options.orgAccount && fields?.org_account === true && sub === undefined) return orgAccount(res, false);
    if (typeof sub !== "string" || !SUB.test(sub)) return send(res, 400, { error: "invalid_request" });
    const person = options.person!(sub);
    if (!person) return send(res, 404, { error: "unknown_person" });
    if (!person.active) return send(res, 409, { error: "user_inactive" });
    if (fields?.voice_keys === true && options.voiceKeys) return voiceKeys(res, person.principalId);
    let access: GrokLiveAccess;
    try {
      access = await options.grokSignIn!(person.principalId);
    } catch {
      access = { ok: false, error: "sign_in_refused" };
    }
    log(`org link: Grok sign-in for a live call (${access.ok ? "ok" : access.error})`);
    if (!access.ok) return send(res, access.error === "no_sign_in" ? 404 : 409, { error: access.error });
    return send(res, 200, {
      provider: "xai",
      access_token: access.accessToken,
      expires_at: access.expiresAt === null ? null : new Date(access.expiresAt).toISOString(),
    });
  };
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (!url.pathname.startsWith(ORG_LINK_PREFIX)) return false;
    if (url.pathname === CALL_VOICE_PATH && options.callVoice && options.linked()) {
      // The socket of a call: its credential is the ticket the voice keys
      // answer gave for that person's line, never the link token itself.
      if (req.method !== "GET") return send(res, 405, { error: "method_not_allowed" }, { allow: "GET" });
      const from = req.socket.remoteAddress ?? "unknown";
      if (limiter.blocked(from)) return send(res, 429, { error: "rate_limited" }, { "retry-after": "60" });
      if (await options.callVoice.open(req, res, bearer(req))) return true;
      limiter.fail(from);
      return send(res, 401, { error: "unauthorized" });
    }
    const grok = url.pathname === GROK_SIGN_IN_PATH && Boolean(options.person && options.grokSignIn);
    if ((url.pathname !== DIRECTORY_REFRESH_PATH && !grok) || !options.linked()) return send(res, 404, { error: "not_found" });
    if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" }, { allow: "POST" });
    const source = req.socket.remoteAddress ?? "unknown";
    if (limiter.blocked(source)) return send(res, 429, { error: "rate_limited" }, { "retry-after": "60" });
    if (!options.linkTokenMatches(bearer(req))) {
      limiter.fail(source);
      return send(res, 401, { error: "unauthorized" });
    }
    if (grok) return grokSignIn(req, res);
    const cutoff = now() - 60_000;
    accepted = accepted.filter((at) => at > cutoff);
    if (accepted.length >= DIRECTORY_REFRESH_MAX_PER_MINUTE) return send(res, 429, { error: "rate_limited" }, { "retry-after": "60" });
    accepted.push(now());
    const refresh = options.scheduler.request();
    log(`perspicax directory: refresh asked by Perspicax (${refresh})`);
    return send(res, 202, { ok: true, refresh });
  };
}
