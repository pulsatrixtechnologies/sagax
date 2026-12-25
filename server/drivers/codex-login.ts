// Codex keeps its own login in <CODEX_HOME>/auth.json unless config.toml moves it to the keyring
// (`cli_auth_credentials_store`, "file" by default in codex-cli 0.160.1).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execCli } from "../procs.ts";
import { codexHome } from "./codex-identity.ts";

type Env = Record<string, string | undefined>;

export function storedCodexLogin(env: Env): string | null {
  const home = codexHome(env);
  if (!home) return null;
  try { return readFileSync(join(home, "auth.json"), "utf8"); } catch { return null; }
}

/** codex-cli 0.160.1 says "Logged in using …" / "API key configured …", "Not logged in", or "Error checking login status: …". */
export function codexReportsLogin(said: string): boolean {
  return /^(?:logged in|api key configured)\b/im.test(said);
}

/** 0.160.1 says "Logged in using an API key - …", 0.165.0 "API key configured - …": a key, not a ChatGPT sign-in. */
const API_KEY_LOGIN = /^(?:api key configured|logged in using an api key)\b/im;

/** codex-cli's own sign-out, the one answer that says the login is gone. */
const SIGNED_OUT = /^not logged in\b/im;

export type CodexLoginStatus = "signed-in" | "signed-out" | "unknown";

/** `apiKey` is true for an API-key login, which `codex logout` as a ChatGPT sign-out cannot confirm. */
export function readCodexLogin(cli: string, env: Env): Promise<{ status: CodexLoginStatus; apiKey: boolean }> {
  return new Promise((resolve) => execCli(cli, ["login", "status"], { timeout: 8000, env }, (err, stdout, stderr) => {
    const said = `${stdout}\n${stderr ?? ""}`;
    const signedIn = !err && codexReportsLogin(said);
    resolve({
      // "Error checking login status: …" is a failed check, not a sign-out, so it
      // stays unknown like any other answer that is not the CLI's own words.
      status: signedIn ? "signed-in" : err && SIGNED_OUT.test(said) ? "signed-out" : "unknown",
      apiKey: signedIn && API_KEY_LOGIN.test(said),
    });
  }));
}

export async function codexLoginStatus(cli: string, env: Env): Promise<CodexLoginStatus> {
  return (await readCodexLogin(cli, env)).status;
}

/** Without a login Codex still runs a turn and fails only after a minute of reconnects. Codex's own
 * "not logged in" is the sign-out that stops a turn, and it outranks any stored file: a half-removed
 * login, a restored backup or a v1 file a keyring sign-in no longer reads must not answer signed in
 * (#9041). A check that fails to answer (a CLI that is missing or timed out, an "Error checking login
 * status") falls back to the file, and a sign-in the CLI reads from elsewhere (a keyring,
 * SAGAX_CHATGPT_TOKEN) is remembered by the stored file's content so later turns skip the check while
 * that file stands. */
export function codexLoginCheck(cli: string): (env: Env) => Promise<"missing" | "present"> {
  let remembered: string | null | undefined;
  return async (env) => {
    const stored = storedCodexLogin(env);
    if (stored !== null && stored === remembered) return "present";
    const login = await readCodexLogin(cli, env);
    if (login.status === "signed-in") { remembered = stored; return "present"; }
    // Only a "Not logged in" is the explicit sign-out that wins; a check that
    // failed falls back to the file, which another Codex may be rewriting.
    return login.status === "signed-out" ? "missing" : "present";
  };
}
