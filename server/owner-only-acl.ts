// Owner-only protection for the data folder (#5258).
//
// POSIX: callers pass mode 0o600 / 0o700 to writeFileAtomic and mkdirSync; the
// mode bits are the protection.
// Windows: Node reports 0o666 for every writable file and chmod only toggles
// read-only, so this module sets an ACL (icacls) that leaves the owner,
// SYSTEM and Administrators, with inheritance from the parent turned off.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, statSync } from "node:fs";
import { userInfo } from "node:os";

const SYSTEM_SID = "*S-1-5-18";
const ADMINISTRATORS_SID = "*S-1-5-32-544";

/** Well-known principals that must keep Full control on a private path. */
const REQUIRED_SID_MARKERS = [SYSTEM_SID, ADMINISTRATORS_SID] as const;

/** Principals that must never keep a grant on a private path. */
const FORBIDDEN_PRINCIPALS = [
  "everyone",
  "authenticated users",
  "builtin\\users",
  "nt authority\\authenticated users",
  "*s-1-1-0",
  "*s-1-5-11",
  "*s-1-5-32-545",
] as const;

export type IcaclsRunner = (args: string[]) => string;

/** Absolute path to icacls.exe. Verification servers (and any sealed PATH)
 * only put Node on PATH (#4370 / #5601): a bare `icacls` then fails with
 * spawnSync ENOENT and kills boot the first time writeFileAtomic asks for
 * an owner-only ACL. System32 is always where Windows keeps it. Built with
 * backslashes so a Mac unit test of the Windows path stays exact. */
export function icaclsExecutable(env: NodeJS.ProcessEnv = process.env): string {
  const root = (env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || "C:\\Windows").replace(/[/\\]+$/, "");
  return `${root}\\System32\\icacls.exe`;
}

function defaultIcaclsRunner(args: string[]): string {
  return execFileSync(icaclsExecutable(), args, { encoding: "utf8", windowsHide: true, timeout: 15_000 });
}

/** Runs the given icacls calls one after the other, off the start path, with
 * no time limit. Nothing waits for it and its failure stops nothing: the
 * next start reads the folder and applies the policy again if it is missing. */
export type IcaclsBackgroundRunner = (calls: string[][]) => void;

function defaultBackgroundRunner(calls: string[][]): void {
  const [first, ...rest] = calls;
  if (!first) return;
  const child = execFile(icaclsExecutable(), first, { windowsHide: true }, (error) => {
    if (!error) defaultBackgroundRunner(rest);
  });
  child.unref();
}

let runIcacls: IcaclsRunner = defaultIcaclsRunner;
let runIcaclsInBackground: IcaclsBackgroundRunner = defaultBackgroundRunner;
let platformForTests: NodeJS.Platform | null = null;

/** Tests only: replace the icacls runner and/or pretend the host is Windows. */
export function setOwnerOnlyAclTestHooks(hooks: {
  runner?: IcaclsRunner | null;
  background?: IcaclsBackgroundRunner | null;
  platform?: NodeJS.Platform | null;
} | null): void {
  if (!hooks) {
    runIcacls = defaultIcaclsRunner;
    runIcaclsInBackground = defaultBackgroundRunner;
    platformForTests = null;
    return;
  }
  if (hooks.background !== undefined) runIcaclsInBackground = hooks.background ?? defaultBackgroundRunner;
  if (hooks.runner !== undefined) {
    runIcacls = hooks.runner ?? defaultIcaclsRunner;
  }
  if (hooks.platform !== undefined) platformForTests = hooks.platform;
}

function onWindows(): boolean {
  return (platformForTests ?? process.platform) === "win32";
}

function ownerGrant(): string {
  // Domain and local accounts: the process owner's account name is what
  // icacls accepts without looking up a SID at write time.
  const name = userInfo().username;
  if (!name.trim()) throw new Error("Cannot resolve the process owner for an owner-only ACL");
  return name;
}

function inheritFlags(directory: boolean): string {
  // (OI)(CI): new files and folders under a protected data dir keep the same
  // owner-only ACL. Files themselves need no inherit flags.
  return directory ? "(OI)(CI)F" : "F";
}

/** The two icacls calls of the policy, in the order that keeps old files
 * readable: the explicit grants while inherited access still works, then
 * inheritance off. Dropping inheritance first can strand old files and
 * folders with an empty DACL. */
function ownerOnlyCalls(path: string, directory: boolean): string[][] {
  const rights = inheritFlags(directory);
  const owner = ownerGrant();
  return [
    [path, "/grant:r", `${owner}:${rights}`, `${SYSTEM_SID}:${rights}`, `${ADMINISTRATORS_SID}:${rights}`],
    [path, "/inheritance:r"],
  ];
}

/** Apply the owner / SYSTEM / Administrators ACL and turn inheritance off. */
export function ensureOwnerOnlyAcl(path: string, options: { directory?: boolean } = {}): void {
  if (!onWindows()) return;
  for (const call of ownerOnlyCalls(path, Boolean(options.directory))) runIcacls(call);
}

/** The flag groups of each entry icacls prints (`name:(OI)(CI)(F)`). The
 * flags are the same in every Windows language; the names are not
 * (`AUTORITE NT\Système`, `BUILTIN\Administrateurs`). A drive letter
 * (`C:\`) is followed by a backslash, never a flag, so it is not counted. */
function aclEntryFlags(output: string): string[] {
  return [...output.matchAll(/:((?:\([A-Z,]+\))+)/g)].map((hit) => hit[1]!);
}

/** The folder carries the data-folder policy as its own entries: three
 * entries, none inherited from the parent (`(I)`), each full control for
 * the folder and what it holds, one of them the owner's account. With the
 * English names the full check (aclOutputIsOwnerOnly) must also pass; in
 * another language the names cannot be read, so the shape decides. */
function dataDirAlreadyLocked(output: string): boolean {
  const flags = aclEntryFlags(output);
  if (flags.length !== 3 || flags.some((entry) => entry !== "(OI)(CI)(F)")) return false;
  const owner = userInfo().username.trim().toLowerCase();
  const names = output.toLowerCase();
  const escaped = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!owner || !new RegExp(`(?:^|[\\s\\\\])${escaped}:\\(`, "m").test(names)) return false;
  // Both English names must be present before running the full English check;
  // a Windows that names one group in another language falls through to the
  // shape-only path rather than failing aclOutputIsOwnerOnly.
  const hasSystemEn = /nt authority\\system/.test(names);
  const hasAdminsEn = /builtin\\administrators/.test(names);
  return (hasSystemEn && hasAdminsEn) ? aclOutputIsOwnerOnly(output) : true;
}

/** The call was stopped at its time limit (execFileSync's `timeout`).
 * Only ETIMEDOUT (or killed with SIGTERM) counts; a SIGTERM with no code
 * comes from outside and is not the time limit. execFileSync never sets
 * `killed`; a custom runner that does is still handled correctly. */
function stoppedAtTimeLimit(error: unknown): boolean {
  const failure = error as { code?: unknown; signal?: unknown; killed?: unknown } | null;
  return failure?.code === "ETIMEDOUT" || (failure?.killed === true && failure?.signal === "SIGTERM");
}

/**
 * A data folder at start (Windows). Granting with (OI)(CI), and turning
 * inheritance off, make Windows rewrite the permissions of everything under
 * the folder: on a large data folder that takes longer than a call is given,
 * the call was stopped, and the server died at every start.
 *
 * So a folder that already carries the policy as its own entries
 * (dataDirAlreadyLocked) is read and left alone: no write, nothing walked.
 * Otherwise the policy is applied as before; when a call is stopped at its time limit the start goes on and the same two calls
 * run to their end in the background. Any other failure (access denied)
 * still stops the start, as before.
 */
export function ensureOwnerOnlyDataDir(path: string): void {
  if (!onWindows()) return;
  let current: string | undefined;
  try { current = runIcacls([path]); } catch { current = undefined; }
  if (current !== undefined && dataDirAlreadyLocked(current)) return;
  const calls = ownerOnlyCalls(path, true);
  try {
    for (const call of calls) runIcacls(call);
  } catch (error) {
    if (!stoppedAtTimeLimit(error)) throw error;
    console.error("[owner-only-acl] setting the data folder's permissions took too long: it continues in the background");
    runIcaclsInBackground(calls);
  }
}

/** True when icacls output describes an owner-only ACL (#5258). */
export function aclOutputIsOwnerOnly(output: string): boolean {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^successfully processed/i.test(line) && !/^processed file/i.test(line));
  // Drop the path-only first token line when icacls prints "path ACE" on one line
  // or "path\n ACE" on two. Keep every ACE-looking fragment.
  const aces = lines.flatMap((line) => {
    const match = line.match(/^(?:.+?:\s+)?(.+?:\([^)]+\).*)$/i) ?? line.match(/^(.+?:\([^)]+\).*)$/);
    if (match) return [match[1]!.trim()];
    // "PATH BUILTIN\Administrators:(F)" on one line
    const inline = [...line.matchAll(/((?:[\w.\\*-]+|\*S-1-[\d-]+):\([A-Z0-9(),]+\))/gi)];
    return inline.map((hit) => hit[1]!);
  });
  if (!aces.length) return false;
  const lowered = aces.map((ace) => ace.toLowerCase());
  for (const forbidden of FORBIDDEN_PRINCIPALS) {
    if (lowered.some((ace) => ace.startsWith(`${forbidden}:`) || ace.includes(`${forbidden}:`))) return false;
  }
  // SYSTEM and Administrators must appear (SID or localized name).
  const hasSystem = lowered.some((ace) =>
    ace.includes("s-1-5-18") || ace.includes("nt authority\\system") || ace.startsWith("system:"));
  const hasAdmins = lowered.some((ace) =>
    ace.includes("s-1-5-32-544") || ace.includes("builtin\\administrators") || ace.includes("administrators:"));
  if (!hasSystem || !hasAdmins) return false;
  // At least one ACE left that is not SYSTEM/Administrators: the owner.
  const others = lowered.filter((ace) =>
    !(ace.includes("s-1-5-18") || ace.includes("nt authority\\system") || /(?:^|\\)system:/.test(ace)
      || ace.includes("s-1-5-32-544") || ace.includes("builtin\\administrators") || ace.includes("administrators:")));
  return others.length >= 1;
}

/** Read the ACL (Windows) and decide whether it is owner-only. */
export function isOwnerOnlyAcl(path: string): boolean {
  if (!onWindows()) return false;
  try {
    return aclOutputIsOwnerOnly(runIcacls([path]));
  } catch {
    return false;
  }
}

/**
 * True when the path is owner-only: POSIX mode bits with no group/other
 * access (0o600 / 0o700), or on Windows the owner / SYSTEM / Administrators
 * ACL with no Everyone grant (#5258).
 */
export function isOwnerOnlyProtected(path: string, kind: "file" | "directory" = "file"): boolean {
  if (onWindows()) return isOwnerOnlyAcl(path);
  const mode = statSync(path).mode & 0o777;
  return kind === "directory" ? mode === 0o700 : mode === 0o600;
}

/**
 * A secret file that exists with a looser mode (an older release, a hand
 * `chmod`, a file moved in from a shared folder) is put back owner-only where
 * it lies, so a read never works on a file every local user can read and
 * rewrite. POSIX mode bits only: Windows reports 0o666 for everything and the
 * write path there sets the ACL (#5258). Best effort: this never fails a read,
 * and the next owner-only save replaces the file with a fresh 0600 inode.
 */
export function tightenOwnerOnlyFile(path: string): void {
  if (onWindows()) return;
  try {
    if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
  } catch {
    /* gone, or not ours to tighten: the read that follows says so, never this */
  }
}

/** Whether a mode bit asks for owner-only (private) protection. */
export function modeRequestsOwnerOnly(mode: number | undefined): boolean {
  if (mode === undefined) return false;
  // Any mode that denies group/other write+read the way 0o600 / 0o700 do.
  return (mode & 0o077) === 0;
}

export const OWNER_ONLY_ACL = {
  SYSTEM_SID,
  ADMINISTRATORS_SID,
  REQUIRED_SID_MARKERS,
} as const;
