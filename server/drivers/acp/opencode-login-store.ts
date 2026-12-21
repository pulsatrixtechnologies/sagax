// Where the OpenCode CLI keeps its logins, and how Sagax sees them.
// OpenCode v1 wrote `opencode auth login` credentials to auth.json; v2 keeps
// them in its own database (the credential table) instead, so a v2 sign-in
// leaves no auth.json behind. The database is read read-only here, never
// written: the CLI owns it.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** The CLI is xdg-flavoured on EVERY platform — `opencode auth list` on macOS
 * prints `~/.local/share/opencode/auth.json`, and that is where real logins
 * land. The platform-conventional locations are kept as fallbacks in case a
 * future CLI moves there, but the xdg path must come first: checking only
 * Library/Application Support on macOS is exactly the bug that made the app
 * demand a sign-in from users who were already signed in. */
export function openCodeDataDirs(env: Record<string, string | undefined>): string[] {
  const home = env.HOME || env.USERPROFILE || homedir();
  const roots = [
    env.XDG_DATA_HOME || join(home, ".local", "share"),
    process.platform === "darwin"
      ? join(home, "Library", "Application Support")
      : process.platform === "win32"
        ? env.LOCALAPPDATA || join(home, "AppData", "Local")
        : "",
  ].filter(Boolean);
  return [...new Set(roots)].map((root) => join(root, "opencode"));
}

/** True when auth.json contains any usable provider login managed by
 * OpenCode. The generic harness can run all of them, including `opencode`
 * (Zen), `opencode-go`, and third-party providers such as OpenRouter. */
export function usableOpenCodeCredential(auth: unknown): boolean {
  if (!auth || typeof auth !== "object" || Array.isArray(auth)) return false;
  const entry = auth as { key?: unknown; access?: unknown; refresh?: unknown };
  return Boolean(entry.key || entry.access || entry.refresh);
}

export function usableOpenCodeAuthEntry(parsed: Record<string, unknown>): boolean {
  return Object.values(parsed).some((auth) => usableOpenCodeCredential(auth));
}

/** OpenCode v2's database, one per data folder. */
export function openCodeDatabasePaths(env: Record<string, string | undefined>): string[] {
  return openCodeDataDirs(env).map((dir) => join(dir, "opencode.db"));
}

/** True when the v2 database holds any usable active login. A missing
 * database, a missing credential table or an unreadable file simply means no
 * login here, exactly as a missing auth.json does. */
export function hasOpenCodeDatabaseLogin(env: Record<string, string | undefined>): boolean {
  for (const path of openCodeDatabasePaths(env)) {
    let db: DatabaseSync | undefined;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) continue;
      db = new DatabaseSync(path, { readOnly: true, timeout: 1000 });
      const rows = db.prepare("SELECT value FROM credential WHERE active = 1").all() as Array<{ value?: unknown }>;
      if (rows.some((row) => {
        if (typeof row.value !== "string") return false;
        try {
          return usableOpenCodeCredential(JSON.parse(row.value));
        } catch {
          return false;
        }
      })) return true;
    } catch {
      // A missing table, a locked or corrupt file: no login in this database.
    } finally {
      try { db?.close(); } catch { /* already closed */ }
    }
  }
  return false;
}