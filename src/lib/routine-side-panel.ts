// The one side panel a routine opens (D-20261207-078): the bot's panel, or
// the room's panel when the routine belongs to a real room. The profile tab,
// the full Routines page and an older link all dispatch this pair. Never a
// second detail page.
import type { Routine, RoutineRun } from "@/lib/routines";
import type { Action } from "@/state/store/model";

export type RoutineRoom = { id: string; dm?: boolean; peopleDm?: boolean };

/** A routine the personal listing does not hold, with the runs that scope may show. */
export type RoutinePanelSnapshot = { routine: Routine; runs: readonly RoutineRun[] };

/** Store runs first, then snapshot runs the store does not already hold. */
export function withSnapshotRuns(listed: readonly RoutineRun[], snapshot: readonly RoutineRun[]): RoutineRun[] {
  if (snapshot.length === 0) return [...listed];
  const seen = new Set(listed.map((run) => run.id));
  const extra = snapshot.filter((run) => !seen.has(run.id));
  return extra.length === 0 ? [...listed] : [...listed, ...extra];
}

/** A real room (not a direct conversation, which has no panel). */
export function routineRoom<T extends RoutineRoom>(groupId: string | undefined, groups: readonly T[]): T | undefined {
  if (!groupId) return undefined;
  return groups.find((group) => group.id === groupId && !group.dm && !group.peopleDm);
}

/** openBotActivity, then the room's panel when the routine belongs to one. */
export function routineSidePanelActions(
  routine: { id: string; botId: string; groupId?: string },
  groups: readonly RoutineRoom[],
  snapshot?: RoutinePanelSnapshot,
): Action[] {
  const actions: Action[] = [{
    type: "openBotActivity",
    botId: routine.botId,
    itemId: `routine:${routine.id}`,
    ...(snapshot ? { routine: snapshot.routine, runs: [...snapshot.runs] } : {}),
  }];
  const room = routineRoom(routine.groupId, groups);
  if (room) actions.push({ type: "toggleSettings", open: true, groupId: room.id });
  return actions;
}

/** The profile page opens a routine. One already in the personal listing needs no copy.
 * One that exists only in a wider scope travels with the open, so the panel can read it. */
export function dispatchProfileRoutine(
  dispatch: (action: Action) => void,
  routine: Routine,
  groups: readonly RoutineRoom[],
  listed: readonly { id: string }[],
  runs: readonly RoutineRun[],
): void {
  const snapshot = listed.some((item) => item.id === routine.id)
    ? undefined
    : { routine, runs: runs.filter((run) => run.routineId === routine.id) };
  for (const action of routineSidePanelActions(routine, groups, snapshot)) dispatch(action);
}

/** Applies that pair through a reducer. The inner reduce, so the panel open
 * does not walk the profile view a second time. */
export function applyRoutineSidePanel<S extends { groups: readonly RoutineRoom[] }>(
  state: S,
  reduce: (state: S, action: Action) => S,
  routine: { id: string; botId: string; groupId?: string },
): S {
  return routineSidePanelActions(routine, state.groups).reduce((current, action) => reduce(current, action), state);
}
