// My profile's own page (#6179; My profile v2, lot 1 [M-20261207-034, M-20261207-037, M-20261207-056]): the head, then
// tabs like a bot page: General (the level card, My team, My computers), Achievements (the Achievements screen), Routines
// (the week's digest) and Knowledge (what the person's bots know and follow: Memory first). A tab is a parameter of the
// `profile` view, never a view of its own (the view table is shared with the iPhone, src/lib/profile-views.ts); the
// `achievements` view is the Achievements tab. Each section shows two or three useful lines and opens its whole view.
// The rules here are pure, so they are tested without a store, and the native apps follow the same ones.
import { latestRoutineRun, upcomingRoutines } from "@/lib/routine-display";
import { runFigures, runsInPeriod, type RunFigures } from "@/lib/routine-figures";
import type { Routine, RoutineRun } from "@/lib/routines";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import type { ProfileViewName } from "@/lib/profile-views";
import type { TeamMapBot } from "@/lib/team-map";
import { orgState, type OrgState } from "@/lib/team-map-format";
import type { AchievementSnapshot } from "../../shared/achievements";

/** The tabs, in the mock-up's order. Analytics comes with its own lot, never as an empty tab before it works. */
export const PROFILE_TABS = ["general", "achievements", "routines", "knowledge"] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];

/** What a tab holds, in order: the level card, then the sections. */
export type ProfileSection = "level" | "team" | "computers" | "achievements" | "routines" | "memory";

export const PROFILE_TAB_SECTIONS = {
  general: ["level", "team", "computers"],
  achievements: ["achievements"],
  routines: ["routines"],
  knowledge: ["memory"],
} as const satisfies Record<ProfileTab, readonly ProfileSection[]>;

/** How many records a section names before its "N more" line. */
export const PROFILE_SECTION_ROWS = 2;

export function isProfileTab(value: unknown): value is ProfileTab {
  return typeof value === "string" && (PROFILE_TABS as readonly string[]).includes(value);
}

/**
 * The tabs the profile offers. Achievements shows unless the server keeps none (it has no screen there, as it has no
 * Tools entry); a tab on screen always stays offered, so the bar never loses the tab it shows.
 */
export function profileTabs(input: { achievements: boolean; current?: ProfileTab }): ProfileTab[] {
  return PROFILE_TABS.filter((tab) => tab !== "achievements" || input.achievements || input.current === "achievements");
}

/**
 * What a tab draws. The level card shows once the server's achievements are read. My team is hidden on a remote
 * client, which has no Team map. My computers always shows: reduced to the person's own devices on a server without an
 * organization (D-20261202-017).
 */
export function profileTabSections(tab: ProfileTab, input: { remoteClient: boolean; achievementsReady: boolean }): ProfileSection[] {
  return PROFILE_TAB_SECTIONS[tab].filter((section) => {
    if (section === "level") return input.achievementsReady;
    if (section === "team") return !input.remoteClient;
    return true;
  });
}

/** The tab a view of the profile shows: the `achievements` view is the Achievements tab; the profile itself and its
 * settings window show the tab the store names, General when none. */
export function profileTabShown(view: ProfileViewName, tab: ProfileTab | undefined): ProfileTab {
  if (view === "achievements") return "achievements";
  return tab ?? "general";
}

/** The person's chosen title beside their name, only while "Show my title" is on (M-20261207-041). The catalog's
 * name for it is read by the caller. */
export function shownTitleId(settings: Pick<AchievementSnapshot["settings"], "title" | "showTitle">): string | null {
  return settings.title && settings.showTitle !== false ? settings.title : null;
}

/** Routines: the week's figures (the Routines page's own rule), and the routine that runs next with its last run. */
export interface RoutinesDigest {
  figures: RunFigures;
  /** The routine that runs next; with none scheduled, the first one listed. Null when the person has no routine. */
  next: Routine | null;
  /** That routine's latest run, when the app holds one. */
  last: RoutineRun | undefined;
}

export function routinesDigest(routines: readonly Routine[], runs: readonly RoutineRun[], now = Date.now()): RoutinesDigest {
  const next = upcomingRoutines(routines)[0] ?? routines[0] ?? null;
  return { figures: runFigures(runsInPeriod(runs, "week", now)), next, last: next ? latestRoutineRun(next.id, runs) : undefined };
}

/** My team: the bots the section names (the person's Primary Bot first, then who needs them, then who works), the
 * others it only counts, and how many teams they sit in. */
export interface TeamDigest<T extends TeamMapBot> {
  total: number;
  lead: T | null;
  shown: Array<{ bot: T; state: OrgState; lead: boolean }>;
  more: T[];
  teams: number;
}

const STATE_RANK: Record<OrgState, number> = { waiting: 0, working: 1, noSignal: 2, idle: 3 };

/** `viewerId` on a server several people use: another person's Primary Bot shared with the viewer is not their lead. */
export function teamDigest<T extends TeamMapBot>(bots: readonly T[], viewerId?: string): TeamDigest<T> {
  const visible = bots.filter((bot) => !bot.hidden);
  const lead = visible.find((bot) => (viewerId === undefined ? Boolean(bot.chiefOfStaff) : isViewersPrimaryBot(bot, viewerId))) ?? null;
  const ordered = [...visible].sort((a, b) =>
    Number(b === lead) - Number(a === lead) || STATE_RANK[orgState(a)] - STATE_RANK[orgState(b)] || a.name.localeCompare(b.name));
  return {
    total: visible.length,
    lead,
    shown: ordered.slice(0, PROFILE_SECTION_ROWS).map((bot) => ({ bot, state: orgState(bot), lead: bot === lead })),
    more: ordered.slice(PROFILE_SECTION_ROWS),
    teams: new Set(visible.map((bot) => bot.section?.trim()).filter(Boolean)).size,
  };
}

/** The level card's bar: how far the person is into their level, 0 to 100. */
export function levelProgress(snapshot: Pick<AchievementSnapshot, "points" | "level">): number {
  const span = snapshot.level.to - snapshot.level.from;
  if (span <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round(((snapshot.points - snapshot.level.from) / span) * 100)));
}

/** What colleagues see on the person's card, by the same rule the server applies to the public card: nothing but
 * the name while the card is private; the points and the level while "Show my points" is on; the chosen title while
 * "Show my title" is on. */
export function publicCardView(snapshot: Pick<AchievementSnapshot, "points" | "level" | "settings">): { title: string | null; points: number | null; level: number | null } {
  const { settings } = snapshot;
  if (!settings.public) return { title: null, points: null, level: null };
  const shown = settings.showPoints !== false;
  return {
    title: settings.title && settings.showTitle !== false ? settings.title : null,
    points: shown ? snapshot.points : null,
    level: shown ? snapshot.level.level : null,
  };
}
