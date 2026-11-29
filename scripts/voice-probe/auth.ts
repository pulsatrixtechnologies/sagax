// Auth for the voice probe: a bearer token or a cookie file path. The value
// is never logged or written into the JSON report.
import { existsSync, readFileSync } from "node:fs";

export type ProbeAuth =
  | { kind: "bearer"; token: string }
  | { kind: "cookie"; header: string }
  | { kind: "none" };

/** Resolve auth from CLI / env. `tokenOrPath` may be a literal bearer value
 * or a path to a file that holds the token or a Cookie header line. Never
 * print the resolved secret. */
export function resolveProbeAuth(input: {
  tokenOrPath?: string;
  cookieFile?: string;
  env?: NodeJS.ProcessEnv;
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
  if (!value) return { kind: "none" };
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
