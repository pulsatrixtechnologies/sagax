// The one side panel a routine opens (D-20261207-078): the bot's panel, or
// the room's panel when the routine belongs to a real room. The profile tab,
// the full Routines page and an older link all dispatch this pair. Never a
// second detail page.
import type { Action } from "@/state/store/model";

export type RoutineRoom = { id: string; dm?: boolean; peopleDm?: boolean };

/** A real room (not a direct conversation, which has no panel). */
export function routineRoom<T extends RoutineRoom>(groupId: string | undefined, groups: readonly T[]): T | undefined {
  if (!groupId) return undefined;
  return groups.find((group) => group.id === groupId && !group.dm && !group.peopleDm);
}

/** openBotActivity, then the room's panel when the routine belongs to one. */
export function routineSidePanelActions(
  routine: { id: string; botId: string; groupId?: string },
  groups: readonly RoutineRoom[],
): Action[] {
  const actions: Action[] = [{ type: "openBotActivity", botId: routine.botId, itemId: `routine:${routine.id}` }];
  const room = routineRoom(routine.groupId, groups);
  if (room) actions.push({ type: "toggleSettings", open: true, groupId: room.id });
  return actions;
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
