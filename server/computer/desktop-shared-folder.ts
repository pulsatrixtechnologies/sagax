// Folders of this computer that a person shares with one
// private desktop (#9879). The choice is kept per desktop (LocalVmTarget.key),
// and container-computer.ts mounts it in that desktop alone: a desktop whose
// mounts are not exactly its own choice is never started or used.
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { personalSecretPaths } from "../../electron/personal-secret-paths.mjs";
import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { insideFolderRoots } from "../people/member-folders.ts";
import type { ContainerComputerStatus, DesktopFolder, FolderAccess, LifecycleAction, LocalVmTarget, Runtime } from "./local-vm-target.ts";

/** Where the folder is in the desktop, outside the home its programs write. */
export const SHARED_FOLDER_GUEST = "/mnt/shared";

/** Paths of this computer: never exported (workspace-backup-policy.ts). */
export const SHARED_FOLDERS_FILE = "desktop-shared-folders.json";
const file = () => join(DATA_DIR, SHARED_FOLDERS_FILE);

const refusal = (code: string, message: string) => Object.assign(new Error(message), { status: 409, code });

/** What keeps a desktop from being changed now. */
export type DesktopBusy = "turn" | "setup";

export const desktopBusy = (busy: DesktopBusy) => busy === "turn"
  ? refusal("in_use", "The Local VM is busy. Stop the turn first")
  : refusal("setup_running", "Another Local VM setup action is still running. Try again when it is done");

export type FolderChange = FolderAccess | "remove";

/** A right the person withdrew that no engine confirmed gone yet. Saved with
 * the choices, so the withdrawal can be finished after a turn or a restart. */
type Withdrawn = { folder: string; access: "withdrawn" };
type SavedRow = DesktopFolder | Withdrawn;

function choices(): Record<string, SavedRow[]> {
  try {
    const saved = JSON.parse(readFileSync(file(), "utf8"));
    const result: Record<string, SavedRow[]> = {};
    for (const [key, value] of Object.entries(saved)) {
      // Upgrade the original single read-only mount without changing its path.
      if (typeof value === "string" && isAbsolute(value)) {
        result[key] = [{ folder: value, access: "read", guest: SHARED_FOLDER_GUEST }];
      } else if (Array.isArray(value)) {
        const known = value.filter(row => typeof row?.folder === "string" && isAbsolute(row.folder));
        result[key] = [...known.filter(row => (row.access === "read" || row.access === "edit")
          && typeof row.guest === "string" && /^\/mnt\/shared(?:-\d+)?$/.test(row.guest))
          .map(({ folder, access, guest, identity }) => ({ folder, access, guest,
            ...typeof identity === "string" && /^\d+:\d+$/.test(identity) ? { identity } : {} })),
          ...known.filter(row => row.access === "withdrawn").map(({ folder }) => ({ folder, access: "withdrawn" as const }))];
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function desktopFolders(key: string): DesktopFolder[] {
  const rows = (choices()[key] ?? []).filter(row => row.access !== "withdrawn");
  // A read share saved before identities were kept: record its directory on
  // first use. An edit share is never completed here, the person chooses it again.
  return recordReadFolders(key, rows, row => !row.identity);
}

function recordReadFolders(key: string, rows: DesktopFolder[], due: (row: DesktopFolder) => boolean): DesktopFolder[] {
  let recorded = false;
  const next = rows.map(row => {
    if (row.access !== "read" || !due(row)) return row;
    try {
      const identity = folderIdentity(row.folder);
      recorded ||= identity !== row.identity;
      return { ...row, identity };
    } catch {
      return row; // unavailable now: statusProblem names it
    }
  });
  if (recorded) save(key, next);
  return next;
}

/** At each launch or change, take the directories shared to read as they are
 * now: a volume gets another device number each time it is mounted. An edit
 * share is allowed again by the person instead (sharedFolderRetry). */
export function renewReadFolders(key: string, rows: DesktopFolder[]): DesktopFolder[] {
  return stillSaved(key, rows) ? recordReadFolders(key, rows, () => true) : rows;
}

export function desktopSharedFolder(key: string): string | null {
  return desktopFolders(key)[0]?.folder ?? null;
}

function withdrawals(key: string): string[] {
  return (choices()[key] ?? []).filter(row => row.access === "withdrawn").map(row => row.folder);
}

function save(key: string, rows: DesktopFolder[], withdrawn = withdrawals(key)) {
  const all = choices();
  // Letting a folder be edited again ends its withdrawal.
  const pending = [...new Set(withdrawn)].filter(folder => !rows.some(row => row.folder === folder && row.access === "edit"));
  const saved: SavedRow[] = [...rows, ...pending.map(folder => ({ folder, access: "withdrawn" as const }))];
  if (saved.length) all[key] = saved;
  else delete all[key];
  writeFileAtomic(file(), JSON.stringify(all), { mode: 0o600 });
}

export function setDesktopSharedFolder(key: string, folder: string | null): void {
  let identity: string | undefined;
  if (folder) {
    try { identity = folderIdentity(folder); } catch { /* keep unavailable choices visible */ }
  }
  save(key, folder ? [{ folder, access: "read", guest: SHARED_FOLDER_GUEST, identity }] : [], []);
}

/** Whether this desktop may write in a folder, or was not confirmed without
 * that right yet. */
export function desktopMayEdit(key: string): boolean {
  return (choices()[key] ?? []).some(row => row.access !== "read");
}

/** Every engine confirmed that the desktop is gone, and its mounts with it. */
export function settleWithdrawals(key: string): void {
  if (withdrawals(key).length) save(key, desktopFolders(key), []);
}

const changedFolder = () => refusal("shared_folder_changed", "The shared folder changed. Choose it again.");
const CHOOSE_AGAIN = "Choose the shared folder again to let this desktop edit it";

/** An edit share whose directory is not the saved one, or was saved without it. */
const editToAllow = (rows: DesktopFolder[]) => rows.find(row => row.access === "edit" && staleFolder([row]));

export function chooseAgainProblem(rows: DesktopFolder[]): string | null {
  const row = editToAllow(rows);
  return row ? sharedFolderProblem(row.folder) ?? CHOOSE_AGAIN : null;
}

const staleRefusal = (rows: DesktopFolder[]) =>
  rows.some(row => row.access === "edit" && !row.identity) ? refusal("shared_folder_choose_again", CHOOSE_AGAIN) : changedFolder();

/** The folder change the person can send again to put this desktop right. */
export function sharedFolderRetry(key: string): { folder: string; change: FolderChange } | null {
  const rows = desktopFolders(key);
  const [folder] = withdrawals(key);
  if (folder) return { folder, change: rows.some(item => item.folder === folder) ? "read" : "remove" };
  const row = editToAllow(rows);
  return row ? { folder: row.folder, change: "edit" } : null;
}

// Do not turn an alias or a traversal into a new edit grant by resolving it.
function folderIdentity(folder: string): string {
  try {
    const stat = lstatSync(folder, { bigint: true });
    if (stat.isDirectory() && !sharedFolderProblem(folder)) {
      return `${stat.dev}:${stat.ino}`;
    }
  } catch { /* missing or replaced */ }
  throw changedFolder();
}

/** Whether a desktop may no longer be used with these folders. A folder to read
 * counts by its path: its identity is only compared within one launch. */
export function staleFolder(rows: DesktopFolder[]): boolean {
  return rows.some(row => row.access === "read" ? sharedFolderProblem(row.folder) !== null : movedFolder([row]));
}

function movedFolder(rows: DesktopFolder[]): boolean {
  try {
    return rows.some(row => folderIdentity(row.folder) !== row.identity);
  } catch {
    return true;
  }
}

function stillSaved(key: string, rows: DesktopFolder[]) {
  return JSON.stringify(desktopFolders(key)) === JSON.stringify(rows);
}

export function assertCurrentFolders(key: string, rows: DesktopFolder[]) {
  for (const row of rows) if (row.access === "read") assertSharedFolderAvailable(row.folder);
  if (!stillSaved(key, rows) || movedFolder(rows)) throw staleRefusal(rows);
}

function changed(rows: DesktopFolder[], folder: string | null, change?: FolderChange, pending: string[] = []): DesktopFolder[] {
  if (!change) rows = rows.slice(1);
  if (change === "remove") {
    const kept = rows.filter(row => row.folder !== folder);
    if (kept.length === rows.length && folder && pending.includes(folder)) return rows;
    if (kept.length === rows.length) throw changedFolder();
    return kept;
  }
  if (!folder) return rows;
  const access = change ?? "read";
  const prior = rows.find(row => row.folder === folder);
  const identity = access === "read" && prior?.access === "edit" ? prior.identity : folderIdentity(folder);
  if (prior) {
    return rows.map(row => row.folder === folder ? { ...row, access, identity } : row);
  }
  if (rows.some(row => insideFolderRoots(folder, [row.folder]) || insideFolderRoots(row.folder, [folder]))) {
    throw refusal("shared_folder_overlap", "Choose a folder outside existing shares");
  }
  let guest = SHARED_FOLDER_GUEST;
  for (let i = 2; rows.some(row => row.guest === guest); i++) guest = SHARED_FOLDER_GUEST + "-" + i;
  const added = { folder, access, guest, identity };
  return change ? [...rows, added] : [added, ...rows];
}

export type SharedFolderCheck = { ok: true; folder: string | null } | { ok: false; code: string; error: string };

/** What a person may share: an existing folder, by its real path. A mount
 * shows everything under it, so a folder that holds Sagax's own data or a
 * credential store is refused like one inside them. */
export function checkSharedFolder(input: unknown, home = homedir()): SharedFolderCheck {
  if (input === null) return { ok: true, folder: null };
  let folder: string;
  try {
    if (typeof input !== "string" || !isAbsolute(input.trim())) throw new Error("not a full path");
    folder = realpathSync.native(input.trim());
    if (!statSync(folder).isDirectory()) throw new Error("not a folder");
  } catch {
    return { ok: false, code: "shared_folder_missing", error: "Choose an existing folder of this computer, by its full path" };
  }
  const kept = [DATA_DIR, ...personalSecretPaths(home)];
  if (insideFolderRoots(folder, kept) || kept.some((path) => insideFolderRoots(path, [folder]))) {
    return { ok: false, code: "shared_folder_protected", error: "This folder holds Sagax's own data or saved sign-ins. Choose a folder without them" };
  }
  return { ok: true, folder };
}

/** Why a desktop cannot be created with this folder now: it was moved, or a
 * link put in its place leads elsewhere. */
export function sharedFolderProblem(folder: string | null): string | null {
  if (folder === null) return null;
  const checked = checkSharedFolder(folder);
  return checked.ok && checked.folder === folder
    ? null
    : "A folder shared with this desktop is not available. Choose it again or stop sharing it";
}

export function assertSharedFolderAvailable(folder: string | null): void {
  const problem = sharedFolderProblem(folder);
  if (problem) throw refusal("shared_folder_missing", problem);
}

export function appleFolderNeedsQuoting(folder: string | null): boolean {
  return folder !== null && /[",\n]/.test(folder);
}

/** Docker and Podman read --mount as one CSV record, so a comma or a quote in
 * the path is quoted. Apple container splits on every comma. The folder is
 * never relabelled and its owner never changed: it is the person's own. */
export function sharedFolderMountArgs(runtime: Runtime, folder: string | null | undefined, guest = SHARED_FOLDER_GUEST, access: FolderAccess = "read"): string[] {
  if (!folder) return [];
  if (access === "edit") folderIdentity(folder);
  let source = `source=${folder}`;
  if (appleFolderNeedsQuoting(folder)) {
    if (runtime === "container") throw refusal("shared_folder_missing", "Apple container cannot share a folder with a comma or a quote in its path");
    source = `"${source.replaceAll('"', '""')}"`;
  }
  return ["--mount", `type=bind,${source},target=${guest}${access === "read" ? ",readonly" : runtime === "docker" ? ",bind-recursive=disabled" : ""}`];
}

/** File sharing of an engine that runs in a virtual machine: the inode seen in
 * the desktop is the machine's own, never the folder's. */
const VM_FILE_SHARING = "fuse*|virtiofs|fakeowner|9p";

/** An engine on this computer's own kernel shows the folder's device and inode. */
const sameInode = ({ guest, identity }: DesktopFolder) => `case "$(awk -v root=${guest} '$5 == root { for (i = 7; i < NF; i++) if ($i == "-") { print $(i + 1); exit } }' /proc/self/mountinfo)" in ${VM_FILE_SHARING}) ;; *) [ "$(stat -c '%d:%i' ${guest})" = '${identity}' ] || exit 1 ;; esac`;

/** Run inside the mount namespace before a desktop that may edit starts,
 * including on restart. Never interpolate host paths into this command. A folder
 * to read is compared by markFolders at each launch instead: this command is
 * fixed when the desktop is created, and its device number is not. */
export function editMountChecks(rows: DesktopFolder[], platform: NodeJS.Platform): string[] {
  return rows.flatMap(row => {
    const { guest, identity, access } = row;
    if (!identity || !/^\d+:\d+$/.test(identity) || !/^\/mnt\/shared(?:-\d+)?$/.test(guest)) throw changedFolder();
    if (access === "read") return [];
    const alone = `awk -v root=${guest} '$5 == root && $6 ~ /(^|,)rw(,|$)/ { ok++ } index($5, root "/") == 1 { nested++ } END { exit !(ok == 1 && !nested) }' /proc/self/mountinfo || exit 1`;
    return [...platform === "linux" ? [sameInode(row)] : [], alone];
  });
}

/** The marker files of the starts in progress. */
const marking = new Set<string>();
const unmark = (path: string) => {
  try { rmSync(path, { force: true }); } catch { /* the folder went away */ }
  marking.delete(path);
};

/** The proof that a desktop holds the folder it may edit is a file: written in
 * the folder under a name nobody knows before the mount, looked for from inside,
 * then removed. It holds where the inode seen in the desktop proves nothing (an
 * engine in a virtual machine). Nothing is ever written in a folder shared to
 * read: its inode is compared where it can be, on Linux. */
export function markFolders(rows: DesktopFolder[], platform: NodeJS.Platform) {
  const marked: { path: string; guest: string }[] = [];
  const remove = () => { for (const { path } of marked) unmark(path); };
  for (const { folder, guest, access } of rows) if (access === "edit") {
    const name = `.sagax-check-${randomBytes(16).toString("hex")}`;
    const path = join(folder, name);
    marked.push({ path, guest: `${guest}/${name}` });
    marking.add(path);
    try {
      writeFileSync(path, "", { flag: "wx", mode: 0o600 });
    } catch {
      remove();
      throw refusal("shared_folder_not_writable",
        "Sagax could not write in this folder, so the desktop cannot edit it. Check that you can change it, or share it to read only");
    }
  }
  const compared = platform === "linux" ? rows.filter(row => row.access === "read") : [];
  return {
    remove,
    /** `exec` runs a shell command in the desktop, as its programs' user. A
     * folder that user cannot open gives it nothing to read or write. */
    async confirm(exec: (script: string) => Promise<{ stdout: string }>): Promise<void> {
      if (!marked.length && !compared.length) return;
      const looks = [
        ...compared.map(row => `( ${sameInode(row)} ) || { echo changed; exit 0; }`),
        ...marked.map(({ guest }) => `[ ! -x ${guest.slice(0, guest.lastIndexOf("/"))} ] || [ -e ${guest} ] || exit 0`),
      ];
      const seen = await exec([...looks, "echo confirmed"].join("\n"))
        .catch(() => { throw marked.length ? sharedFolderNotSeen() : mountsUnconfirmed(); });
      const reply = seen.stdout.trim();
      if (reply !== "confirmed") throw marked.length && reply !== "changed" ? sharedFolderNotSeen() : changedFolder();
    },
  };
}

/** At the app's start, remove the marker files that a crash left in the shared
 * folders: that exact name, empty, and not of a start in progress. */
export async function sweepFolderMarks(): Promise<void> {
  const folders = new Set(Object.values(choices()).flat().map(row => row.folder));
  for (const folder of folders) {
    if (sharedFolderProblem(folder)) continue;
    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name);
      if (!/^\.sagax-check-[0-9a-f]{32}$/.test(name) || marking.has(path)) continue;
      try {
        const file = lstatSync(path);
        if (file.isFile() && file.size === 0) unmark(path);
      } catch { /* gone meanwhile */ }
    }
  }
}

/** Whether every mount at or under the folder is read-only, as the desktop
 * itself sees them (/proc/self/mountinfo): Podman, Docker before 25 or an
 * older kernel leaves another drive mounted inside the folder writable. */
export function sharedFolderIsSealed(mountinfo: string, { guest, access }: DesktopFolder): boolean {
  const mounts = mountinfo.split("\n").map((line) => line.split(" "))
    .filter(([, , , , point]) => point === guest || point?.startsWith(`${guest}/`));
  if (access === "edit") return mounts.length === 1 && mounts[0]?.[4] === guest && mounts[0]?.[5]?.split(",").includes("rw") === true;
  return mounts.some(fields => fields[4] === guest) && mounts.every((fields) => fields[5]?.split(",").includes("ro"));
}

export const sharedFolderNotSeen = () => refusal("shared_folder_not_seen",
  "The desktop does not see this folder, so it cannot edit it. Check that the container engine is allowed to share this folder, then try again");

const mountsUnconfirmed = () => refusal("shared_folder_unverified", "The desktop did not confirm its mounts");

export const sharedFolderUnverified = () =>
  refusal("shared_folder_unverified", "The desktop did not confirm removal of the old mounts");

export const sharedFolderWritable = () =>
  refusal("shared_folder_writable", "Your container runtime cannot make this folder read-only, because another drive is mounted inside it. Choose a folder without one");

/** Keep the person's choice and create the desktop again with it. A container's
 * mounts are fixed when it is created; its durable folder stays. */
export async function changeSharedFolder(
  target: LocalVmTarget,
  folder: string | null,
  deps: {
    status: (verifyAbsence?: boolean) => Promise<ContainerComputerStatus>;
    busy?: DesktopBusy;
    act: (action: Extract<LifecycleAction, "remove" | "run">) => Promise<ContainerComputerStatus>;
  },
  change?: FolderChange,
): Promise<ContainerComputerStatus> {
  const previous = renewReadFolders(target.key, desktopFolders(target.key));
  if (change === "read" && !previous.some(row => row.folder === folder)) {
    const checked = checkSharedFolder(folder);
    if (!checked.ok) throw Object.assign(new Error(checked.error), { status: 400, code: checked.code });
    folder = checked.folder;
  }
  const pending = withdrawals(target.key);
  const next = changed(previous, folder, change, pending);
  // Persist a withdrawal before any runtime call. Neither a failed removal
  // nor a failed restart may restore write access.
  const kept = next.filter(item =>
    previous.some(row => row.folder === item.folder && (row.access === "edit" || item.access === "read")));
  const lost = previous.filter(row =>
    !next.some(item => item.folder === row.folder && (row.access === "read" || item.access === "edit"))).map(row => row.folder);
  const revoking = folder === null || change === "remove" || lost.length > 0 ||
    (change === "read" && folder !== null && pending.includes(folder));
  if (revoking) save(target.key, kept, [...pending, ...lost]);
  if (deps.busy) throw desktopBusy(deps.busy);
  if (revoking) {
    // The folder that takes the place of a withdrawn one, once that is confirmed.
    const added = JSON.stringify(next) !== JSON.stringify(kept);
    const add = (runtime: Runtime | null) => {
      if (!stillSaved(target.key, kept)) throw changedFolder();
      if (movedFolder(next)) throw staleRefusal(next);
      if (runtime === "container") for (const row of next) sharedFolderMountArgs("container", row.folder);
      save(target.key, next);
    };
    const unverified = (): never => { throw sharedFolderUnverified(); };
    const before = await deps.status(true).catch(unverified);
    if (!before.daemonUp || before.container === "unknown") throw sharedFolderUnverified();
    if (before.container === "missing") {
      settleWithdrawals(target.key);
      if (!added) return before;
      add(before.runtime);
      return deps.status();
    }
    const result = await deps.act("remove").catch(unverified);
    if (result.runtime !== before.runtime || result.container !== "missing") throw sharedFolderUnverified();
    const confirmed = await deps.status(true).catch(unverified);
    if (!confirmed.daemonUp || confirmed.container !== "missing" ||
        before.available?.some(engine => !confirmed.available?.includes(engine))) throw sharedFolderUnverified();
    settleWithdrawals(target.key);
    if (added) add(before.runtime);
    if (before.container !== "running" || !before.image) return added ? deps.status() : confirmed;
    try {
      const started = await deps.act("run");
      if (started.container !== "running" || started.persistence !== "durable") throw sharedFolderUnverified();
      return started;
    } catch (error) {
      // The new share failed; the withdrawal stands.
      if (added && stillSaved(target.key, next)) save(target.key, kept);
      throw error;
    }
  }

  const before = await deps.status();
  if (!before.daemonUp) throw refusal("runtime_stopped", before.problem ?? "Start the container runtime first");
  if (before.container === "unknown") throw sharedFolderUnverified();
  const exists = before.container !== "missing";
  if (JSON.stringify(previous) === JSON.stringify(next) && (!exists || before.persistence === "durable")) return before;
  if (before.runtime === "container") for (const row of next) sharedFolderMountArgs("container", row.folder);
  // Another edit share to allow again: this change is saved, and the desktop
  // waits for that one (sharedFolderRetry).
  const waiting = next.filter(row => row.folder !== folder && editToAllow([row]));
  if (change && exists) await deps.act("remove");
  if (!stillSaved(target.key, previous) || movedFolder(next.filter(row => !waiting.includes(row)))) throw changedFolder();
  save(target.key, next);
  const running = before.container === "running" && before.image && !waiting.length;
  try {
    if (!exists) return await deps.status();
    const removed = change ? await deps.status() : await deps.act("remove");
    if (!running) return removed;
    const started = await deps.act("run");
    if (change && (started.container !== "running" || started.persistence !== "durable")) {
      throw mountsUnconfirmed();
    }
    return started;
  } catch (error) {
    // Sharing failed: back to the desktop the person had. Unsharing is never undone.
    if (folder !== null && stillSaved(target.key, next)) {
      save(target.key, previous);
      if (running) await deps.act("remove").then(() => deps.act("run")).catch(() => undefined);
    }
    throw error;
  }
}
