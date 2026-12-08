// The sub-categories of the achievements journal (my profile v2,
// M-20261207-039): pure data over the catalog (shared/achievements-catalog.ts),
// which stays as it is, like the Swift catalog generated from it.
//
// The ten categories stay the top level: the `category` rule, the counts and
// the iPhone read them. Only a category of seven entries or more unfolds into
// sub-categories. Voice, Together, Streaks and Tiers are too small; Secrets
// has none, because a sub-category would give a secret's theme away. Mastery
// follows docs/achievements.md: one group per character it unlocks, then the
// four hardest.
//
// A locked secret (a hidden entry not unlocked yet) is filed under no
// sub-category: it counts in its category and stays masked in the
// category's full list until it unlocks (`fileCategory`).
//
// shared/achievements-groups.test.ts checks that every id of a grouped
// category is filed exactly once, inside its own category.
import { ACHIEVEMENTS } from "./achievements-catalog.ts";
import type { AchievementCategory, AchievementDefinition, Localized } from "./achievements.ts";

export interface AchievementGroup {
  /** Stable, `<category>.<name>`: a view may keep it in its parameters. */
  id: string;
  category: AchievementCategory;
  name: Localized;
  /** Catalog ids, in the order the journal lists them. */
  ids: readonly string[];
}

function group(category: AchievementCategory, name: string, label: Required<Localized>, ids: readonly string[]): AchievementGroup {
  return { id: `${category}.${name}`, category, name: label, ids };
}

export const ACHIEVEMENT_GROUPS: readonly AchievementGroup[] = [
  /* ------------------------------------------------------------ onboarding */
  group("onboarding", "first-steps", { en: "First steps", fr: "Premiers gestes", ptBR: "Primeiros passos" }, ["first-words", "grok-linked"]),
  group("onboarding", "bots", { en: "Your bots", fr: "Tes robots", ptBR: "Seus robôs" }, ["hello-bot", "small-family", "right-hand"]),
  group("onboarding", "look", { en: "Look", fr: "Allure", ptBR: "Visual" }, ["makeover", "dressing-room"]),

  /* ---------------------------------------------------------- productivity */
  group("productivity", "routines", { en: "Routines", fr: "Routines", ptBR: "Rotinas" }, ["on-schedule", "routine-five", "clockwork", "well-oiled"]),
  group("productivity", "approvals", { en: "Approvals", fr: "Approbations", ptBR: "Aprovações" }, ["gatekeeper", "trusted-judge"]),
  group("productivity", "messages", { en: "Messages", fr: "Messages", ptBR: "Mensagens" }, ["chatterbox", "wordsmith", "slash-and-learn", "command-collector"]),
  group("productivity", "files", { en: "Files", fr: "Fichiers", ptBR: "Arquivos" }, ["paperclip", "zip-it", "librarian"]),

  /* ----------------------------------------------------------------- power */
  group("power", "parallel", { en: "Parallel work", fr: "Travail en parallèle", ptBR: "Trabalho em paralelo" }, ["multitasker", "juggler", "delegator"]),
  group("power", "computer", { en: "Computer", fr: "Ordinateur", ptBR: "Computador" }, ["hands-on", "autopilot", "great-power"]),
  group("power", "shortcuts", { en: "Shortcuts", fr: "Raccourcis", ptBR: "Atalhos" }, ["palette", "keyboard-ninja"]),

  /* ---------------------------------------------------------------- claude */
  group("claude", "account", { en: "Account and turns", fr: "Compte et tours", ptBR: "Conta e turnos" }, [
    "claude-linked",
    "first-pinch",
    "claude-regular",
    "claude-devotee",
    "three-tides",
    "claw-streak",
  ]),
  group("claude", "beyond-chat", { en: "Beyond chat", fr: "Au-delà du chat", ptBR: "Além do chat" }, ["crab-army", "tide-keeper", "hands-on-claw", "shell-talk"]),

  /* --------------------------------------------------------------- mastery */
  // Shiba, Grump, Ogre and Frog, then the four hardest (docs/achievements.md).
  group("mastery", "delegate", { en: "Delegate", fr: "Déléguer", ptBR: "Delegar" }, ["hands-off", "second-wind", "common-thread", "quiet-nights", "pack-leader"]),
  group("mastery", "review", { en: "Review", fr: "Relire", ptBR: "Revisar" }, ["reviewer", "prompter", "red-pen", "not-so-fast", "justice-of-peace"]),
  group("mastery", "orchestrate", { en: "Orchestrate", fr: "Orchestrer", ptBR: "Orquestrar" }, ["conductor", "ten-hands", "plugged-in", "swarm", "full-house"]),
  group("mastery", "models", { en: "Models and knowledge", fr: "Modèles et connaissances", ptBR: "Modelos e conhecimento" }, [
    "polyglot",
    "thrifty",
    "translator",
    "skill-smith",
    "total-recall",
  ]),
  group("mastery", "summit", { en: "Summit", fr: "Sommet", ptBR: "Cume" }, ["ferryman", "second-opinion", "clean-slate", "sagax-master"]),
];

const groupById = new Map(ACHIEVEMENT_GROUPS.map((entry) => [entry.id, entry]));
const groupOfAchievement = new Map(ACHIEVEMENT_GROUPS.flatMap((entry) => entry.ids.map((id) => [id, entry] as const)));

/** The sub-categories of a category, in order; none for a category that does not unfold. */
export function achievementGroups(category: AchievementCategory): readonly AchievementGroup[] {
  return ACHIEVEMENT_GROUPS.filter((entry) => entry.category === category);
}

export function achievementGroupById(id: string): AchievementGroup | undefined {
  return groupById.get(id);
}

/** The sub-category an achievement belongs to, whatever its state. Draw with `fileCategory`, which keeps a locked secret out. */
export function achievementGroupOf(id: string): AchievementGroup | undefined {
  return groupOfAchievement.get(id);
}

/** A sub-category as one person sees it: never the full static list, so a locked secret's id is not even carried. */
export interface FiledGroup {
  id: string;
  name: Localized;
  /** The ids shown under it for this person, in the group's order. */
  ids: string[];
}

export interface FiledCategory {
  /** Empty for a category without sub-categories. */
  groups: FiledGroup[];
  /** Locked secrets of the category: counted in it, never filed and never named. */
  masked: number;
}

/** A locked secret: hidden and not unlocked yet. Its name, description and place stay out of sight. */
export function isLockedSecret(item: Pick<AchievementDefinition, "hidden" | "id">, unlocked: ReadonlySet<string>): boolean {
  return Boolean(item.hidden) && !unlocked.has(item.id);
}

/** A category as the journal unfolds it for this person: each sub-category with its ids, a locked secret filed under none. */
export function fileCategory(category: AchievementCategory, unlocked: ReadonlySet<string>, catalog: readonly AchievementDefinition[] = ACHIEVEMENTS): FiledCategory {
  const inCategory = new Map(catalog.filter((item) => item.category === category).map((item) => [item.id, item]));
  const masked = [...inCategory.values()].filter((item) => isLockedSecret(item, unlocked)).length;
  const groups = achievementGroups(category).map((entry) => ({
    id: entry.id,
    name: entry.name,
    ids: entry.ids.filter((id) => {
      const item = inCategory.get(id);
      return item !== undefined && !isLockedSecret(item, unlocked);
    }),
  }));
  return { groups, masked };
}
