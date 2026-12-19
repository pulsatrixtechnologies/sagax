// pi session-file helpers, moved out of pi.ts to keep that file under its
// size pin. Behaviour is unchanged: piSessionDirName, writePiSession and
// piNewestSessionFile behave exactly as they did inside pi.ts.
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

/** pi's own folder name for a session's cwd (session-manager getDefaultSessionDirPath). */
export function piSessionDirName(cwd: string): string {
  return `--${resolve(cwd).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

/** A new, empty pi session for this cwd, as pi writes one (header only):
 * switch_session to it gives the pi started ahead this conversation's folder. */
export function writePiSession(sessionsRoot: string, cwd: string): string {
  const dir = join(sessionsRoot, piSessionDirName(cwd));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const timestamp = new Date().toISOString();
  const file = join(dir, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
  writeFileSync(file, JSON.stringify({ type: "session", version: 3, id, timestamp, cwd }) + "\n", { flag: "wx", mode: 0o600 });
  return file;
}

/** #8283: the newest pi session file for a folder, written at or after
 * sinceMs. pi names each session file by its start time, so a pi that cannot
 * name its session (new_session without a file, no get_state) still has the
 * file for this turn; anything older in the folder belongs to an earlier
 * conversation and is never resumed. */
export function piNewestSessionFile(sessionsRoot: string, cwd: string, sinceMs: number): string | null {
  const dir = join(sessionsRoot, piSessionDirName(cwd));
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  let best: string | null = null;
  let newest = -Infinity;
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    try {
      const { mtimeMs } = statSync(join(dir, name));
      if (mtimeMs >= sinceMs && mtimeMs > newest) { newest = mtimeMs; best = join(dir, name); }
    } catch { /* vanished while scanning */ }
  }
  return best;
}