// Which mounts a private desktop may have, as its runtime reports them:
// exactly the durable folder, writable, and the person's shared folder when
// there is one, read-only (#9879). container-computer.ts reads the result as
// the desktop's persistence.
import { resolve } from "node:path";

import type { Runtime } from "./container-computer.ts";
import { SHARED_FOLDER_GUEST } from "./desktop-shared-folder.ts";

/** The durable folder in the desktop. */
export const VM_WORKSPACE_GUEST = "/home/cua/workspace";

function sameWorkspaceSource(
  source: string | undefined,
  platform: NodeJS.Platform,
  expectedWorkspace: string,
): boolean {
  if (!source) return false;
  const actual = resolve(source);
  const expected = resolve(expectedWorkspace);
  return platform === "win32" ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
}

/** Podman Machine exposes a Windows bind source through its WSL mount path.
 * Accept only the exact drive/path translation; no parent or prefix match. */
function samePodmanWindowsWorkspaceSource(source: string | undefined, expectedWorkspace: string): boolean {
  if (!source) return false;
  const match = expectedWorkspace.match(/^([A-Za-z]):[\\/](.+)$/);
  if (!match) return false;
  const expected = `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll("\\", "/")}`;
  const actual = source.replaceAll("\\", "/");
  return actual.toLowerCase() === expected.toLowerCase();
}

/** Exactly the durable folder, writable, and the person's shared folder when
 * there is one, read-only: any other mount disqualifies the desktop. The
 * runtime lists mounts in no fixed order. */
export function dockerMountsAreSafe(
  mounts:
    | Array<{ Type?: string; Source?: string; Destination?: string; RW?: boolean }>
    | undefined,
  platform: NodeJS.Platform,
  expectedWorkspace: string,
  sharedFolder: string | null,
  runtime: Runtime = "docker",
): boolean {
  const bound = (destination: string, source: string) => mounts?.find((mount) =>
    mount.Type === "bind" && mount.Destination === destination &&
    (sameWorkspaceSource(mount.Source, platform, source) ||
      (runtime === "podman" && platform === "win32" && samePodmanWindowsWorkspaceSource(mount.Source, source))));
  const workspace = bound(VM_WORKSPACE_GUEST, expectedWorkspace);
  return Boolean(
    mounts?.length === (sharedFolder ? 2 : 1) &&
      workspace && workspace.RW !== false &&
      (!sharedFolder || bound(SHARED_FOLDER_GUEST, sharedFolder)?.RW === false),
  );
}

export function appleMountsAreSafe(
  mounts: Array<{ source?: string; destination?: string; options?: string[] }> | undefined,
  platform: NodeJS.Platform,
  expectedWorkspace: string,
  sharedFolder: string | null,
): boolean {
  const bound = (destination: string, source: string) => mounts?.find((mount) =>
    mount.destination === destination && sameWorkspaceSource(mount.source, platform, source));
  const readOnly = (mount: { options?: string[] }) =>
    (mount.options ?? []).some((option) => option === "ro" || option === "readonly");
  const workspace = bound(VM_WORKSPACE_GUEST, expectedWorkspace);
  const shared = sharedFolder ? bound(SHARED_FOLDER_GUEST, sharedFolder) : undefined;
  return Boolean(
    mounts?.length === (sharedFolder ? 2 : 1) &&
      workspace && !readOnly(workspace) &&
      (!sharedFolder || (shared && readOnly(shared))),
  );
}
