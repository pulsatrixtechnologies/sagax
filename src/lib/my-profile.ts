// My profile's own page (#6179; the approved mock-up version 12, D-20261202-016): one scrolling page with a section
// per Tools page, in this order: Achievements, Routines, My team, Memory, My computers (five sections: Browse Bots
// stays in Connect apps, D-20261202-021). Each section shows two or three useful lines and opens its whole view. The
// rules here are pure, so they are tested without a store, and the native apps follow the same ones.
import { latestRoutineRun, upcomingRoutines } from "@/lib/routine-display";
import { runFigures, runsInPeriod, type RunFigures } from "@/lib/routine-figures";
import type { Routine, RoutineRun } from "@/lib/routines";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import type { TeamMapBot } from "@/lib/team-map";
import { orgState, type OrgState } from "@/lib/team-map-format";
import type { AchievementSnapshot } from "../../shared/achievements";

/** The sections, in the mock-up's order. */
export const PROFILE_SECTIONS = ["achievements", "routines", "team", "memory", "computers"] as const;
export type ProfileSection = (typeof PROFILE_SECTIONS)[number];

/** How many records a section names before its "N more" line. */
export const PROFILE_SECTION_ROWS = 2;
/** How many recent unlocks the Achievements section shows. */
export const PROFILE_RECENT_UNLOCKS = 3;

/**
 * The sections the profile draws. Achievements shows once the server's achievements are read (a server that keeps
 * none has no section, as it has no Tools entry). My team is hidden on a remote client, which has no Team map. My
 * computers always shows: reduced to the person's own devices on a server without an organization (D-20261202-017).
 */
export function profileSections(input: { remoteClient: boolean; achievementsReady: boolean }): ProfileSection[] {
  return PROFILE_SECTIONS.filter((section) => {
    if (section === "achievements") return input.achievementsReady;
    if (section === "team") return !input.remoteClient;
    return true;
  });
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
