// One more folder of this computer that a person shares, read-only, with one
// private desktop (#9879). The choice is kept per desktop (LocalVmTarget.key),
// and container-computer.ts mounts it in that desktop alone: a desktop whose
// mounts are not exactly its own choice is never started or used.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { personalSecretPaths } from "../../electron/personal-secret-paths.mjs";
import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { insideFolderRoots } from "../people/member-folders.ts";
import type { ContainerComputerStatus, LifecycleAction, Runtime } from "./container-computer.ts";
import type { LocalVmTarget } from "./local-vm-target.ts";

/** Where the folder is in the desktop, outside the home its programs write. */
export const SHARED_FOLDER_GUEST = "/mnt/shared";

/** Paths of this computer: never exported (workspace-backup-policy.ts). */
export const SHARED_FOLDERS_FILE = "desktop-shared-folders.json";
const file = () => join(DATA_DIR, SHARED_FOLDERS_FILE);

const refusal = (code: string, message: string) => Object.assign(new Error(message), { status: 409, code });

/** An unreadable file shares nothing. */
function choices(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(readFileSync(file(), "utf8"));
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === "string" && isAbsolute(entry[1])));
  } catch {
    return {};
  }
}

export function desktopSharedFolder(targetKey: string): string | null {
  return choices()[targetKey] ?? null;
}

export function setDesktopSharedFolder(targetKey: string, folder: string | null): void {
  const { [targetKey]: current, ...others } = choices();
  if ((current ?? null) === folder) return;
  writeFileAtomic(file(), JSON.stringify(folder === null ? others : { ...others, [targetKey]: folder }), { mode: 0o600 });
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
    : `The folder shared with this desktop is not available: ${folder}. Choose it again or stop sharing it`;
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
export function sharedFolderMountArgs(runtime: Runtime, folder: string | null | undefined): string[] {
  if (!folder) return [];
  let source = `source=${folder}`;
  if (appleFolderNeedsQuoting(folder)) {
    if (runtime === "container") throw refusal("shared_folder_missing", "Apple container cannot share a folder with a comma or a quote in its path");
    source = `"${source.replaceAll('"', '""')}"`;
  }
  return ["--mount", `type=bind,${source},target=${SHARED_FOLDER_GUEST},readonly`];
}

/** Whether every mount at or under the folder is read-only, as the desktop
 * itself sees them (/proc/self/mountinfo): Podman, Docker before 25 or an
 * older kernel leaves another drive mounted inside the folder writable. */
export function sharedFolderIsSealed(mountinfo: string): boolean {
  const mounts = mountinfo.split("\n").map((line) => line.split(" "))
    .filter(([, , , , point]) => point === SHARED_FOLDER_GUEST || point?.startsWith(`${SHARED_FOLDER_GUEST}/`));
  return mounts.length > 0 && mounts.every((fields) => fields[5]?.split(",").includes("ro"));
}

export const sharedFolderWritable = () =>
  refusal("shared_folder_writable", "Your container runtime cannot make this folder read-only, because another drive is mounted inside it. Choose a folder without one");

/** Keep the person's choice and create the desktop again with it. A container's
 * mounts are fixed when it is created; its durable folder stays. */
export async function changeSharedFolder(
  target: LocalVmTarget,
  folder: string | null,
  deps: {
    status: () => Promise<ContainerComputerStatus>;
    act: (action: Extract<LifecycleAction, "remove" | "run">) => Promise<ContainerComputerStatus>;
  },
): Promise<ContainerComputerStatus> {
  const before = await deps.status();
  const previous = desktopSharedFolder(target.key);
  const exists = before.container !== "missing";
  if (previous === folder && (!exists || before.persistence === "durable")) return before;
  if (folder !== null && !before.daemonUp) throw refusal("runtime_stopped", before.problem ?? "Start the container runtime first");
  if (before.runtime === "container") sharedFolderMountArgs(before.runtime, folder);
  setDesktopSharedFolder(target.key, folder);
  if (!before.daemonUp || !exists) return deps.status();
  const running = before.container === "running" && before.image;
  try {
    const removed = await deps.act("remove");
    return running ? await deps.act("run") : removed;
  } catch (error) {
    // Sharing failed: back to the desktop the person had. Unsharing is never undone.
    if (folder !== null) {
      setDesktopSharedFolder(target.key, previous);
      if (running) await deps.act("remove").then(() => deps.act("run")).catch(() => undefined);
    }
    throw error;
  }
}
