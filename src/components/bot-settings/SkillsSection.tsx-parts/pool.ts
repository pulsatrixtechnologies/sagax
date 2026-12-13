import { t } from "@/lib/i18n";

type Entry = { name: string; personal?: boolean };

export function poolKey(skill: Entry) {
  return skill.personal ? "me:" + skill.name : skill.name;
}

export function poolLabel(skill: Entry) {
  return skill.personal ? skill.name + " · " + t("connectApps.scope.me") : skill.name;
}

export function filterPool<T extends { name: string; description?: string }>(skills: T[], query: string) {
  const term = query.trim().toLowerCase();
  return term ? skills.filter(skill => [skill.name, skill.description].some(value => value?.toLowerCase().includes(term))) : skills;
}
