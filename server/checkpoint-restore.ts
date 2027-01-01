// Put back the files one turn changed, from the two states the shadow repo
// kept for it: the pre-turn snapshot and what the turn left (checkpoints.ts).
//
// A path is only touched while it still holds exactly what the turn left, so
// anything changed since is kept as it is. Only snapshotted files are covered,
// and a "created" file older than the turn is not removed: the snapshot may
// simply not have seen it (ignored or excluded, then shown or renamed). What a
// restore does remove or overwrite is copied aside first, never destroyed.
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readlink, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { dirname, join, posix } from "node:path";

import { statMilliseconds } from "./exact-file-stat.ts";
import { turnRecords, turnRef, withShadow, type TurnRecord } from "./checkpoints.ts";

export interface TurnRestore {
  /** Paths put back to their pre-turn state. */
  restored: string[];
  /** Paths left alone: changed since the turn, or not safe to touch. */
  kept: string[];
  /** Paths that could not be written or removed. */
  failed: string[];
  /** Folder holding the files as they were before being removed or
   * overwritten, under the same paths. Null when there are none. */
  copies: string | null;
}

type Git = Parameters<Parameters<typeof withShadow>[2]>[0];

/** One side of a changed path; mode "000000" means the path did not exist. */
type Side = { mode: string; oid: string };
type Change = { path: string; before: Side; after: Side };

const ABSENT = "000000";
const SYMLINK = "120000";
const NESTED_REPOSITORY = "160000";

async function changes(git: Git, commit: string): Promise<Change[]> {
  const fields = (await git(["diff-tree", "-r", "--raw", "--no-renames", "--no-abbrev", "-z", `${commit}^`, commit])).split("\0");
  const list: Change[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [oldMode, newMode, oldOid, newOid] = fields[i]!.slice(1).split(" ");
    list.push({ path: fields[i + 1]!, before: { mode: oldMode!, oid: oldOid! }, after: { mode: newMode!, oid: newOid! } });
  }
  return list;
}

function missing(error: unknown): null {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR") return null;
  throw error;
}

/** The folder above the path that is now a link or a file, if any: acting on
 * the path could reach outside the working folder, or replace what stands there. */
async function blocker(worktree: string, path: string): Promise<string | null> {
  for (let dir = posix.dirname(path); dir !== "."; dir = posix.dirname(dir)) {
    const stat = await lstat(join(worktree, dir)).catch(missing);
    if (stat && !stat.isDirectory()) return dir;
  }
  return null;
}

/** Whether what is on disk is exactly this side of the change. */
async function holds(git: Git, worktree: string, path: string, stat: BigIntStats | null, side: Side): Promise<boolean> {
  if (side.mode === ABSENT) return stat === null;
  if (stat === null) return false;
  const file = join(worktree, path);
  if (side.mode === SYMLINK) {
    return stat.isSymbolicLink() && (await git(["hash-object", "--stdin"], await readlink(file))).trim() === side.oid;
  }
  if (!stat.isFile()) return false;
  if (process.platform !== "win32" && (stat.mode & 0o100n ? "100755" : "100644") !== side.mode) return false;
  return (await git(["hash-object", `--path=${path}`, "--", file])).trim() === side.oid;
}

/** Whether a file was already there when the pre-turn snapshot was taken. A
 * rename keeps the modification time, a rewrite in place the birth time. */
function predates(stat: BigIntStats, since: number): boolean {
  return statMilliseconds(stat.mtimeNs) < since || (stat.birthtimeNs > 0n && statMilliseconds(stat.birthtimeNs) < since);
}

/** Whether a removed file can no longer return to its place, which someone
 * else has since taken. What this turn created there makes way first. */
async function stranded(worktree: string, all: Change[], source: Change, copy: BigIntStats): Promise<boolean> {
  const above = await blocker(worktree, source.path);
  if (above !== null) return !all.some((change) => change.path === above && change.before.mode === ABSENT);
  const there = await lstat(join(worktree, source.path), { bigint: true }).catch(missing);
  // The same file under both names is a case-only rename.
  return there !== null && !there.isDirectory() && !(there.dev === copy.dev && there.ino === copy.ino);
}

/** Whether a created file stays. A copy of a file the turn removed goes only if
 * that one can come back; anything else goes only if it is newer than the turn. */
async function mustKeep(worktree: string, all: Change[], created: Change, stat: BigIntStats, since: number): Promise<boolean> {
  const sources = all.filter((change) => change.after.mode === ABSENT && change.before.oid === created.after.oid);
  for (const source of sources) if (await stranded(worktree, all, source, stat)) return true;
  return sources.length === 0 && predates(stat, since);
}

/** Remove a folder made of empty folders only; anything else stays. */
async function removeEmptyFolder(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await removeEmptyFolder(join(dir, entry.name));
  }
  await rmdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
  });
}

/** Which of these created paths the folder's pre-turn ignore rules hid: they
 * may well have existed already. All of them when that cannot be told. */
async function hiddenBefore(git: Git, shadow: string, commit: string, paths: string[]): Promise<Set<string>> {
  const rules = await mkdtemp(join(shadow, "rules-"));
  try {
    const tracked = (await git(["ls-tree", "-r", "--name-only", "-z", `${commit}^`])).split("\0");
    for (const path of tracked.filter((name) => posix.basename(name) === ".gitignore")) {
      await mkdir(dirname(join(rules, path)), { recursive: true });
      await writeFile(join(rules, path), await git(["cat-file", "blob", `${commit}^:${path}`]));
    }
    // The last path is always ignored, so git's "nothing matched" exit status
    // cannot be mistaken for a failure.
    const probe = ".DS_Store";
    const out = await git(["check-ignore", "--no-index", "-z", "--stdin"], [...paths, probe, ""].join("\0"), { GIT_WORK_TREE: rules });
    return new Set(out.split("\0"));
  } catch {
    return new Set(paths);
  } finally {
    await rm(rules, { recursive: true, force: true });
  }
}

async function apply(git: Git, worktree: string, shadow: string, commit: string, record: TurnRecord): Promise<TurnRestore> {
  const result: TurnRestore = { restored: [], kept: [], failed: [], copies: null };
  const setAside = async (path: string) => {
    // What the turn told git to ignore is never copied into our own storage.
    if (ignored.has(path)) return;
    result.copies ??= await mkdtemp(join(shadow, "replaced-"));
    await mkdir(join(result.copies, posix.dirname(path)), { recursive: true });
    await copyFile(join(worktree, path), join(result.copies, path));
  };
  // A newly ignored file is not in the kept tree; the record says what it was.
  const ignored = new Map(record.hidden.map((entry) => [entry.path, entry]));
  const all = (await changes(git, commit)).map((change) => {
    const left = ignored.get(change.path);
    return left ? { ...change, after: { mode: left.mode, oid: left.oid } } : change;
  });
  const created = all.filter((change) => change.before.mode === ABSENT).map((change) => change.path);
  const protectedPaths = new Set(record.skipped);
  if (all.some((change) => posix.basename(change.path) === ".gitignore")) {
    for (const path of await hiddenBefore(git, shadow, commit, created)) protectedPaths.add(path);
  }
  // A nested repository that lost its .git: its files were there all along.
  // Cache-tagged folders the snapshot left out count the same way.
  const hiddenFolders = [
    ...record.skipped.filter((path) => path.endsWith("/")),
    ...all.filter((change) => change.before.mode === NESTED_REPOSITORY).map((change) => `${change.path}/`),
  ];
  // Removals first: a created file or folder may stand where one has to return.
  const ordered = [...all].sort((a, b) => Number(a.before.mode !== ABSENT) - Number(b.before.mode !== ABSENT));
  for (const change of ordered) {
    const { path, before, after } = change;
    try {
      const target = join(worktree, path);
      if (before.mode === NESTED_REPOSITORY || after.mode === NESTED_REPOSITORY || (await blocker(worktree, path)) !== null) {
        result.kept.push(path);
        continue;
      }
      let stat = await lstat(target, { bigint: true }).catch(missing);
      if (before.mode !== ABSENT && after.mode === ABSENT && stat?.isDirectory()) {
        await removeEmptyFolder(target);
        stat = await lstat(target, { bigint: true }).catch(missing);
      }
      // Already as it was: nothing to do. A folder where a created file was
      // counts too, since the file itself is gone.
      if (before.mode === ABSENT ? stat === null || stat.isDirectory() : await holds(git, worktree, path, stat, before)) continue;
      if (protectedPaths.has(path) || (before.mode === ABSENT && hiddenFolders.some((folder) => path.startsWith(folder))) || !(await holds(git, worktree, path, stat, after))) {
        result.kept.push(path);
        continue;
      }
      if (before.mode === ABSENT) {
        if (stat && (await mustKeep(worktree, all, change, stat, record.since))) {
          result.kept.push(path);
          continue;
        }
        if (stat?.isFile()) await setAside(path);
        await unlink(target);
      } else {
        if (stat?.isFile()) await setAside(path);
        await git(["checkout", `${commit}^`, "--", `:(literal)${path}`]);
        // git rewrites the file with default permissions; keep the file's own.
        if (stat?.isFile() && before.mode !== SYMLINK) {
          const mode = Number(stat.mode & 0o777n);
          await chmod(target, before.mode === "100755" ? mode | ((mode & 0o444) >> 2) : mode & ~0o111);
        }
      }
      result.restored.push(path);
    } catch (error) {
      console.warn(`turn file not restored: ${error instanceof Error ? error.message : String(error)}`);
      result.failed.push(path);
    }
  }
  return result;
}

/** Restore the files the turn changed. Null when its state was not kept: it
 * changed nothing, a later turn of the thread replaced it, checkpoints were
 * off, or the folder is gone. */
export async function restoreTurnFiles(botId: string, threadId: string, turnId: string): Promise<TurnRestore | null> {
  const ref = turnRef(threadId);
  const record = (await turnRecords(botId, threadId)).find((entry) => entry.turn === turnId);
  if (!record) return null;
  return withShadow(botId, record.cwd, async (git, worktree, shadow) => {
    // Read again inside the queue: a newer turn may have replaced it.
    const commit = (await git(["rev-parse", "--verify", ref])).trim();
    const current = JSON.parse(await git(["show", "-s", "--format=%B", commit])) as TurnRecord;
    return current.turn === turnId ? apply(git, worktree, shadow, commit, current) : null;
  });
}
