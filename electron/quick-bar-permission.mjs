import { posix as path } from "node:path";
import { appHandlerPath } from "./oidc-system-sign-in.cjs";
import { permissionEntry } from "./os-permissions.mjs";

// Use the macOS product version (process.getSystemVersion()), not the kernel release.
function controlList(version) {
  const match = /^(\d+)(?:\.(\d+))?(?:\.\d+)?$/.exec(version);
  const major = Number(match?.[1]);
  const minor = Number(match?.[2] ?? 0);
  if (major > 27 || (major === 27 && minor >= 3)) return "override";
  if (major === 27) return "deviceControl";
  return "accessibility";
}

// The settings fallback stays available even when the list refuses a drop.
export function quickBarPermissions(platform, version) {
  if (platform !== "darwin") return [];
  return [
    { id: "accessibility", list: controlList(version) },
    { id: "screen", list: "screen" },
  ].map(({ id, list }) => ({ id, list, pane: permissionEntry(platform, id).pane }));
}

// Main supplies app.isPackaged and process.execPath. Never take a path from IPC.
export function quickBarDragBundle(platform, isPackaged, execPath) {
  if (platform !== "darwin" || !isPackaged) return null;
  const bundle = appHandlerPath(execPath, platform);
  if (!bundle || !path.isAbsolute(bundle) || path.normalize(execPath) !== execPath) return null;
  return execPath === path.join(bundle, "Contents", "MacOS", path.basename(execPath)) ? bundle : null;
}
