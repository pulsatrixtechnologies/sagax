// Codex keeps its own login in <CODEX_HOME>/auth.json unless config.toml moves it to the keyring
// (`cli_auth_credentials_store`, "file" by default in codex-cli 0.160.1).
import { statSync } from "node:fs";
import { join } from "node:path";
import { execCli } from "../procs.ts";
import { codexHome } from "./codex-identity.ts";

type Env = Record<string, string | undefined>;

export function storedCodexLogin(env: Env): string | null {
  const home = codexHome(env);
  if (!home) return null;
  try {
    const file = statSync(join(home, "auth.json"));
    return [file.ino, file.size, file.mtimeMs, file.ctimeMs].join(":");
  } catch { return null; }
}

/** codex-cli 0.160.1 says "Logged in using …" / "API key configured …", "Not logged in", or "Error checking login status: …". */
export function codexReportsLogin(said: string): boolean {
  return /^(?:logged in|api key configured)\b/im.test(said);
}

/** 0.160.1 says "Logged in using an API key - …", 0.165.0 "API key configured - …": a key, not a ChatGPT sign-in. */
const API_KEY_LOGIN = /^(?:api key configured|logged in using an api key)\b/im;

export type CodexLoginStatus = "signed-in" | "signed-out" | "unknown";

/** `apiKey` is true for an API-key login, which `codex logout` as a ChatGPT sign-out cannot confirm. */
export function readCodexLogin(cli: string, env: Env): Promise<{ status: CodexLoginStatus; apiKey: boolean }> {
  return new Promise((resolve) => execCli(cli, ["login", "status"], { timeout: 8000, env }, (err, stdout, stderr) => {
    const said = `${stdout}\n${stderr ?? ""}`;
    const signedIn = !err && codexReportsLogin(said);
    resolve({
      status: signedIn ? "signed-in" : err && /^(?:not logged in|error checking login status)\b/im.test(said) ? "signed-out" : "unknown",
      apiKey: signedIn && API_KEY_LOGIN.test(said),
    });
  }));
}

export async function codexLoginStatus(cli: string, env: Env): Promise<CodexLoginStatus> {
  return (await readCodexLogin(cli, env)).status;
}

/** A failed probe is inconclusive. Only an explicit sign-out blocks a turn. */
export function codexLoginCheck(cli: string, observed?: (apiKey: boolean) => void): (env: Env) => Promise<"missing" | "present"> {
  return async (env) => {
    const login = await readCodexLogin(cli, env);
    observed?.(login.apiKey);
    return login.status === "signed-out" ? "missing" : "present";
  };
}
