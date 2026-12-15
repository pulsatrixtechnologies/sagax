// A marketplace plugin's folder copied into place without links, git metadata
// or macOS metadata: the async copy an install or an update makes, and the
// synchronous one the one-time migration (`adopt`) makes. Moved out of
// server/plugins/plugin-marketplaces.ts (its size pin, D-20261206-086).
import { cpSync, existsSync, lstatSync, mkdirSync, rmSync, statSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { withoutMacMetadata } from "../mac-metadata.ts";
import { notePluginFolderChanged } from "../sandbox/sandbox-plugin-digests.ts";
import { BotPluginError } from "./plugin-sources.ts";
import { copyTreeAsync } from "./plugin-tree-copy.ts";

/** Copy a plugin folder without links or git metadata, file after file
 * without holding the loop (a plugin of hundreds of files). */
export async function copyPlain(from: string, to: string): Promise<void> {
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new BotPluginError("The plugin's folder is missing from its repository.", "invalid_plugin", 422);
  await rm(to, { recursive: true, force: true });
  notePluginFolderChanged(to);
  await mkdir(join(to, ".."), { recursive: true });
  await copyTreeAsync(from, to, (path) => withoutMacMetadata(path));
}

/** The same copy for the one-time migration (`adopt`), which is synchronous. */
export function copyPlainSync(from: string, to: string): void {
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new BotPluginError("The plugin's folder is missing from its repository.", "invalid_plugin", 422);
  rmSync(to, { recursive: true, force: true });
  notePluginFolderChanged(to);
  mkdirSync(join(to, ".."), { recursive: true });
  cpSync(from, to, { recursive: true, dereference: false, filter: (path) => plainCopyPath(path, lstatSync(path).isSymbolicLink()) });
}

// #3063: macOS metadata (`._*`, `.DS_Store`) never reaches an engine
function plainCopyPath(path: string, isLink: boolean): boolean {
  return withoutMacMetadata(path) && !isLink && !path.split(/[\\/]/).includes(".git");
}
