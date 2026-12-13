import { useEffect, useState } from "react";
import { api } from "@/state/store";
import type { SlashSkill } from "./composer-commands";

interface SkillsResponse {
  skills?: Array<{ name?: unknown; description?: unknown; enabled?: unknown }>;
}

/** Enabled skills from a `GET /api/bots/:id/skills` body, as menu rows. */
export function enabledSlashSkills(body: SkillsResponse | null | undefined): SlashSkill[] {
  return (body?.skills ?? []).flatMap((skill) =>
    skill.enabled === true && typeof skill.name === "string"
      ? [{ name: skill.name, description: typeof skill.description === "string" ? skill.description : "" }]
      : []);
}

/** A bot's enabled skills for the slash menu. Loaded when the menu opens
 * (`active`), and again each time it reopens, so a skill switched on or off
 * in settings shows the right way without a reload. Closing the menu drops
 * the list, so a stale one never shows while the next load runs. A failed
 * load just lists none. */
export function useSlashSkills(botId: string | undefined, threadId: string, active: boolean): SlashSkill[] {
  const [skills, setSkills] = useState<{ botId: string; list: SlashSkill[] } | null>(null);
  useEffect(() => {
    if (!botId || !active) return;
    let cancelled = false;
    api(`/api/bots/${botId}/skills?threadId=${encodeURIComponent(threadId)}`)
      .then((body) => { if (!cancelled) setSkills({ botId, list: enabledSlashSkills(body as SkillsResponse) }); })
      .catch(() => { if (!cancelled) setSkills({ botId, list: [] }); });
    return () => {
      cancelled = true;
      setSkills(null);
    };
  }, [botId, threadId, active]);
  return active && skills && skills.botId === botId ? skills.list : [];
}

/** Skills every listed bot has enabled, by name. A missing list (a load that
 * failed) yields none. One empty list yields none. One bot yields that bot's
 * skills. A read-only room still receives the same list: reading the menu
 * does not write. */
export function roomSlashSkills(lists: ReadonlyArray<SlashSkill[] | null>): SlashSkill[] {
  if (lists.length === 0 || lists.some((list) => list == null)) return [];
  const present = lists as SlashSkill[][];
  const counts = new Map<string, { skill: SlashSkill; seen: number }>();
  for (const list of present) {
    const names = new Set<string>();
    for (const skill of list) {
      if (!skill.name || names.has(skill.name)) continue;
      names.add(skill.name);
      const row = counts.get(skill.name);
      if (row) row.seen += 1;
      else counts.set(skill.name, { skill, seen: 1 });
    }
  }
  return [...counts.values()]
    .filter((row) => row.seen === present.length)
    .map((row) => row.skill)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Shared skills of the room's bots, for the room's existing slash menu. */
export function useRoomSlashSkills(botIds: readonly string[], threadId: string, active: boolean): SlashSkill[] {
  const key = botIds.join("\n");
  const [skills, setSkills] = useState<{ key: string; list: SlashSkill[] } | null>(null);
  useEffect(() => {
    const ids = key ? key.split("\n") : [];
    if (!active || ids.length === 0) return;
    let cancelled = false;
    Promise.all(ids.map((botId) =>
      api(`/api/bots/${botId}/skills?threadId=${encodeURIComponent(threadId)}`)
        .then((body) => enabledSlashSkills(body as SkillsResponse))
        .catch(() => null)))
      .then((lists) => {
        if (!cancelled) setSkills({ key, list: roomSlashSkills(lists) });
      });
    return () => {
      cancelled = true;
      setSkills(null);
    };
  }, [key, threadId, active]);
  return active && skills && skills.key === key ? skills.list : [];
}
