// Auth for the voice probe: a bearer token, a cookie file, or the probe bot's
// own token read from the login keychain with `security find-generic-password`.
// The value is never logged, printed or written into the JSON report.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export type ProbeAuth =
  | { kind: "bearer"; token: string }
  | { kind: "cookie"; header: string }
  | { kind: "none" };

/** A keychain item that holds the probe bot's bearer token. */
export interface KeychainRef {
  service: string;
  account: string;
}

/** Neutral default account, so a probe bot needs one flag at most. */
export const DEFAULT_KEYCHAIN_ACCOUNT = "sagax-voice-probe";

/** `<service>` or `<service>/<account>`; also accepts the `keychain:` prefix a
 * token value can carry (`--token keychain:<service>`). */
export function parseKeychainRef(value: string, defaultAccount = DEFAULT_KEYCHAIN_ACCOUNT): KeychainRef {
  const raw = value.trim().replace(/^keychain:/i, "");
  const split = raw.lastIndexOf("/");
  const service = (split > 0 ? raw.slice(0, split) : raw).trim();
  const account = (split > 0 ? raw.slice(split + 1) : "").trim() || defaultAccount;
  if (!service) throw new Error("keychain item has no service name: --keychain <service>[/<account>]");
  return { service, account };
}

/** Read one keychain item. `-w` prints only the password, on stdout, and the
 * secret is never an argument of the command (only the service and the account
 * are), so it can neither be echoed nor land in a message. */
export function keychainToken(ref: KeychainRef): string {
  const security = existsSync("/usr/bin/security") ? "/usr/bin/security" : "security";
  let raw: string;
  try {
    raw = execFileSync(security, ["find-generic-password", "-s", ref.service, "-a", ref.account, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
  } catch (error) {
    // Only what security said on stderr: a miss, a locked keychain, a refused
    // access. The secret never comes back on that channel.
    throw new Error(`keychain item not found: service=${ref.service} account=${ref.account}${securityHint(error)}`);
  }
  const token = raw.trim();
  if (!token) throw new Error(`keychain item is empty: service=${ref.service} account=${ref.account}`);
  return token;
}

function securityHint(error: unknown): string {
  const stderr = (error as { stderr?: unknown } | undefined)?.stderr;
  const line = typeof stderr === "string" ? (stderr.trim().split("\n")[0] ?? "") : "";
  return line ? ` (${line.slice(0, 160)})` : "";
}

/** Resolve auth from CLI / env. `tokenOrPath` may be a literal bearer value, a
 * path to a file that holds the token or a Cookie header line, or
 * `keychain:<service>[/<account>]`. A cookie file wins, then an explicit token,
 * then the keychain. Never print the resolved secret. */
export function resolveProbeAuth(input: {
  tokenOrPath?: string;
  cookieFile?: string;
  keychain?: string;
  keychainAccount?: string;
  env?: NodeJS.ProcessEnv;
  /** Keychain reader, injected in tests so no `security` call is needed. */
  readKeychain?: (ref: KeychainRef) => string;
}): ProbeAuth {
  const env = input.env ?? process.env;
  const cookieFile = input.cookieFile?.trim() || env.SAGAX_VOICE_PROBE_COOKIE_FILE?.trim();
  if (cookieFile) {
    if (!existsSync(cookieFile)) throw new Error(`cookie file not found: ${cookieFile}`);
    const raw = readFileSync(cookieFile, "utf8").trim();
    if (!raw) throw new Error(`cookie file is empty: ${cookieFile}`);
    const header = raw.toLowerCase().startsWith("cookie:") ? raw.slice(7).trim() : raw;
    return { kind: "cookie", header };
  }
  const fromArg = input.tokenOrPath?.trim();
  const fromEnv = env.SAGAX_VOICE_PROBE_TOKEN?.trim() || env.SAGAX_TOKEN?.trim();
  const value = fromArg || fromEnv;
  const valueIsKeychain = value ? /^keychain:/i.test(value) : false;
  if (value && !valueIsKeychain) {
    if (existsSync(value) && !value.includes("\n")) {
      const raw = readFileSync(value, "utf8").trim();
      if (!raw) throw new Error(`token file is empty: ${value}`);
      if (raw.includes("=") && !raw.startsWith("ey") && raw.length < 4_000) {
        const header = raw.toLowerCase().startsWith("cookie:") ? raw.slice(7).trim() : raw;
        return { kind: "cookie", header };
      }
      return { kind: "bearer", token: raw };
    }
    return { kind: "bearer", token: value };
  }
  const requested =
    (valueIsKeychain ? (value ?? "").replace(/^keychain:/i, "") : "") ||
    input.keychain?.trim() ||
    env.SAGAX_VOICE_PROBE_KEYCHAIN?.trim() ||
    "";
  if (!requested) return { kind: "none" };
  const account =
    input.keychainAccount?.trim() || env.SAGAX_VOICE_PROBE_KEYCHAIN_ACCOUNT?.trim() || DEFAULT_KEYCHAIN_ACCOUNT;
  const read = input.readKeychain ?? keychainToken;
  return { kind: "bearer", token: read(parseKeychainRef(requested, account)) };
}

export function authHeaders(auth: ProbeAuth, origin: string): Record<string, string> {
  const headers: Record<string, string> = { origin };
  if (auth.kind === "bearer") headers.Authorization = `Bearer ${auth.token}`;
  if (auth.kind === "cookie") headers.Cookie = auth.header;
  return headers;
}

/** True when the base looks like a remote hosted target that must
 * not be hit without a test credential. */
export function isRemoteBase(base: string): boolean {
  try {
    const host = new URL(base).hostname;
    if (host === "127.0.0.1" || host === "localhost" || host === "::1") return false;
    return true;
  } catch {
    return true;
  }
}
