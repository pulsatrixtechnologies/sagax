import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { tableNameFrom } from "./identifiers.ts";
import { DataFailure } from "./types.ts";

const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const isUnder = (child: string, root: string) => same(child, root) || (process.platform === "win32" ? child.toLowerCase().startsWith(`${root.toLowerCase()}${sep}`) : child.startsWith(`${root}${sep}`));

/** The deepest existing ancestor's real path joined with the rest, so a
 * symlink inside an allowed folder cannot lead the file out of it. */
function realIntent(path: string): string {
  let dir = path;
  const rest: string[] = [];
  while (!existsSync(dir)) {
    const parent = dirname(dir);
    if (parent === dir) return path;
    rest.unshift(basename(dir));
    dir = parent;
  }
  return join(realpathSync.native(dir), ...rest);
}

const pendingExportPaths = new Set<string>();
function exportPathKey(path: string): string {
  const real = realIntent(path);
  return process.platform === "win32" ? real.toLowerCase() : real;
}

/** Resolve an export destination inside the allowed roots and create its parent directory. */
export function resolveExportPath(roots: string[], requested: string | undefined, stem: string, ext: string): string {
  const allowed = roots.filter((root) => root && isAbsolute(root)).map((root) => resolve(root));
  if (!allowed.length) throw new DataFailure({ code: "invalid_input", message: "There is no folder to export into on this computer." });
  let target: string;
  if (!requested) {
    target = join(allowed[0]!, `${tableNameFrom(stem)}.${ext}`);
  } else {
    const expanded = requested.startsWith("~/") || requested === "~" ? join(homedir(), requested.slice(1)) : requested;
    target = resolve(isAbsolute(expanded) ? expanded : join(allowed[0]!, expanded));
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, `${tableNameFrom(stem)}.${ext}`);
    else if (!extname(target)) target = `${target}.${ext}`;
  }
  const intent = realIntent(target);
  if (!allowed.some((root) => isUnder(intent, realIntent(root)))) {
    throw new DataFailure({
      code: "invalid_input",
      message: `${requested ?? target} is outside the folders an export may use.`,
      hint: `Export into ${allowed.join(" or ")}.`,
    });
  }
  // The same file again gets a numbered name rather than a silent overwrite.
  // Names reserved by an in-flight write also count, so two concurrent exports do not collide.
  let unique = target;
  for (let n = 2; existsSync(unique) || pendingExportPaths.has(exportPathKey(unique)); n++) unique = join(dirname(target), `${basename(target, extname(target))}-${n}${extname(target)}`);
  mkdirSync(dirname(unique), { recursive: true });
  return unique;
}

export async function atExportPath<T>(
  roots: string[], requested: string | undefined, stem: string, ext: string, write: (path: string) => Promise<T>,
): Promise<T> {
  const path = resolveExportPath(roots, requested, stem, ext);
  const key = exportPathKey(path);
  // Rendering and COPY both await before creating the file; another export must
  // not choose the same destination in that interval, even through a symlink.
  pendingExportPaths.add(key);
  try {
    return await write(path);
  } finally {
    pendingExportPaths.delete(key);
  }
}
