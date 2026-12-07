import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

const LIST_TIMEOUT_MS = 5000;
const FRESH_MS = 5000;
const MAX_ROWS = 100;

/** The Claude Code CLI the person runs: PATH first, then the installers'
 * own folders (an app opened from the Finder has a bare PATH). */
export function claudeCli(home, env, platform) {
  const name = platform === "win32" ? "claude.exe" : "claude";
  const dirs = [
    ...(env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean),
    join(home, ".local", "bin"), join(home, ".claude", "local"), join(home, ".npm-global", "bin"),
    ...(platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]),
  ];
  for (const dir of dirs) {
    const file = join(dir, name);
    try {
      accessSync(file, platform === "win32" ? constants.F_OK : constants.X_OK);
      return file;
    } catch { /* not there */ }
  }
  return null;
}

export function parseClaudeSessions(stdout) {
  const rows = JSON.parse(stdout);
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, MAX_ROWS).flatMap(row => typeof row?.sessionId === "string" && typeof row.cwd === "string"
    ? [{ engine: "claude", native: row.sessionId, cwd: row.cwd, ...(typeof row.name === "string" ? { name: row.name } : {}),
      ...(Number.isFinite(row.startedAt) ? { startedAt: row.startedAt } : {}) }]
    : []);
}

/** Claude Code's own list of its running sessions, interactive and background
 * (`claude agents --json`, made for scripts), read again at most every few
 * seconds. Empty when the CLI is missing, fails or is too slow (#6550). */
export function runningClaudeSessions({ home, env, platform, run = execFile }) {
  let cached = [];
  let at = 0;
  let pending = null;
  return () => {
    if (at && Date.now() - at < FRESH_MS) return Promise.resolve(cached);
    pending ??= new Promise(resolve => {
      const cli = claudeCli(home, env, platform);
      if (!cli) return resolve([]);
      run(cli, ["agents", "--json"], { env, timeout: LIST_TIMEOUT_MS, maxBuffer: 1 << 20, windowsHide: true }, (error, stdout) => {
        if (error) return resolve([]);
        try { resolve(parseClaudeSessions(String(stdout))); } catch { resolve([]); }
      });
    }).then(rows => {
      cached = rows;
      at = Date.now();
      pending = null;
      return rows;
    });
    return pending;
  };
}
