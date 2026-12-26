// One session as server/auth/sessions.ts keeps it on disk.
import { z } from "zod";
import { applicationGrantSchema } from "./application-access.ts";
import { remoteSessionGrantSchema } from "./remote-session-access.ts";

const scopeSchema = z.enum(["admin", "client"]);

export const sessionSchema = z.object({
  id: z.string().min(1),
  tokenHash: z.string().length(64),
  label: z.string().max(80),
  pairingName: z.string().max(80).optional(),
  scopes: z.array(scopeSchema).min(1),
  createdAt: z.number(),
  lastSeenAt: z.number(),
  expiresAt: z.number(),
  /** Set when the session came from an account sign-in rather than a code. */
  userId: z.string().max(256).optional(),
  email: z.string().max(320).optional(),
  /** Set only by the internal verified-portal issuance path, never by email or pairing input. */
  membershipAuthority: z.literal("portal").optional(),
  /** The person this session acts as (server/auth/principals.ts). */
  principalId: z.string().max(64).optional(),
  /** Set when the session came from an OpenID Connect sign-in
   * (server/auth/oidc-login.ts): the provider account and the role claim it
   * carried. Its membership is the provider's, not the email sign-in list. */
  idp: z.object({
    iss: z.string().max(2048),
    sub: z.string().max(255),
    role: z.string().max(40).optional(),
    /** The identity provider grant this session lives on
     * (server/auth/idp-session.ts): refreshed on use, revoked with the session. */
    grantRef: z.string().max(64).optional(),
  }).optional(),
  /** A browser sign-in (PairingCode `browser`): accepted only as its browser's cookie, never as a bearer token. */
  cookieOnly: z.literal(true).optional(),
  /** Whose OMB Cloud a browser sign-in signed in to (its PairingCode `owner`). */
  owner: z.string().max(254).optional(),
  /** A bot-act copy. Memory only: persist and load drop it, and renew never
   * extends it. A file that still contains one is ignored. */
  ephemeral: z.literal(true).optional(),
  /** When the person last proved themselves interactively for this session:
   * the verified, recent `auth_time` of an OpenID Connect sign-in
   * (2026-10-18; from `auth_time` since 2026-10-19). Never set by an email
   * code (a bot reading the mailbox can type it), a pairing code, an invite
   * link, a bot-act copy, an act-as session or a renewal: those prove a
   * credential, not the person at the keyboard. The "sign-in younger than 15 minutes" gates read this, never
   * `createdAt` (server/auth/recent-sign-in.ts). */
  authAt: z.number().optional(),
  /** #4940: an act-as session opened for the member API names who writes
   * through it, for the change history (server/history-writer.ts): the
   * person in the console, or an AI client by MCP with its client name.
   * Act-as sessions live in memory only. */
  writer: z.object({
    kind: z.enum(["person", "agent"]),
    via: z.enum(["console", "mcp"]),
    client: z.string().max(120).optional(),
  }).optional(),
  /** #9826: an application's credential, narrowed to this space and these
   * actions (server/auth/application-access.ts). It never stands for the
   * person: only the request gate accepts it. */
  application: applicationGrantSchema.optional(),
  /** #9646: opened by a one-time link, narrowed to this remote session
   * (server/auth/remote-session-access.ts). Like an application, only the
   * request gate accepts it. */
  remoteSession: remoteSessionGrantSchema.optional(),
});

export type SessionRecord = z.infer<typeof sessionSchema>;

/** The account a session signed in with. */
export type SessionAccount = Pick<SessionRecord, "userId" | "email" | "membershipAuthority" | "idp">;

/** What a credential made from a session keeps of its account, so it ends with
 * the person's account or sign-in: never the grant itself. */
export function accountOf(from: Readonly<SessionAccount> | undefined): SessionAccount {
  return {
    ...(from?.userId ? { userId: from.userId } : {}),
    ...(from?.email ? { email: from.email } : {}),
    ...(from?.membershipAuthority ? { membershipAuthority: from.membershipAuthority } : {}),
    ...(from?.idp ? { idp: { iss: from.idp.iss, sub: from.idp.sub } } : {}),
  };
}

/** What a pairing exchange redeems: a window of one kind never opens as another. */
export type ExchangeKind = "device" | "browser" | "remote";
export const exchangeKind = (of: { browser?: boolean; remoteSession?: unknown }): ExchangeKind => of.browser ? "browser" : of.remoteSession ? "remote" : "device";

/** A credential given less than its person has: an application or a remote
 * session link. Only the request gate accepts it, and no one else takes it
 * for the person's own session. */
export function isNarrowed(session: Pick<SessionRecord, "application" | "remoteSession">): boolean {
  return session.application !== undefined || session.remoteSession !== undefined;
}
