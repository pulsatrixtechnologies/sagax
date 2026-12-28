import { z } from "zod";

import type { DepartmentPlan } from "./team-setup.ts";

export const SECTION_PARENTS_KEY = "sagax.sectionParents.v1";
/** How deep sub-teams nest: a team, its sub-team and two more levels. */
export const MAX_SECTION_DEPTH = 4;

export interface SectionParents {
  /** child team name -> parent team name */
  parents: Record<string, string>;
}

export const EMPTY_SECTION_PARENTS: SectionParents = Object.freeze({ parents: Object.freeze({}) }) as SectionParents;

export type SectionParentError = "self" | "cycle" | "depth" | "missing" | "full";
export type SectionParentResult = { ok: true; value: SectionParents } | { ok: false; code: SectionParentError };

const schema = z.object({ parents: z.record(z.string().min(1).max(60), z.string().min(1).max(60)) });

export function parseSectionParents(raw: string | null | undefined): SectionParents | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const parents: Record<string, string> = {};
    for (const [child, parent] of Object.entries(parsed.data.parents)) {
      if (child.trim() && parent.trim() && child.trim() !== parent.trim()) parents[child.trim()] = parent.trim();
    }
    return { parents };
  } catch {
    return null;
  }
}

/** A renamed team keeps its parent and its sub-teams. */
export function renameInSectionTree(tree: SectionParents, from: string, to: string): SectionParents {
  const parents: Record<string, string> = {};
  for (const [child, parent] of Object.entries(tree.parents)) {
    parents[child === from ? to : child] = parent === from ? to : parent;
  }
  return { parents };
}

/** A deleted team's sub-teams move up to its own parent (or the top). */
export function removeFromSectionTree(tree: SectionParents, name: string): SectionParents {
  const grand = tree.parents[name];
  const parents: Record<string, string> = {};
  for (const [child, parent] of Object.entries(tree.parents)) {
    if (child === name) continue;
    if (parent !== name) parents[child] = parent;
    else if (grand && grand !== child) parents[child] = grand;
  }
  return { parents };
}


export function projectSectionTree(tree: SectionParents, plan: DepartmentPlan): SectionParents {
  for (const { from, to } of plan.renameTeams) tree = renameInSectionTree(tree, from, to);
  for (const name of plan.deleteEmptyTeams) tree = removeFromSectionTree(tree, name);
  return tree;
}

/** An undo keeps what is folded now, whoever folded it. Only a department it
 * creates again takes back the state it had. */
export function undoCollapsed(current: string[], before: string[] = [], plan: DepartmentPlan): string[] {
  const recreated = new Set((plan.restoreTeams ?? []).map(name => "section:" + name));
  return [...new Set([...mapSectionKeys(current, plan), ...before.filter(key => recreated.has(key))])];
}

export function mapSectionKeys(keys: string[], plan: DepartmentPlan): string[] {
  const renamed = new Map(plan.renameTeams.map(({ from, to }) => ["section:" + from, "section:" + to]));
  const removed = new Set(plan.deleteEmptyTeams.map(name => "section:" + name));
  return keys.filter(key => !removed.has(key)).map(key => renamed.get(key) ?? key);
}
