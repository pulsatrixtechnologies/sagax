// A turn's Antigravity child gets a home of its own under the engine profile.
// ~/.gemini still reaches the profile's sign-in folder, and ~/.agents/skills
// links only the person's skills this bot keeps on. One switched off has no
// link, so the engine neither lists nor loads it. Skills given to the bot
// (library, team) stay in the turn's own files and are not touched here.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readlinkSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { isSkillName } from "../../shared/skill-md.ts";
import { entryExistsWithoutFollowing } from "../skills/skill-folder.ts";
import { deniedNativeSkills } from "../skills/native-skill-choices.ts";

const BOT_KEY = /^[A-Za-z0-9_-]{1,128}$/;

/** The bot's own home inside its engine profile, so two bots on one instance never share skill links. */
export function antigravityAgentsHome(profileDirectory: string, botId: string): string {
  const key = BOT_KEY.test(botId) ? botId : createHash("sha256").update(botId).digest("hex").slice(0, 24);
  return join(profileDirectory, "agents-home", key);
}

function linkTarget(link: string): string | null {
  try {
    if (!lstatSync(link).isSymbolicLink()) return null;
    return resolve(dirname(link), readlinkSync(link));
  } catch {
    return null;
  }
}

/** A real directory. A file or a link holding the name is replaced so a refresh never writes through it. */
function realDirectory(path: string): void {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink() || !info.isDirectory()) unlinkSync(path);
  } catch {
    // Missing is the usual case.
  }
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

function linkFolder(target: string, link: string): void {
  const wanted = resolve(target);
  const current = linkTarget(link);
  if (current === wanted) return;
  if (current === null && entryExistsWithoutFollowing(link)) return;
  if (current !== null) unlinkSync(link);
  try {
    symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
  } catch {
    // A refresh that lost the race leaves the existing entry.
  }
}

/** Builds or refreshes the bot's home and returns it for the child's HOME and USERPROFILE. */
export function syncAntigravityAgentsHome(input: { profile: string; botId: string; personHome: string }): string {
  const home = antigravityAgentsHome(input.profile, input.botId);
  const skills = join(home, ".agents", "skills");
  realDirectory(home);
  realDirectory(join(home, ".gemini"));
  realDirectory(dirname(skills));
  realDirectory(skills);
  const acp = join(input.profile, "antigravity-acp");
  realDirectory(acp);
  linkFolder(acp, join(home, ".gemini", "antigravity-acp"));
  const personSkills = join(input.personHome, ".agents", "skills");
  const denied = new Set(deniedNativeSkills(input.botId).names);
  const wanted = new Map<string, string>();
  try {
    for (const name of readdirSync(personSkills)) {
      if (!isSkillName(name) || denied.has(name)) continue;
      const source = join(personSkills, name);
      try {
        if (statSync(source).isDirectory()) wanted.set(name, resolve(source));
      } catch {
        // Removed between the listing and the stat.
      }
    }
  } catch {
    // The person has no skills folder.
  }
  for (const name of readdirSync(skills)) {
    const link = join(skills, name);
    const current = linkTarget(link);
    if (current === null) continue;
    if (current === wanted.get(name)) {
      wanted.delete(name);
      continue;
    }
    try {
      unlinkSync(link);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  for (const [name, target] of wanted) {
    const link = join(skills, name);
    if (entryExistsWithoutFollowing(link)) continue;
    try {
      symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  return home;
}

/** What ~/.agents/skills holds, so a switch ends a pooled process that scanned the old set. */
export function antigravityAgentsSkillsFingerprint(home: string | undefined): string {
  const hash = createHash("sha256").update("\0agents-skills\0");
  if (home) {
    try {
      const skills = join(home, ".agents", "skills");
      for (const name of readdirSync(skills).sort()) {
        hash.update(name).update("\0");
        try {
          hash.update(readlinkSync(join(skills, name)));
        } catch {
          // A real directory is still part of the set, by name alone.
        }
        hash.update("\0");
      }
    } catch {
      // No skills directory yet.
    }
  }
  return hash.digest("hex");
}
