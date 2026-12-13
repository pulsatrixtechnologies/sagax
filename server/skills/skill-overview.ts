import { INDEX_MAX_SKILLS, resolveBotSkills } from "./skills.ts";
import { workspaceUsage } from "../workspace/workspace-usage.ts";
import { skillUsagePath } from "./skill-usage.ts";

type OverviewSkill = { name: string; origin?: string; enabled: boolean; disableModelInvocation?: boolean };

export function remainingPlaces(bot: string, assigned?: readonly string[], rows: readonly OverviewSkill[] = resolveBotSkills(bot, assigned)) {
  // The merged listing already resolves linked personal skills and same-name overrides.
  const used = rows.filter(skill => skill.origin !== "native" && skill.enabled && !skill.disableModelInvocation);
  return Math.max(0, INDEX_MAX_SKILLS - used.length);
}

export function skillOverview<T extends OverviewSkill>(
  bot: string, rows: readonly T[], assigned?: readonly string[],
) {
  const uses = workspaceUsage(bot);
  const lastUse = (row: T) => uses[skillUsagePath(row.name, row.origin)] ?? 0;
  const skills = [...rows].sort((a, b) =>
    lastUse(b) - lastUse(a)
    || a.name.localeCompare(b.name, "en")
    || (a.origin ?? "").localeCompare(b.origin ?? "", "en"));
  return { skills, remaining: remainingPlaces(bot, assigned, rows) };
}
