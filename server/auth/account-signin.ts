// Sign in with your email on a hosted server. The emailed code comes from the
// Sagax control plane (the account service the desktop companion and
// `openmausbot login` already use), and this server decides who is welcome
// with an allow-list its owner controls. The result is an ordinary local
// session, the same thing a pairing code produces, so every gate applies.
//
// Why through the control plane rather than a mail provider per server: a
// self-hoster then needs no email credentials at all; the code arrives from
// the control plane in SAGAX_CONTROL_PLANE_URL (no hosted default in Sagax).
// The exchange happens server-side, so a browser
// only ever talks to this server, and a server with an empty allow-list does
// not expose the routes.
import { resolveCompanionControlPlaneURL } from "../../electron/companion-account-service.mjs";
import { ControlPlaneError, createControlPlaneClient, normalizeAccountEmail, type ControlPlaneClient } from "../../electron/control-plane-client.mjs";
import type { EmailOtpStore } from "../mail/email-otp.ts";
import type { Mailer } from "../mail/mailer.ts";
import type { Scope } from "./sessions.ts";

/** Who may sign in. `a@b.com` is that address; `@b.com` is everyone at b.com. */
export interface SignInAllowList {
  admins: string[];
  members: string[];
}

export const ADMIN_EMAILS_ENV = "SAGAX_SIGNIN_EMAILS";
export const MEMBER_EMAILS_ENV = "SAGAX_SIGNIN_MEMBER_EMAILS";

/** Commas, spaces or newlines between entries; case does not matter. */
export function parseAllowList(value: string | undefined | null): string[] {
  return (value ?? "")
    .split(/[,\s]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

const SIGN_IN_ENV = { admins: ADMIN_EMAILS_ENV, members: MEMBER_EMAILS_ENV } as const;

export function signInFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<SignInAllowList> {
  const lists: Partial<SignInAllowList> = {};
  for (const role of ["admins", "members"] as const) {
    const entries = parseAllowList(env[SIGN_IN_ENV[role]]);
    if (entries.length) lists[role] = entries;
  }
  return lists;
}

/** Check both lists before saving any fields. An echoed environment list is a no-op. */
export function editableSignInLists(asked: Partial<SignInAllowList>, env: NodeJS.ProcessEnv = process.env):
  { lists: Partial<SignInAllowList> } | { variable: string } {
  const pinned = signInFromEnv(env);
  const lists = { ...asked };
  for (const role of ["admins", "members"] as const) {
    const fixed = pinned[role];
    const requested = asked[role];
    if (!fixed || !requested) continue;
    const current = new Set(fixed);
    const next = new Set(parseAllowList(requested.join(",")));
    if (current.size !== next.size || [...next].some((entry) => !current.has(entry))) return { variable: SIGN_IN_ENV[role] };
    delete lists[role];
  }
  return { lists };
}

export function allowedScopes(rawEmail: string, list: SignInAllowList): Scope[] | null {
  const email = rawEmail.trim().toLowerCase();
  if (!email.includes("@")) return null;
  const matches = (entry: string) => (entry.startsWith("@") ? email.endsWith(entry) && email.length > entry.length : entry === email);
  if (list.admins.some(matches)) return ["admin", "client"];
  if (list.members.some(matches)) return ["client"];
  return null;
}

export function signInEnabled(list: SignInAllowList): boolean {
  return list.admins.length + list.members.length > 0;
}

export type SignInFailure = { ok: false; status: number; error: string };

export interface EmailSignIn {
  enabled(): boolean;
  /** `source` is the caller's rate-limiting bucket (an IP or similar);
   * "unknown" when the caller has none to offer. */
  start(email: string, source?: string): Promise<{ ok: true } | SignInFailure>;
  verify(email: string, code: string): Promise<{ ok: true; email: string; userId: string; scopes: Scope[] } | SignInFailure>;
}

const NOT_WELCOME: SignInFailure = { ok: false, status: 403, error: "this email is not on this server's sign-in list; ask the server's owner to add it" };

export function createEmailSignIn(options: {
  allow: SignInAllowList | (() => SignInAllowList);
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  client?: ControlPlaneClient;
}): EmailSignIn {
  const env = options.env ?? process.env;
  const allow = () => (typeof options.allow === "function" ? options.allow() : options.allow);
  let client: ControlPlaneClient | null = options.client ?? null;
  const controlPlane = (): ControlPlaneClient => {
    if (client) return client;
    const url = resolveCompanionControlPlaneURL({ isPackaged: true, environment: env });
    if (!url) throw new Error("Set SAGAX_CONTROL_PLANE_URL to your control plane's https address (Sagax has no hosted default)");
    client = createControlPlaneClient({ baseURL: url, fetchImpl: options.fetchImpl });
    return client;
  };
  return {
    enabled: () => signInEnabled(allow()),
    async start(rawEmail) {
      const email = normalizeAccountEmail(rawEmail);
      if (!email) return { ok: false, status: 400, error: "enter a valid email address" };
      if (!allowedScopes(email, allow())) return NOT_WELCOME;
      try {
        await controlPlane().requestOTP(email);
      } catch (error) {
        return unavailable(error);
      }
      return { ok: true };
    },
    async verify(rawEmail, code) {
      const email = normalizeAccountEmail(rawEmail);
      if (!email || !allowedScopes(email, allow())) return NOT_WELCOME;
      let verified: { accountToken: string; user: { id: string; email: string } };
      try {
        verified = await controlPlane().verifyOTP(email, code);
      } catch (error) {
        // The client refuses a malformed code before any request (status 0);
        // the control plane's own "invalid_otp" is a wrong or expired code.
        if (error instanceof ControlPlaneError && error.code === "invalid_otp" && !error.status) {
          return { ok: false, status: 400, error: "enter the 8-digit code from the email" };
        }
        if (error instanceof ControlPlaneError && error.status === 429) {
          return { ok: false, status: 429, error: "too many attempts; wait a minute and request a new code" };
        }
        if (error instanceof ControlPlaneError && (error.status === 400 || error.status === 401 || error.status === 403)) {
          return { ok: false, status: 401, error: "that code is wrong or has expired; request a new one" };
        }
        return unavailable(error);
      }
      // The account session on the control plane has done its job.
      void controlPlane()
        .signOut(verified.accountToken)
        .catch(() => undefined);
      const scopes = allowedScopes(verified.user.email, allow());
      if (!scopes) return NOT_WELCOME;
      return { ok: true, email: verified.user.email, userId: verified.user.id, scopes };
    },
  };
}

// Sign in with your email on a server that emails the code itself (no
// outside account service): the code comes from `EmailOtpStore` and is sent
// through whatever `Mailer` this server has configured (server/mail/mailer.ts,
// server/mail/mail-config.ts). Same allow-list, same session outcome as
// `createEmailSignIn` above; only the source of the code and the mail
// differs, which is why both share `EmailSignIn`.
export function createServerEmailSignIn(options: {
  allow: SignInAllowList | (() => SignInAllowList);
  otp: EmailOtpStore;
  mailer: () => Mailer | null;
  source?: () => string;
  appName?: string;
  publicUrl?: () => string | null;
}): EmailSignIn {
  const allow = () => (typeof options.allow === "function" ? options.allow() : options.allow);
  const appName = options.appName ?? "Sagax";
  return {
    enabled: () => signInEnabled(allow()) && options.mailer() !== null,
    async start(rawEmail, source) {
      const email = rawEmail.trim().toLowerCase();
      if (!email.includes("@")) return { ok: false, status: 400, error: "enter a valid email address" };
      if (!allowedScopes(email, allow())) return NOT_WELCOME;
      const mailer = options.mailer();
      if (!mailer) return { ok: false, status: 502, error: "email sign-in is not set up on this server; use a pairing code" };
      const issued = options.otp.issue(email, source ?? options.source?.() ?? "unknown");
      if (!issued.ok) return issued;
      const url = options.publicUrl?.();
      const text = `Your code is ${issued.code}. It expires in 10 minutes.${url ? ` Sign in at ${url}/pair.` : ""}`;
      try {
        await mailer.send({ to: email, subject: `Your ${appName} sign-in code`, text });
      } catch (error) {
        // The code was minted but never delivered: void it so it cannot be
        // found by an attacker who happens to guess it. The provider detail
        // (never the code) is logged server-side only: this route is public
        // and unauthenticated, so the response stays generic.
        options.otp.revoke(email);
        const detail = error instanceof Error ? error.message : String(error);
        console.warn(`sign-in email to ${email} could not be sent: ${detail}`);
        return { ok: false, status: 502, error: "the sign-in email could not be sent; try again in a moment" };
      }
      return { ok: true };
    },
    async verify(rawEmail, code) {
      const email = rawEmail.trim().toLowerCase();
      const scopes = allowedScopes(email, allow());
      if (!scopes) return NOT_WELCOME;
      const verified = options.otp.verify(email, code);
      if (!verified.ok) return verified;
      // No outside account service, so there is no separate account user id.
      return { ok: true, email, userId: "", scopes };
    },
  };
}

function unavailable(error: unknown): SignInFailure {
  const detail = error instanceof ControlPlaneError ? `${error.code}${error.status ? ` (${error.status})` : ""}` : error instanceof Error ? error.message : String(error);
  return { ok: false, status: 502, error: `the sign-in service could not be reached (${detail}); try again in a moment` };
}
