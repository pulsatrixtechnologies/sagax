// Which sealed root a path belongs to. content-at-rest.ts keeps the registry
// of roots; this module only spells a path and answers the relative path
// under one of them.
//
// The native realpath is used: the JS one can keep a short name while a
// reader passes the long name. A Windows extended-length prefix is removed,
// because path.relative treats it as a different root and a sealed file
// would then be read as its ciphertext.
import { realpathSync } from "node:fs";
import { relative, sep } from "node:path";

const realRoots = new Map<string, string>();

/** `\\?\` and `\\?\UNC\` prefixes from a native realpath. `path.relative` treats
 * them as a different root, so a sealed file would be read as its ciphertext. */
function stripExtended(path: string): string {
  if (path.startsWith("\\\\?\\UNC\\")) return `\\\\${path.slice(8)}`;
  if (path.startsWith("\\\\?\\")) return path.slice(4);
  return path;
}

function realDir(dir: string): string {
  let real = realRoots.get(dir);
  if (real === undefined) {
    // native, not the JS realpath: on Windows the JS one keeps an 8.3 short
    // name while readers pass the long name from fs.promises.realpath.
    try { real = stripExtended(realpathSync.native(dir)); } catch { return dir; }
    realRoots.set(dir, real);
  }
  return real;
}

function under(dir: string, path: string): string | null {
  const rel = relative(dir, path);
  return rel && !rel.startsWith("..") && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel) ? rel.split(sep).join("/") : null;
}

/** The root a path is in, by its spelling or by the root's real path (a
 * caller that resolved links, /var and /private/var on macOS, or an 8.3
 * short name beside the long name on Windows). */
export function rootOfPath<T extends { dir: string }>(
  path: string,
  roots: readonly T[],
): { root: T; relativePath: string } | null {
  const spelled = process.platform === "win32" ? stripExtended(path) : path;
  for (const root of roots) {
    const real = realDir(root.dir);
    const rel = under(root.dir, path) ?? under(real, path)
      ?? (spelled === path ? null : under(root.dir, spelled) ?? under(real, spelled));
    if (rel) return { root, relativePath: rel };
  }
  return null;
}
