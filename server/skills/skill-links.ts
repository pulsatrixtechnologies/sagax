import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { PersonalSkills } from "./personal-skills.ts";
import { installLibrarySkill, readSkillLibraryIndex, setPersonalLink, type SkillLibraryEntry } from "./skill-library.ts";
import { readFileNoFollow } from "./native-skills.ts";
import { afterBotSkillRemoved } from "./skill-person-edit.ts";
import { listMigratableSkills, readSkillFile, removeSkill } from "./skills.ts";
import { notePluginFolderChanged } from "../sandbox/sandbox-plugin-digests.ts";

export function linked(entry: SkillLibraryEntry | undefined, bot: string) {
  const links = entry?.links;
  return !links || (links.mode === "only") === links.bots.includes(bot);
}

function savePrivate(root: string, bot: string, name: string) {
  const copy = listMigratableSkills(bot).find(s => s.name === name);
  const instructions = readSkillFile(bot, name);
  if (!copy?.intact || !copy.directory || !instructions || copy.package || copy.source.startsWith("org:")) {
    return { error: "This skill cannot be saved to your library." };
  }
  const files = [];
  for (const path of copy.files ?? []) {
    const content = readFileNoFollow(join(copy.directory, path));
    if (!content) return { error: "Could not read the supporting file." };
    files.push({ path, content, executable: Boolean(lstatSync(join(copy.directory, path)).mode & 0o100) });
  }
  const saved = installLibrarySkill({
    root, name, instructions, source: copy.source, files, github: copy.github,
    license: copy.license, compatibility: copy.compatibility,
    warnings: copy.warnings, skippedFiles: copy.skippedFiles, template: copy.template,
    reviewState: copy.enabled ? "approved" : "disabled", links: { mode: "only", bots: [] },
  });
  if ("error" in saved) return saved;
  const stored = readSkillLibraryIndex(root)[name];
  if (!stored || stored.sha256 !== copy.sha256 || stored.filesSha256 !== copy.filesSha256 ||
      saved.enabled !== copy.enabled) {
    return { error: "The saved skill differs from this bot's copy." };
  }
  return { ok: true };
}

/** Private copies are retired only after both the library and the reference have committed. */
export function changePersonalLink(
  library: PersonalSkills, person: string, bot: string, name: string, action: "private" | "me" | "attach",
) {
  const root = library.root(person);
  try {
    if (action === "private") {
      const saved = savePrivate(root, bot, name);
      if ("error" in saved) return saved;
      library.reference(person, name, name);
    } else if (!library.list(person).some(s => s.name === name)) {
      return { error: "No such personal skill." };
    }
    if (action === "attach" && listMigratableSkills(bot).some(s => s.name === name)) {
      return { error: "This bot already has a private skill with this name." };
    }
    const result = setPersonalLink(root, name, { bot, attach: action === "attach" });
    if ("error" in result) return result;
    if (action === "private") {
      const removed = removeSkill(bot, name);
      if ("error" in removed) return removed;
      afterBotSkillRemoved(bot, name);
    }
    notePluginFolderChanged(root);
    return { ok: true };
  } catch {
    return { error: action === "attach" ? "Could not attach this library skill to the bot." : "Could not save the skill in your library." };
  }
}
