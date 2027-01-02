// Lists of peers draw profiles and navigation metadata, never the peers'
// transcripts. Keep those subscriptions independent of streaming messages.
import type { AppState, Bot, Group, Message } from "./store";

const noMessages: Message[] = [];

// Store snapshots are immutable. Share the projection across subscribers,
// and keep the task projection when only a peer's transcript changed.
// Weak keys let replaced snapshots and their projections leave together.
function projectOnce<T extends object, U>(project: (source: T) => U) {
  const results = new WeakMap<T, U>();
  return (source: T): U => {
    const previous = results.get(source);
    if (previous !== undefined) return previous;
    const next = project(source);
    results.set(source, next);
    return next;
  };
}

const botTasks = projectOnce((tasks: NonNullable<Bot["tasks"]>) =>
  tasks.map(({ updatedAt: _updatedAt, ...task }) => task));
const groupTasks = projectOnce((tasks: NonNullable<Group["tasks"]>) =>
  tasks.map(({ updatedAt: _updatedAt, ...task }) => task));
const botProfile = projectOnce((bot: Bot): Bot => ({
  ...bot, tasks: bot.tasks && botTasks(bot.tasks), messages: noMessages,
}));
const groupProfile = projectOnce((group: Group): Group => ({
  ...group, tasks: group.tasks && groupTasks(group.tasks), messages: noMessages,
}));
const botProfiles = projectOnce((bots: Bot[]) => bots.map(botProfile));
const groupProfiles = projectOnce((groups: Group[]) => groups.map(groupProfile));

export function peerBots(state: AppState): Bot[] {
  return botProfiles(state.bots ?? []);
}
export function peerGroups(state: AppState): Group[] {
  return groupProfiles(state.groups ?? []);
}
/** Profile fields and task navigation stay current across equivalent snapshots.
 * Optional fields omitted by a server frame equal their undefined value. */
export function equalRows<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  return a.length === b.length && a.every((row, index) => {
    const other = b[index];
    if (Object.is(row, other)) return true;
    if (!row || !other || typeof row !== "object" || typeof other !== "object") return false;
    const left = row as Record<string, unknown>;
    const right = other as Record<string, unknown>;
    // Comparing the concatenated keys walked each shared task list twice
    // and compared every field in that list twice again.
    for (const key of Object.keys(left)) {
      const before = left[key];
      const after = right[key];
      if (Object.is(before, after)) continue;
      if (key !== "tasks" || !Array.isArray(before) || !Array.isArray(after) || !equalRows(before, after)) return false;
    }
    return Object.keys(right).every((key) => Object.hasOwn(left, key) || Object.is(left[key], right[key]));
  });
}

/** A routine keeps its run history when moved to this bot. */
export function botRoutineRuns(state: AppState, botId: string) {
  const routineIds = new Set(state.routines.filter((routine) => routine.botId === botId).map((routine) => routine.id));
  return state.routineRuns.filter((run) => run.botId === botId || routineIds.has(run.routineId));
}
