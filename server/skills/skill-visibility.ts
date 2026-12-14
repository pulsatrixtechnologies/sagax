import type { SkillLibraryEntry } from "./skill-library.ts";

/** Keep the first native source for each name not already managed by the bot. */
export function unshadowedNativeSkills<T extends { name: string }>(managed: readonly { name: string }[], native: readonly T[]): T[] {
  const names = new Set(managed.map(skill => skill.name));
  return native.filter(skill => {
    if (names.has(skill.name)) return false;
    names.add(skill.name);
    return true;
  });
}

export function linked(entry: SkillLibraryEntry | undefined, bot: string) {
  const links = entry?.links;
  return !links || (links.mode === "only") === links.bots.includes(bot);
}
