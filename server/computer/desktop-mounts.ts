// Which mounts a private desktop may have, as its runtime reports them:
// exactly the durable folder, writable, and the person's shared folder when
// there is one, with matching access (#9879). container-computer.ts reads the result as
// the desktop's persistence.
import { resolve } from "node:path";

import type { Runtime } from "./local-vm-target.ts";
import type { DesktopFolder } from "./desktop-shared-folder.ts";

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
 * there is one, with matching access: any other mount disqualifies the desktop. The
 * runtime lists mounts in no fixed order. */
export function dockerMountsAreSafe(
  mounts:
    | Array<{ Type?: string; Source?: string; Destination?: string; RW?: boolean }>
    | undefined,
  platform: NodeJS.Platform,
  expectedWorkspace: string,
  folders: DesktopFolder[] = [],
  runtime: Runtime = "docker",
): boolean {
  const bound = (destination: string, source: string) => mounts?.find((mount) =>
    mount.Type === "bind" && mount.Destination === destination &&
    (sameWorkspaceSource(mount.Source, platform, source) ||
      (runtime === "podman" && platform === "win32" && samePodmanWindowsWorkspaceSource(mount.Source, source))));
  const workspace = bound(VM_WORKSPACE_GUEST, expectedWorkspace);
  return Boolean(
    mounts?.length === 1 + folders.length &&
      workspace && workspace.RW !== false &&
      folders.every(row => bound(row.guest, row.folder)?.RW === (row.access === "edit")),
  );
}

export function appleMountsAreSafe(
  mounts: Array<{ source?: string; destination?: string; options?: string[] }> | undefined,
  platform: NodeJS.Platform,
  expectedWorkspace: string,
  folders: DesktopFolder[] = [],
): boolean {
  const bound = (destination: string, source: string) => mounts?.find((mount) =>
    mount.destination === destination && sameWorkspaceSource(mount.source, platform, source));
  const readOnly = (mount: { options?: string[] }) =>
    (mount.options ?? []).some((option) => option === "ro" || option === "readonly");
  const workspace = bound(VM_WORKSPACE_GUEST, expectedWorkspace);

  return Boolean(
    mounts?.length === 1 + folders.length &&
      workspace && !readOnly(workspace) &&
      folders.every(row => {
        const mount = bound(row.guest, row.folder);
        return mount && readOnly(mount) === (row.access === "read");
      }),
  );
}
