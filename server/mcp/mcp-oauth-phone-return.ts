export type CallbackResult =
  | { ok: true; name: string; account?: string; returnTo?: string }
  | { ok: false; name?: string; account?: string; error: string; returnTo?: string };

/** The app return addresses a sign-in may end on: the phone's custom scheme
 * by default, plus any listed in SAGAX_PHONE_OAUTH_RETURNS (comma separated,
 * custom schemes or https universal links), compared exactly. */
export function phoneOAuthReturns(env: NodeJS.ProcessEnv = process.env): string[] {
  const extra = (env.SAGAX_PHONE_OAUTH_RETURNS ?? "").split(",").map((value) => value.trim()).filter((value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && !url.hash && (url.protocol === "https:" || /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !["http:", "javascript:", "vbscript:", "data:", "file:", "blob:"].includes(url.protocol));
    } catch { return false; }
  });
  return ["sagax://oauth-done", ...extra];
}

/** Where the phone's sheet is sent when the sign-in ends: the return
 * address with `status` (ok or error), `server` and, on error, `error` (a
 * short message; never a code or token). */
export function phoneReturnLocation(result: CallbackResult): string | null {
  if (!result.returnTo) return null;
  const url = new URL(result.returnTo);
  url.searchParams.set("status", result.ok ? "ok" : "error");
  if (result.name) url.searchParams.set("server", result.name);
  if (!result.ok) url.searchParams.set("error", result.error.slice(0, 200));
  return url.toString();
}
