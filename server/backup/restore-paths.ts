import { isAbsolute, posix } from "node:path";
import { record } from "./workspace-backup-policy.ts";

/** Join with `/`. `path.join` on Windows rewrites a POSIX working folder to backslashes. */
function restoredJoin(root: string, suffix: string): string {
  return posix.join(root.replaceAll("\\", "/").replace(/\/$/, ""), suffix);
}

export function validRelative(path: string): boolean {
  return !!path && path.length <= 4096 && !isAbsolute(path) && !/[\\\0:]/.test(path) &&
    path.split("/").every((part) => !!part && part !== "." && part !== ".." && !/[. ]$/.test(part) &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

const homeKinds = [/^\/home\/[^/]+$/, /^\/Users\/[^/]+$/, /^[a-z]:\/Users\/[^/]+$/i];

// Only default data directories identify the user's home reliably.
function movedHome(source: string, destination: string): [string, string] | undefined {
  const from = source.replaceAll("\\", "/").match(/^(.+)\/\.sagax$/)?.[1];
  const to = destination.replaceAll("\\", "/").match(/^(.+)\/\.sagax$/)?.[1];
  if (!from || !to || !homeKinds.some(kind => kind.test(from) && kind.test(to))) return;
  const same = from.startsWith("/home/") ? from === to : from.toLowerCase() === to.toLowerCase();
  if (!same) return [from, to];
}

function relativeSuffix(path: string, root: string): string | undefined {
  const prefix = path.slice(0, root.length);
  const matches = /^[a-z]:\//i.test(root) ? prefix.toLowerCase() === root.toLowerCase() : prefix === root;
  if (!matches || (path.length > root.length && path[root.length] !== "/")) return;
  return path.slice(root.length + 1);
}

export function rebasePath(value: string, source: string, destination: string): string {
  const path = value.replaceAll("\\", "/");
  const root = source.replaceAll("\\", "/").replace(/\/$/, "");
  const data = relativeSuffix(path, root);
  if (data !== undefined) {
    if (!data) return destination;
    return validRelative(data) ? restoredJoin(destination, data) : value;
  }
  const homes = movedHome(root, destination);
  if (!homes) return value;
  const suffix = relativeSuffix(path, homes[0]);
  if (suffix === undefined) return value;
  // Working folders are not archive entries. A Unix directory may be named con.
  if (suffix && (suffix.includes("\0") || suffix.split("/").some(part => !part || part === "." || part === ".."))) return value;
  return restoredJoin(homes[1], suffix);
}

const PATH_KEYS = new Set(["cwd", "pinnedCwd", "workspace", "configDir", "profileDirectory", "agentDir", "dataDir", "home", "cli", "path", "filePath", "localPath"]);
export function rebaseFields(value: unknown, source: string, destination: string): void {
  if (Array.isArray(value)) { for (const item of value) rebaseFields(item, source, destination); }
  else if (record(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (PATH_KEYS.has(key) && typeof item === "string") value[key] = rebasePath(item, source, destination);
      else if (typeof item === "object") rebaseFields(item, source, destination);
    }
  }
}
