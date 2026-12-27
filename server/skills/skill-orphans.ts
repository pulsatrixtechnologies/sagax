// Detects and recovers orphaned per-bot skill directories under
// workspaces/<botId>/skills/<name> that have no entry in the bot's skill
// registry (skill-state/<botId>/skills.json). Such a folder blocks any import
// of the same name; the bot's owner recovers it here — re-import it through
// the standard pipeline (the original is archived aside) or archive it — with
// no administrator. Nothing here follows a symlink: an orphan that is one is
// "unsafe", never read, and archiving only unlinks it.
import { randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, opendirSync, openSync,
  readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync,
} from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import type { OrphanSkillSummary, SkippedSkillFile } from "../../shared/skill-import.ts";
import { isSkillName, parseSkillMd, SKILL_FILE_MAX_BYTES } from "../../shared/skill-md.ts";
import { DATA_DIR } from "../config.ts";
import { WORKSPACES_DIR } from "../workspace/workspace.ts";
import {
  entryExistsWithoutFollowing, planSkillFolder, skillFilePathProblem, skillFileText,
  SKILL_FOLDER_LIMITS, type FolderEntry, type SkillFolderFile,
} from "./skill-folder.ts";
import { installSkill, listStagedSkillWrites, manifestFromFile, type SkillListing } from "./skills.ts";

const BOT_ID_PATTERN = /^[\w-]+$/;
const MAX_SCAN_ENTRIES = 1_000;
const MAX_TOTAL_INSPECT_ENTRIES = 2_000;

export interface OrphanSkillDir extends OrphanSkillSummary {
  botId: string;
  path: string;
}

export type ArchiveOrphanResult =
  | { archived: true; archivedTo: string }
  | { archived: true; unlinkedSymlink: true }
  | { error: string; notFound?: true };

export type ReimportOrphanResult =
  | { skill: SkillListing; skipped: SkippedSkillFile[]; archivedOriginal: boolean; archivedTo?: string }
  | { error: string; notFound?: true };

const skillsRootFor = (botId: string): string => join(WORKSPACES_DIR, botId, "skills");
/** Archive and staging live in the bot's control state: outside the bot-writable
 * workspace (so the agent cannot race a recovery) and on the same filesystem
 * as DATA_DIR (so the renames are atomic). */
const stateDirFor = (botId: string): string => join(DATA_DIR, "skill-state", botId);

type DirectoryEntryState = "missing" | "directory" | "unsafe";

function directoryEntryState(path: string): DirectoryEntryState {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink() ? "directory" : "unsafe";
  } catch {
    return "missing";
  }
}

function hasRealSkillsAncestors(botId: string): boolean {
  return directoryEntryState(WORKSPACES_DIR) === "directory"
    && directoryEntryState(join(WORKSPACES_DIR, botId)) === "directory"
    && directoryEntryState(skillsRootFor(botId)) === "directory";
}

/** Creates and verifies a chain of real directories under `base`, refusing symlinks at every segment. */
function ensureRealDirectoryTree(base: string, segments: readonly string[]): string | null {
  let current = base;
  for (const segment of segments) {
    current = join(current, segment);
    const state = directoryEntryState(current);
    if (state === "missing") {
      try {
        mkdirSync(current, { mode: 0o700 });
      } catch {
        return null;
      }
    }
    if (directoryEntryState(current) !== "directory") return null;
  }
  return current;
}

function readDirNamesBounded(dir: string, limit: number): string[] | null {
  if (limit <= 0) return null;
  let handle;
  try {
    handle = opendirSync(dir);
  } catch {
    return null;
  }
  const names: string[] = [];
  try {
    while (names.length < limit) {
      const entry = handle.readSync();
      if (!entry) break;
      names.push(entry.name);
    }
  } catch {
    return null;
  } finally {
    try { handle.closeSync(); } catch {}
  }
  return names;
}

/** The registry, read without touching disk: null when it is corrupt or
 * unreadable, so callers fail closed and never flag installed skills as orphans. */
function readManifestForOrphanCheck(botId: string): Record<string, unknown> | null {
  const securePath = join(stateDirFor(botId), "skills.json");
  for (const path of [securePath, join(skillsRootFor(botId), "skills.json")]) {
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    return manifestFromFile(path) ?? null;
  }
  return {};
}

function inspectOrphanDirectory(dir: string, budget: { remaining: number }): { hasSkillMd: boolean; fileCount: number } {
  let hasSkillMd = false;
  try {
    const stat = lstatSync(join(dir, "SKILL.md"));
    hasSkillMd = stat.isFile() && !stat.isSymbolicLink();
  } catch {
    hasSkillMd = false;
  }
  let fileCount = 0;
  let visited = 0;
  const walk = (current: string, depth: number) => {
    if (depth > SKILL_FOLDER_LIMITS.depth || visited >= MAX_SCAN_ENTRIES || budget.remaining <= 0) return;
    const listed = readDirNamesBounded(current, Math.min(MAX_SCAN_ENTRIES - visited, budget.remaining));
    if (!listed) return;
    for (const entry of listed) {
      if (visited >= MAX_SCAN_ENTRIES || budget.remaining <= 0) return;
      visited += 1;
      budget.remaining -= 1;
      let stat;
      try {
        stat = lstatSync(join(current, entry));
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isFile()) fileCount += 1;
      else if (stat.isDirectory()) walk(join(current, entry), depth + 1);
    }
  };
  walk(dir, 1);
  return { hasSkillMd, fileCount };
}

// Preserve the disk spelling for moves, but never treat a case alias of
// an installed skill as a separate folder on a case-insensitive volume.
function isOrphanName(name: string): boolean {
  return /^[A-Za-z0-9-]+$/.test(name) && isSkillName(name.toLowerCase());
}

/** Before accepting requests, undo a move interrupted before installation.
 * Unknown staging entries and conflicts stay in place for a later retry. */
export function restoreInterruptedSkillRecoveries(botId: string): void {
  if (!BOT_ID_PATTERN.test(botId)) return;
  const state = stateDirFor(botId);
  const staging = join(state, "orphan-recovery");
  if ([join(DATA_DIR, "skill-state"), state, staging].some(path => directoryEntryState(path) !== "directory")
    || !hasRealSkillsAncestors(botId)) return;
  const manifest = readManifestForOrphanCheck(botId);
  if (!manifest) return;
  for (const entry of readDirNamesBounded(staging, MAX_SCAN_ENTRIES) ?? []) {
    const name = /^(.+)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.exec(entry)?.[1];
    if (!name || !isOrphanName(name) || Object.hasOwn(manifest, name.toLowerCase())) continue;
    const source = join(staging, entry);
    const target = join(skillsRootFor(botId), name);
    if (directoryEntryState(source) !== "directory" || entryExistsWithoutFollowing(target)) continue;
    try { renameSync(source, target); } catch { /* Keep the original for the next start. */ }
  }
  try { rmdirSync(staging); } catch { /* Still contains a backup. */ }
}

function findNamedOrphanSkillDir(botId: string, name: string): OrphanSkillDir | null | { error: string } {
  if (!hasRealSkillsAncestors(botId)) return null;
  const manifest = readManifestForOrphanCheck(botId);
  if (manifest === null) return { error: `could not read skill manifest for "${name}"` };
  if (Object.prototype.hasOwnProperty.call(manifest, name.toLowerCase())) return null;
  const full = join(skillsRootFor(botId), name);
  let stat;
  try {
    stat = lstatSync(full);
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "ENOENT"
      ? null
      : { error: `could not inspect orphaned skill folder "${name}"` };
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return { botId, name, path: full, hasSkillMd: false, fileCount: 0, unsafe: true };
  }
  const { hasSkillMd } = inspectOrphanDirectory(full, { remaining: 1 });
  return { botId, name, path: full, hasSkillMd, fileCount: 0, unsafe: false };
}

/** Every skill folder of the bot that the registry does not know: each blocks
 * an import of the same name until the owner recovers it. Bounded scan. */
export function listBotOrphanSkillDirs(botId: string): OrphanSkillDir[] {
  if (!hasRealSkillsAncestors(botId)) return [];
  const manifest = readManifestForOrphanCheck(botId);
  if (manifest === null) return [];
  const listed = readDirNamesBounded(skillsRootFor(botId), MAX_SCAN_ENTRIES);
  if (!listed) return [];
  const orphans: OrphanSkillDir[] = [];
  const budget = { remaining: MAX_TOTAL_INSPECT_ENTRIES };
  for (const name of listed.sort()) {
    if (!isOrphanName(name)) continue;
    if (Object.prototype.hasOwnProperty.call(manifest, name.toLowerCase())) continue;
    const full = join(skillsRootFor(botId), name);
    let stat;
    try {
      stat = lstatSync(full);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      orphans.push({ botId, name, path: full, hasSkillMd: false, fileCount: 0, unsafe: true });
      continue;
    }
    const { hasSkillMd, fileCount } = inspectOrphanDirectory(full, budget);
    orphans.push({ botId, name, path: full, hasSkillMd, fileCount, unsafe: false });
  }
  return orphans;
}

/** Moves a path into the bot's orphan archive with a timestamped name; null when it cannot. */
function moveIntoOrphanArchive(sourcePath: string, botId: string, prefix: string): string | null {
  const archiveParent = ensureRealDirectoryTree(DATA_DIR, ["skill-state", botId, "orphan-skills"]);
  if (!archiveParent) return null;
  const stamp = new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  let dest = join(archiveParent, `${prefix}.${stamp}`);
  for (let suffix = 2; entryExistsWithoutFollowing(dest); suffix += 1) {
    dest = join(archiveParent, `${prefix}.${stamp}-${suffix}`);
  }
  try {
    renameSync(sourcePath, dest);
    return dest;
  } catch {
    return null;
  }
}

/** Unlinks a symlink without ever touching its target. */
function unlinkSymlinkEntry(path: string): void {
  const stat = lstatSync(path);
  if (!stat.isSymbolicLink()) throw new Error("refusing to unlink non-symlink");
  try {
    unlinkSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "EPERM" || code === "EISDIR") {
      rmdirSync(path);
      return;
    }
    throw error;
  }
}

/** Archives an orphan folder aside (a symlink is unlinked, never followed):
 * the name frees up and the bytes stay recoverable in the archive. */
export function archiveOrphanSkillDir(botId: string, name: string): ArchiveOrphanResult {
  if (!BOT_ID_PATTERN.test(botId) || !isOrphanName(name)) return { error: "invalid bot id or skill name" };
  const found = findNamedOrphanSkillDir(botId, name);
  if (found && "error" in found) return { error: found.error };
  const orphan = found;
  if (!orphan) return { error: `no orphaned skill folder named "${name}"`, notFound: true };
  let stat;
  try {
    stat = lstatSync(orphan.path);
  } catch {
    return { error: `no orphaned skill folder named "${name}"`, notFound: true };
  }
  if (stat.isSymbolicLink()) {
    try {
      unlinkSymlinkEntry(orphan.path);
      return { archived: true, unlinkedSymlink: true };
    } catch {
      return { error: `could not remove unsafe symlink "${name}"` };
    }
  }
  const archivedTo = moveIntoOrphanArchive(orphan.path, botId, name);
  if (!archivedTo) return { error: `could not archive orphaned skill folder "${name}"` };
  return { archived: true, archivedTo };
}

function collectOrphanFolderEntries(root: string, skillName: string): { entries: FolderEntry[] } | { error: string } {
  const collected: FolderEntry[] = [];
  let total = 0;
  const walk = (dir: string, prefix: string, depth: number): string | null => {
    if (depth > SKILL_FOLDER_LIMITS.depth) return null;
    const listed = readDirNamesBounded(dir, MAX_SCAN_ENTRIES - total + 1);
    if (!listed) return `could not inspect "${prefix || "."}" inside orphaned skill folder "${skillName}"`;
    const names = listed.sort();
    for (const entry of names) {
      if (total >= MAX_SCAN_ENTRIES) {
        return `orphaned skill folder "${skillName}" has too many entries to re-import; archive it instead`;
      }
      total += 1;
      const rel = prefix ? `${prefix}/${entry}` : entry;
      const full = join(dir, entry);
      let stat;
      try {
        stat = lstatSync(full);
      } catch {
        return `could not inspect "${rel}" inside orphaned skill folder "${skillName}"`;
      }
      if (stat.isSymbolicLink()) {
        collected.push({ path: rel, kind: "link", size: 0 });
        continue;
      }
      if (stat.isDirectory()) {
        collected.push({ path: rel, kind: "folder", size: 0 });
        if (!skillFilePathProblem(rel, true)) {
          const nestedError = walk(full, rel, depth + 1);
          if (nestedError) return nestedError;
        }
        continue;
      }
      if (stat.isFile()) {
        const executable = process.platform !== "win32" && (stat.mode & 0o100) !== 0;
        collected.push({ path: rel, kind: "file", size: stat.size, executable });
        continue;
      }
      return `orphaned skill folder "${skillName}" contains unsupported special file "${rel}"; archive it instead`;
    }
    return null;
  };
  const error = walk(root, "", 1);
  return error ? { error } : { entries: collected };
}

/** Reads a regular file inside the isolated directory without ever traversing a
 * symlink, and only while the resolved file stays inside the isolated directory. */
function readIsolatedRegularFile(isolatedReal: string, relPath: string, fullPath: string, maxBytes: number): Buffer | null {
  if (skillFilePathProblem(relPath)) return null;
  let stat;
  try {
    stat = lstatSync(fullPath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) return null;
  let realFile: string;
  try {
    realFile = realpathSync(fullPath);
  } catch {
    return null;
  }
  const rel = relative(isolatedReal, realFile);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  let fd: number | null = null;
  try {
    fd = openSync(fullPath, constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NOFOLLOW));
    const bytes = fstatSync(fd).isFile() ? readFileSync(fd) : null;
    return bytes && bytes.length <= maxBytes ? bytes : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch {}
    }
  }
}

/** Keeps absolute host paths out of HTTP error bodies. */
export function sanitizeOrphanInstallError(message: string, name: string): string {
  if (
    message.includes(DATA_DIR) ||
    /(?:^|[\s'"(,])(?:[A-Za-z]:\\|\\\\|\/[^\s'"(),]+\/)/.test(message) ||
    /\b(?:EACCES|EPERM|EROFS|ENOSPC|EMFILE|ENFILE|EIO|ENOENT|ENOTDIR)\b/.test(message)
  ) {
    return `could not install recovered skill "${name}"`;
  }
  return message;
}

/** Re-imports a real orphaned skill directory through the standard untrusted
 * import pipeline (installSkill, landing disabled with scan warnings):
 * isolates the folder outside the workspace first, reads it with no-follow
 * containment, installs, and keeps the isolated original in the archive.
 * Any failure rolls the folder back in place. */
export function reimportOrphanSkillDir(botId: string, name: string): ReimportOrphanResult {
  if (!BOT_ID_PATTERN.test(botId) || !isOrphanName(name)) return { error: "invalid bot id or skill name" };
  const found = findNamedOrphanSkillDir(botId, name);
  if (found && "error" in found) return { error: found.error };
  const orphan = found;
  if (!orphan) return { error: `no orphaned skill folder named "${name}"`, notFound: true };
  if (orphan.unsafe) return { error: `orphaned skill path "${name}" is a symlink or file and cannot be re-imported; archive it instead` };
  if (!orphan.hasSkillMd) return { error: `orphaned skill folder "${name}" has no SKILL.md; archive it instead` };
  if (listStagedSkillWrites(botId).some((write) => write.action === "create" && write.name === name.toLowerCase())) {
    return { error: `a pending skill approval for "${name}" already exists; approve or reject it instead of re-importing the folder` };
  }
  let preStat;
  try {
    preStat = lstatSync(orphan.path);
  } catch {
    return { error: `no orphaned skill folder named "${name}"`, notFound: true };
  }
  if (preStat.isSymbolicLink() || !preStat.isDirectory()) {
    return { error: `orphaned skill path "${name}" is a symlink or file and cannot be re-imported; archive it instead` };
  }

  const recoverParent = ensureRealDirectoryTree(DATA_DIR, ["skill-state", botId, "orphan-recovery"]);
  if (!recoverParent) return { error: `could not prepare recovery staging directory for "${name}"` };
  const isolatedPath = join(recoverParent, `${name}-${randomUUID()}`);
  try {
    renameSync(orphan.path, isolatedPath);
  } catch {
    return { error: `could not isolate orphaned skill folder "${name}" for recovery` };
  }

  const cleanupEmptyRecoverParent = () => {
    try { rmdirSync(recoverParent); } catch { /* another recovery may still reside there */ }
  };
  const rollbackIsolated = (reason: string): ReimportOrphanResult => {
    if (!hasRealSkillsAncestors(botId) || entryExistsWithoutFollowing(orphan.path)) {
      return { error: `${reason}; could not restore "${name}" in place (isolated copy kept in recovery backup)` };
    }
    try {
      renameSync(isolatedPath, orphan.path);
      cleanupEmptyRecoverParent();
      return { error: reason };
    } catch {
      return { error: `${reason}; could not restore "${name}" in place (isolated copy kept in recovery backup)` };
    }
  };

  let isolatedStat;
  try {
    isolatedStat = lstatSync(isolatedPath);
  } catch {
    return rollbackIsolated(`could not verify isolated copy of "${name}"`);
  }
  if (isolatedStat.isSymbolicLink() || !isolatedStat.isDirectory()) {
    return rollbackIsolated(`could not verify isolated copy of "${name}"`);
  }
  let isolatedReal: string;
  try {
    isolatedReal = realpathSync(isolatedPath);
    const rel = relative(realpathSync(recoverParent), isolatedReal);
    if (!rel || rel.includes("/") || rel.startsWith("..") || isAbsolute(rel)) {
      return rollbackIsolated(`could not verify isolated copy of "${name}"`);
    }
  } catch {
    return rollbackIsolated(`could not verify isolated copy of "${name}"`);
  }

  const scanned = collectOrphanFolderEntries(isolatedPath, name);
  if ("error" in scanned) return rollbackIsolated(scanned.error);
  const { take, skipped } = planSkillFolder(scanned.entries);
  const skillMdEntry = take.find((entry) => entry.path === "SKILL.md");
  if (!skillMdEntry) return rollbackIsolated(`orphaned skill folder "${name}" has no readable SKILL.md`);
  if (skillMdEntry.size > SKILL_FILE_MAX_BYTES) return rollbackIsolated(`SKILL.md is larger than ${SKILL_FILE_MAX_BYTES / 1024}KB`);

  const files: SkillFolderFile[] = [];
  for (const item of take) {
    const bytes = readIsolatedRegularFile(isolatedReal, item.path, join(isolatedPath, item.path), item.path === "SKILL.md" ? SKILL_FILE_MAX_BYTES : SKILL_FOLDER_LIMITS.fileBytes);
    if (bytes === null) return rollbackIsolated(`could not read "${item.path}" from orphaned skill folder "${name}"`);
    files.push({ path: item.path, content: bytes, executable: item.executable });
  }
  const skillMdFile = files.find((file) => file.path === "SKILL.md");
  if (!skillMdFile) return rollbackIsolated(`orphaned skill folder "${name}" has no readable SKILL.md`);
  const skillMdText = skillFileText(skillMdFile.content);
  if (skillMdText === null) return rollbackIsolated("SKILL.md is not UTF-8 text");
  const parsed = parseSkillMd(skillMdText);
  if ("error" in parsed) return rollbackIsolated(parsed.error);
  if (parsed.name !== name.toLowerCase()) return rollbackIsolated(`SKILL.md inside "${name}" declares name "${parsed.name}"; archive the folder or align its name first`);

  if (!ensureRealDirectoryTree(DATA_DIR, ["skill-state", botId, "orphan-skills"])) {
    return rollbackIsolated(`could not prepare orphan archive for "${name}"`);
  }
  let installed: SkillListing | { error: string };
  try {
    installed = installSkill(botId, "Recovered orphan", files);
  } catch (error) {
    return rollbackIsolated(sanitizeOrphanInstallError(error instanceof Error ? error.message : String(error), name));
  }
  if ("error" in installed) return rollbackIsolated(sanitizeOrphanInstallError(installed.error, name));

  const archivedTo = moveIntoOrphanArchive(isolatedPath, botId, `${name}.recovered`);
  cleanupEmptyRecoverParent();
  return archivedTo
    ? { skill: installed, skipped, archivedOriginal: true, archivedTo }
    : { skill: installed, skipped, archivedOriginal: false };
}