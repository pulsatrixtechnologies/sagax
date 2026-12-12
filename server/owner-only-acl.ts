// Owner-only protection for the data folder (#5258).
//
// POSIX: callers pass mode 0o600 / 0o700 to writeFileAtomic and mkdirSync; the
// mode bits are the protection.
// Windows: Node reports 0o666 for every writable file and chmod only toggles
// read-only, so this module sets an ACL that leaves the owner,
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
  return windowsSystemDirectory(env) + "\\icacls.exe";
}

function windowsSystemDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const root = (env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || "C:\\Windows").replace(/[/\\]+$/, "");
  return `${root}\\System32`;
}

function defaultIcaclsRunner(args: string[]): string {
  return execFileSync(icaclsExecutable(), args, { encoding: "utf8", windowsHide: true, timeout: 15_000 });
}

type AsyncIcaclsRunner = (args: string[], done: (error: Error | null) => void) => void;
const defaultAsyncIcacls: AsyncIcaclsRunner = (args, done) => {
  execFile(icaclsExecutable(), args, { windowsHide: true }, done).unref();
};

let runAsyncIcacls = defaultAsyncIcacls;
let runIcacls: IcaclsRunner = defaultIcaclsRunner;
let platformForTests: NodeJS.Platform | null = null;

/** Tests only: replace Windows runners and/or pretend the host is Windows. */
export function setOwnerOnlyAclTestHooks(hooks: {
  asyncIcacls?: AsyncIcaclsRunner | null;
  runner?: IcaclsRunner | null;
  directory?: DirectoryRunner | null;
  background?: BackgroundRunner | null;
  platform?: NodeJS.Platform | null;
} | null): void {
  if (!hooks) {
    runAsyncIcacls = defaultAsyncIcacls;
    runIcacls = defaultIcaclsRunner;
    runDirectory = readOrRepair;
    runInBackground = retryRepair;
    platformForTests = null;
    return;
  }
  if (hooks.asyncIcacls !== undefined) runAsyncIcacls = hooks.asyncIcacls ?? defaultAsyncIcacls;
  if (hooks.directory !== undefined) runDirectory = hooks.directory ?? readOrRepair;
  if (hooks.background !== undefined) runInBackground = hooks.background ?? retryRepair;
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

// icacls display names depend on the locale and can lose characters on the
// console code page. Read raw ACEs by SID, including types GetAccessRules
// could omit. Pass the path as data, never as PowerShell source.
const READ_DIRECTORY = `
$acl = [IO.Directory]::GetAccessControl($path, 'Access')
$raw = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
$owner.Value
$acl.AreAccessRulesProtected
foreach ($ace in $raw.DiscretionaryAcl) {
  '{0}:{1}:{2}:{3}' -f $ace.SecurityIdentifier.Value, $ace.AceType, [int]$ace.AceFlags, $ace.AccessMask
}
`;

// /grant:r only replaces grants for the named accounts. Removing inheritance
// afterwards would leave other explicit grants intact. Build a clean DACL
// before touching the folder, so even a failed grant leaves old access intact.
const REPLACE_DIRECTORY = `
$next = [Security.AccessControl.DirectorySecurity]::new()
$system = [Security.Principal.SecurityIdentifier]::new('${SYSTEM_SID.slice(1)}')
$admins = [Security.Principal.SecurityIdentifier]::new('${ADMINISTRATORS_SID.slice(1)}')
foreach ($sid in @($owner, $system, $admins)) {
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')
  $next.AddAccessRule($rule)
}
$next.SetAccessRuleProtection($true, $false)
[IO.Directory]::SetAccessControl($path, $next)
`;

function directoryCommand(path: string, repair: boolean) {
  const script = `
$ErrorActionPreference = 'Stop'
$path = $env:SAGAX_ACL_PATH
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
${repair ? REPLACE_DIRECTORY : ""}
${READ_DIRECTORY}`;
  return {
    file: windowsSystemDirectory() + "\\WindowsPowerShell\\v1.0\\powershell.exe",
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    options: { windowsHide: true, encoding: "utf8" as const, env: { SystemRoot: process.env.SystemRoot, SAGAX_ACL_PATH: path } },
  };
}

export type DirectoryCommand = ReturnType<typeof directoryCommand>;
type DirectoryRunner = (command: DirectoryCommand) => string;
type BackgroundRunner = (command: DirectoryCommand, done: (error: Error | null, output: string) => void) => void;

const readOrRepair: DirectoryRunner = ({ file, args, options }) =>
  execFileSync(file, args, { ...options, timeout: 15_000 });
const retryRepair: BackgroundRunner = ({ file, args, options }, done) => {
  execFile(file, args, options, done).unref();
};

let runDirectory = readOrRepair;
let runInBackground = retryRepair;

function dataDirAlreadyLocked(output: string): boolean {
  const [owner, protectedAcl, ...entries] = output.trim().split(/\r?\n/);
  if (!owner || !/^S-1-\d+(?:-\d+)+$/.test(owner) || protectedAcl !== "True") return false;
  // A service running as SYSTEM needs only one SYSTEM entry.
  const expected = new Set([owner, ...REQUIRED_SID_MARKERS.map((sid) => sid.slice(1))]);
  if (entries.length !== expected.size) return false;
  for (const sid of expected) {
    // AceFlags 3 = ObjectInherit | ContainerInherit, FullControl = 0x1f01ff.
    // Exact flags exclude inherited, inherit-only and non-propagating grants.
    if (!entries.includes(`${sid}:AccessAllowed:3:2032127`)) return false;
  }
  return true;
}

function timedOut(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ETIMEDOUT";
}

const BACKGROUND_NOTICE = "[owner-only-acl] setting the data folder's permissions took too long: it continues in the background";
const BACKGROUND_FAILURE = "[owner-only-acl] background data folder ACL repair failed";

function retryIcacls([first, ...rest]: string[][]): void {
  if (!first) return;
  runAsyncIcacls(first, (error) => {
    if (error) console.error(BACKGROUND_FAILURE);
    else retryIcacls(rest);
  });
}

// Managed machines can deny PowerShell or its .NET calls. Keep the original
// grant-first policy there. icacls cannot attest to the exact set of SIDs.
function fallbackToIcacls(path: string, error: unknown): void {
  // A terminated or overflowing process is still a hard failure (#7195).
  const failure = error as { code?: unknown; signal?: unknown; killed?: unknown } | null;
  if (failure?.signal || failure?.killed || failure?.code === "ENOBUFS") throw error;
  console.error("[owner-only-acl] PowerShell ACL check unavailable. Falling back to icacls grants then inheritance removal. Extra explicit grants may remain.");
  const calls = ownerOnlyCalls(path, true);
  try {
    for (const call of calls) runIcacls(call);
  } catch (cause) {
    if (!timedOut(cause)) throw cause;
    console.error(BACKGROUND_NOTICE);
    retryIcacls(calls);
  }
}

export function ensureOwnerOnlyDataDir(path: string): void {
  if (!onWindows()) return;
  try {
    if (dataDirAlreadyLocked(runDirectory(directoryCommand(path, false)))) return;
  } catch (error) {
    // execFileSync reports both ETIMEDOUT and SIGTERM at the time limit.
    if (!timedOut(error)) return fallbackToIcacls(path, error);
    console.error("[owner-only-acl] PowerShell ACL read timed out. Applying and verifying the data folder permissions.");
  }
  const repair = directoryCommand(path, true);
  let output: string;
  try {
    output = runDirectory(repair);
  } catch (error) {
    if (!timedOut(error)) return fallbackToIcacls(path, error);
    console.error(BACKGROUND_NOTICE);
    runInBackground(repair, (failure, result) => {
      if (failure || !dataDirAlreadyLocked(result)) console.error(BACKGROUND_FAILURE);
    });
    return;
  }
  // A completed check that found unsafe access must never select the fallback.
  if (!dataDirAlreadyLocked(output)) throw new Error("Windows data folder ACL verification failed");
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
