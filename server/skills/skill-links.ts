import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { PersonalSkills } from "./personal-skills.ts";
import { installLibrarySkill, listLibrarySkills, readSkillLibraryIndex, setPersonalLink, type LibrarySkillListing } from "./skill-library.ts";
import { setNativeSkillWithShared, turnedOffWithShared } from "./native-skill-choices.ts";
import { readFileNoFollow } from "./native-skills.ts";
import { afterBotSkillRemoved } from "./skill-person-edit.ts";
import { listMigratableSkills, listSkills, readSkillFile, removeSkill } from "./skills.ts";
import { notePluginFolderChanged } from "../sandbox/sandbox-plugin-digests.ts";

import { linked } from "./skill-visibility.ts";

export { linked };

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

/** #9759: a shared skill (the person's own or the installation library's) on or off for one bot, by that bot's link
 * alone: the skill's own state and the other bots stay as they are. Only an approved skill is turned on. Null when
 * the name is not a shared skill for this bot (its own copy, or one its engine loads that no shared skill was hiding). */
export function setSharedSkillForBot(args: {
  bot: { id: string; assignedSkills?: readonly string[] };
  name: string;
  enabled: boolean;
  /** The person's own library, when the caller is the bot's owner. */
  mine?: { library: PersonalSkills; person: string };
  engineLoadsIt: boolean;
  assign: (skills: string[]) => void;
}): { skill: LibrarySkillListing } | { error: string } | null {
  const { bot, name, enabled, mine } = args;
  if (listSkills(bot.id).some(s => s.name === name)) return null;
  const personal = mine?.library.list(mine.person).find(s => s.name === name);
  const shared = listLibrarySkills().find(s => s.name === name);
  const isLinked = Boolean(mine && personal && linked(readSkillLibraryIndex(mine.library.root(mine.person))[name], bot.id));
  const assigned = bot.assignedSkills ?? [];
  const isAssigned = assigned.includes(name);
  const skill = [personal, shared].find(s => s?.enabled) ?? personal ?? shared;
  const comesBack = enabled && turnedOffWithShared(bot.id, name);
  if (!skill || (args.engineLoadsIt && !isLinked && !isAssigned && !comesBack)) return null;
  if (enabled && !skill.enabled) return { error: `The skill "${name}" is not approved, so it stays off.` };
  const usesPersonal = skill === personal;
  // Off drops both links: the person's copy hides the library's of the same name.
  if (mine && personal && (enabled ? usesPersonal && !isLinked : isLinked)) {
    const changed = changePersonalLink(mine.library, mine.person, bot.id, name, enabled ? "attach" : "me");
    if ("error" in changed) return { error: changed.error ?? "The skill could not be changed for this bot." };
  }
  if (enabled ? !usesPersonal && !isAssigned : isAssigned) {
    args.assign(enabled ? [...assigned, name] : assigned.filter(other => other !== name));
  }
  // The engine's own skill of that name would otherwise take over once the link is gone.
  if (enabled ? comesBack : args.engineLoadsIt) setNativeSkillWithShared(bot.id, name, enabled);
  return { skill: { ...skill, enabled } };
}
