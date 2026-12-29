import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

import { assertIsolatedDataDir } from "../../server/testing/isolated-data-dir.ts";

const realHome = homedir();

function check(target: unknown) {
  // Atomic saves write through a descriptor already checked at open.
  if (typeof target === "number") return;
  let path = resolve(target instanceof URL ? fileURLToPath(target) : String(target));
  // Resolve symlinks even when the leaf has yet to be created.
  while (!existsSync(path) && dirname(path) !== path) path = dirname(path);
  assertIsolatedDataDir(path, realHome);
}

// Guard both sides of a rename and the destination of a copy. Leave reads
// alone so fixtures and source files can still be loaded from the checkout.
function guarded(fs: object) {
  const result = { ...fs };
  for (const [name, operation] of Object.entries(fs)) {
    const action = name.replace(/Sync$/, "");
    if (![
      "writeFile", "appendFile", "mkdir", "mkdtemp", "chmod", "truncate", "createWriteStream",
      "rm", "rmdir", "unlink", "rename", "open", "copyFile", "cp", "link", "symlink",
    ].includes(action)) continue;
    Object.assign(result, {
      [name]: (...args: unknown[]) => {
        const read = action === "open" && [undefined, "r", "rs", 0].includes(args[1] as string | number);
        if (!read && !["copyFile", "cp", "symlink"].includes(action)) check(args[0]);
        if (["rename", "copyFile", "cp", "link", "symlink"].includes(action)) check(args[1]);
        return Reflect.apply(operation, fs, args);
      },
    });
  }
  return result;
}

vi.doMock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const api = { ...guarded(fs), promises: guarded(fs.promises) };
  return { ...api, default: api };
});

vi.doMock("node:fs/promises", async (original) => {
  const api = guarded(await original<typeof import("node:fs/promises")>());
  return { ...api, default: api };
});
