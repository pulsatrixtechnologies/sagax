// What the calendar's popovers read of the store. Each takes its own slices, so a frame about anything else (a
// sidebar row, another bot's message) draws none of them again; `useStore()` handed them the whole state.
import type { AppState } from "@/state/store";
import { shallowEqual, useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { viewerCanCreateBots } from "@/lib/viewer";

/** The quick-create popover: whether this person may add a bot, and the routines as they stand when it saves. */
export function useQuickCreateStore() {
  const canCreateBots = useStoreSelector((current) => viewerCanCreateBots(current.config));
  return { canCreateBots, getState: useStoreGetter(), dispatch: useStoreDispatch() };
}

const eventDetailSlice = (current: AppState) => ({ routineRuns: current.routineRuns, groups: current.groups, bots: current.bots, config: current.config });

/** An event's detail popover: the runs, rooms and bots it names, and the settings its actions depend on. */
export function useEventDetailStore() {
  return { state: useStoreSelector(eventDetailSlice, shallowEqual), dispatch: useStoreDispatch() };
}
