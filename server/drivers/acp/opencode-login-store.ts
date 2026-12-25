// Where the OpenCode CLI keeps its logins, and how Sagax sees them.
// OpenCode v1 wrote `opencode auth login` credentials to auth.json; v2 keeps
// them in its own database (the credential table) instead, so a v2 sign-in
// leaves no auth.json behind. The database is read read-only here, never
// written: the CLI owns it.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execCli } from "../../procs.ts";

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

/** A login handed to this process in OPENCODE_AUTH_CONTENT. `auth list` does not show it
 * (measured on 2.6.7, #10671), so the CLI's empty list is no sign-out of it. */
export function hasOpenCodeAuthContentLogin(env: Record<string, string | undefined>): boolean {
  try {
    return usableOpenCodeAuthEntry(JSON.parse(env.OPENCODE_AUTH_CONTENT ?? "") as Record<string, unknown>);
  } catch {
    return false;
  }
}

/** Whether the CLI itself holds a login: `opencode auth list` reads the same
 * auth.json (v1), the credential and account tables (v2) and a provider key
 * the CLI was given, so an `opencode auth logout` that leaves a file behind
 * cannot answer signed in (#9041). `null` is a CLI that cannot answer (missing,
 * broken, an answer that is not a list): not proof either way. OpenCode 1.x is
 * always `null`: 1.19.6 has no `--format` and exits 1, so its files decide. */
export function openCodeCliReportsLogin(
  env: Record<string, string | undefined>,
  cli: string,
  run: typeof execCli = execCli,
): Promise<boolean | null> {
  return new Promise((resolve) => {
    run(cli, ["auth", "list", "--format", "json"], { timeout: 8_000, env: env as NodeJS.ProcessEnv }, (err, stdout) => {
      if (err) { resolve(null); return; }
      try {
        const rows: unknown = JSON.parse(stdout);
        resolve(Array.isArray(rows) ? rows.length > 0 : null);
      } catch {
        resolve(null);
      }
    });
  });
}

/** OpenCode v2's database, one per data folder. */
export function openCodeDatabasePaths(env: Record<string, string | undefined>): string[] {
  return openCodeDataDirs(env).map((dir) => join(dir, "opencode.db"));
}

/** The tables a v2 sign-in can land in besides the credential table: an
 * account sign-in (`opencode auth login` with email and password) keeps its
 * email, access_token and refresh_token in account and control_account,
 * measured on a real v2 database. The table names are literals, never input. */
const ACCOUNT_LOGIN_TABLES: Array<{ table: string; where: string }> = [
  { table: "account", where: "access_token <> '' OR refresh_token <> ''" },
  { table: "control_account", where: "active = 1 AND (access_token <> '' OR refresh_token <> '')" },
];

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
      try {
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
        // A database without the credential table: the account tables still count.
      }
      for (const { table, where } of ACCOUNT_LOGIN_TABLES) {
        try {
          const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n?: unknown };
          if (Number(row.n) > 0) return true;
        } catch {
          // An older database without this table: not a login there.
        }
      }
    } catch {
      // A missing table, a locked or corrupt file: no login in this database.
    } finally {
      try { db?.close(); } catch { /* already closed */ }
    }
  }
  return false;
}

/** A v2 database's logins, read from the credential and account rows instead
 * of the file stat: a login a running CLI has just written sits in the
 * database's WAL, and the main file's size and mtime only move at a
 * checkpoint the writer may never run. Counts and the newest time_updated
 * move when a login is added or replaced, and nothing else: the CLI writes
 * sessions to the same database every turn. */
export function openCodeDatabaseLoginFingerprint(env: Record<string, string | undefined>): string {
  return openCodeDatabasePaths(env).map(openCodeDatabaseLoginRowFingerprint).join("|");
}

function openCodeDatabaseLoginRowFingerprint(path: string): string {
  let db: DatabaseSync | undefined;
  try {
    if (!statSync(path).isFile()) return "-";
    db = new DatabaseSync(path, { readOnly: true, timeout: 1000 });
    const parts: string[] = [];
    try {
      parts.push(openCodeLoginRowCount(db, "SELECT COUNT(*) AS n, MAX(time_updated) AS t FROM credential WHERE active = 1"));
    } catch {
      parts.push("-"); // A database without the credential table.
    }
    for (const { table, where } of ACCOUNT_LOGIN_TABLES) {
      try {
        parts.push(openCodeLoginRowCount(db, `SELECT COUNT(*) AS n, MAX(time_updated) AS t FROM ${table} WHERE ${where}`));
      } catch {
        parts.push("-"); // An older database without this table.
      }
    }
    return parts.join("-");
  } catch {
    return "-";
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}

function openCodeLoginRowCount(db: DatabaseSync, sql: string): string {
  const row = db.prepare(sql).get() as { n?: unknown; t?: unknown };
  return `${row.n ?? 0}:${row.t ?? 0}`;
}
