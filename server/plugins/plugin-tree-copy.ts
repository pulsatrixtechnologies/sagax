// A plugin's folder copied without holding the loop and without the cost of
// `fs.cp` with an async filter (one stat per file through the filter made a
// tree of 2,000 files take many seconds, and far longer on a slow disk): the
// folders are read with their entry kinds, the files copied a few at a time.
// Links and git metadata are left out, as the plugin copies always did. What
// such a copy wrote is removed the same way it was written: as one tree.
import { rmSync } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

const AT_ONCE = 16;

/** `keep` is asked for each path (and each folder) before it is copied. */
export async function copyTreeAsync(from: string, to: string, keep: (path: string) => boolean): Promise<void> {
  await mkdir(to, { recursive: true });
  const files: Array<[string, string]> = [];
  const folders: Array<[string, string]> = [[from, to]];
  while (folders.length) {
    const [source, target] = folders.pop()!;
    for (const entry of await readdir(source, { withFileTypes: true })) {
      const path = join(source, entry.name);
      if (entry.isSymbolicLink() || entry.name === ".git" || !keep(path)) continue;
      if (entry.isDirectory()) {
        await mkdir(join(target, entry.name), { recursive: true });
        folders.push([path, join(target, entry.name)]);
      } else if (entry.isFile()) {
        files.push([path, join(target, entry.name)]);
      }
    }
  }
  // A copy that failed takes no further file, but never abandons one already
  // started: every started copy lands before this answers (#3635). Its caller
  // removes this tree or puts it in place of an installed copy as soon as it
  // does, and on Windows a copy still in flight is a file the removal will not
  // let go of: the removal fails and a half written copy stays beside the
  // installed plugin.
  let next = 0;
  let failure: { error: unknown } | undefined;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => {
    while (!failure && next < files.length) {
      const [source, target] = files[next++]!;
      try {
        await copyFile(source, target);
      } catch (error) {
        failure ??= { error };
      }
    }
  }));
  if (failure) throw failure.error;
}

/** Remove a tree a plugin copy wrote. Windows can still hold one of its files
 * a beat after the copy closed it, and a removal that fails there leaves a
 * half written copy beside the installed plugin: retry it (#5971). */
export function removeCopiedTree(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
