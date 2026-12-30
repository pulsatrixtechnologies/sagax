import { z } from "zod";

import { MAX_PREFERENCE_VALUE } from "./user-preferences.ts";

export const PERSONAL_SECTIONS_KEY = "sagax.sidebarSections.v1";

/** A bot (bot id) or a group (group id, a conversation with people included). */
export type SectionItemKind = "bot" | "group";

export interface PersonalSection {
  name: string;
  /** `bot:<id>` and `group:<id>` keys. */
  items: string[];
}

export interface PersonalSections {
  sections: PersonalSection[];
}

export const EMPTY_PERSONAL_SECTIONS: PersonalSections = Object.freeze({ sections: [] }) as unknown as PersonalSections;

export type SectionEditError = "bad_name" | "reserved" | "exists" | "missing" | "full";
export type SectionEditResult = { ok: true; prefs: PersonalSections } | { ok: false; code: SectionEditError };

const schema = z.object({
  sections: z.array(z.object({
    name: z.string(),
    items: z.array(z.string().min(1).max(220)).catch([]),
  })),
});

/** Unassigned holds what is in no section: its names are not section names. */
const RESERVED = new Set(["general", "général", "generale", "sans section", "unassigned", "no section", "non assigné", "não atribuído"]);

export function itemKey(kind: SectionItemKind, id: string): string {
  return `${kind}:${id}`;
}

export function isReservedSectionName(name: string): boolean {
  return RESERVED.has(name.trim().toLowerCase());
}

/** 1 to 60 characters, no control characters. */
export function validPersonalSectionName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= 60 && ![...trimmed].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

/** The stored value, or null when the person has none yet (not seeded). */
export function parsePersonalSections(raw: string | null | undefined): PersonalSections | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const names = new Set<string>();
    const placed = new Set<string>();
    const sections: PersonalSection[] = [];
    for (const section of parsed.data.sections) {
      const name = section.name.trim();
      if (!validPersonalSectionName(name) || isReservedSectionName(name) || names.has(name)) continue;
      names.add(name);
      // An item sits in one section at most: the first one wins.
      const items = section.items.filter((key) => !placed.has(key) && /^(bot|group):./.test(key));
      for (const key of items) placed.add(key);
      sections.push({ name, items });
    }
    return { sections };
  } catch {
    return null;
  }
}

export function serializePersonalSections(prefs: PersonalSections): string {
  return JSON.stringify({ sections: prefs.sections });
}

/** Whether the value still fits one preference (the server drops a bigger one). */
export function fitsPreference(prefs: PersonalSections): boolean {
  return serializePersonalSections(prefs).length <= MAX_PREFERENCE_VALUE;
}

export interface SeedBot { id: string; section?: string | undefined; ownerUserId?: string | undefined; hidden?: boolean | undefined }
interface SeedGroup { id: string; section?: string | undefined; dm?: unknown }

/** The first value for a person who never had one: their own bots and the
 * rooms they see keep the section the server gave them (bots shared by
 * someone else start in Unassigned: their owner's sections are the owner's). */
export function seedPersonalSections(input: { bots: readonly SeedBot[]; groups: readonly SeedGroup[]; sections: readonly string[]; viewerId: string }): PersonalSections {
  const me = input.viewerId.trim().toLowerCase();
  const own = (bot: SeedBot) => {
    const owner = bot.ownerUserId?.trim().toLowerCase();
    return !owner || owner === "local-owner" || owner === me;
  };
  const placed: Array<[string, string]> = [];
  for (const bot of input.bots) {
    const name = bot.section?.trim();
    if (name && own(bot)) placed.push([name, itemKey("bot", bot.id)]);
  }
  // #2045 isolation: a room's section is its owner's team. Only a name the
  // server lists for this viewer (their own teams) is copied; an admin who
  // sees other people's rooms never inherits their team names.
  const mine = new Set(input.sections.map((name) => name.trim()));
  for (const group of input.groups) {
    const name = group.section?.trim();
    if (name && !group.dm && mine.has(name)) placed.push([name, itemKey("group", group.id)]);
  }
  const used = new Set(placed.map(([name]) => name));
  const order = [...input.sections.map((name) => name.trim()).filter((name) => used.has(name)), ...placed.map(([name]) => name)];
  const sections: PersonalSection[] = [];
  for (const name of order) {
    if (sections.some((section) => section.name === name) || !validPersonalSectionName(name) || isReservedSectionName(name)) continue;
    sections.push({ name, items: placed.filter(([section]) => section === name).map(([, key]) => key) });
  }
  const seeded = { sections };
  // Too much to carry: start with the names only.
  return fitsPreference(seeded) ? seeded : { sections: sections.map((section) => ({ name: section.name, items: [] })) };
}
