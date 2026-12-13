// A library skill's rename, safe to interrupt. The library notes each rename here before it touches anything, and the
// note stays until whoever holds the links to the skill (the bots assigned it, a person's references) has moved them to
// the new name. A note still there the next time the library is used means a rename stopped part way:
// settleLibrarySkillRenames (skill-library.ts) then finishes it, or undoes it when the library never took the new name.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { isSkillName } from "../../shared/skill-md.ts";

export interface SkillRename { from: string; to: string }

const notePath = (root: string) => join(root, "rename-pending.json");

/** The renames not settled yet, oldest first. Every one but the last is in the library's index: a later rename only
 * starts once the one before it is. A note that does not read as renames is none, and goes. */
export function pendingSkillRenames(root: string): SkillRename[] {
  let raw: string;
  try { raw = readFileSync(notePath(root), "utf8"); } catch { return []; }
  try {
    const noted: unknown = JSON.parse(raw);
    if (Array.isArray(noted) && noted.length && noted.every((entry) => isSkillName(entry?.from) && isSkillName(entry?.to) && entry.from !== entry.to)) {
      return noted.map((entry: SkillRename) => ({ from: entry.from, to: entry.to }));
    }
  } catch { /* not JSON: cleared below */ }
  endSkillRenames(root);
  return [];
}

/** Notes a rename that is about to start, after the ones still waiting. */
export function beginSkillRename(root: string, rename: SkillRename): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileAtomic(notePath(root), `${JSON.stringify([...pendingSkillRenames(root), rename])}\n`, { mode: 0o600 });
}

/** Every noted rename is settled. */
export function endSkillRenames(root: string): void {
  rmSync(notePath(root), { force: true });
}
