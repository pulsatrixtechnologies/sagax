// Domain slice of the client store reduce(routines).
// Returns the next state when it handles the action, otherwise undefined.
import type {Action, AppState} from "./model";
import {trimRoutineRuns} from "./model";
import { olderRunsSince, withOlderRoutineRuns } from "../routine-runs";
import { webhookFromServer } from "../../../shared/webhooks";
import { settlePendingRoutinePanel } from "./reduce-profile";

export type ReduceFn = (state: AppState, action: Action) => AppState;

export function reduceRoutines(state: AppState, action: Action, _reduce: ReduceFn): AppState | undefined {
  switch (action.type) {
    case "routinesHydrated": {
      // A listing without `routines` or `runs` (an older server, the gallery, a frame of the app
      // served where no API answers) hydrates as empty lists instead of throwing "runs is not iterable".
      const next: AppState = { ...state, routines: Array.isArray(action.routines) ? action.routines : [], routineRuns: trimRoutineRuns(Array.isArray(action.runs) ? action.runs : []), routineRunsSince: action.since ?? null, routinesLoadState: "ready", ...(action.folders ? { routineFolders: action.folders } : {}) };
      return state.routinesLoadState === "loading" ? settlePendingRoutinePanel(next, _reduce) : next;
    }
    case "routineFoldersPatched":
      return { ...state, routineFolders: { ...state.routineFolders, [action.botId]: action.folders } };
    case "routinesLoadFailed":
      return { ...state, routinesLoadState: "error" };
    case "routineRunsLoaded":
      return { ...state, routineRuns: withOlderRoutineRuns(state.routineRuns ?? [], Array.isArray(action.runs) ? action.runs : []), routineRunsSince: olderRunsSince(state.routineRunsSince, action) };
    case "routineTrendRunsLoaded": {
      const held = new Set((state.routineTrendRuns ?? []).map((run) => run.id));
      return { ...state, routineTrendRuns: [...(state.routineTrendRuns ?? []), ...(Array.isArray(action.runs) ? action.runs : []).filter((run) => !held.has(run.id))] };
    }
    case "routinePatched": {
      const exists = state.routines.some((routine) => routine.id === action.routine.id);
      return {
        ...state,
        routines: exists
          ? state.routines.map((routine) => (routine.id === action.routine.id ? action.routine : routine))
          : [action.routine, ...state.routines],
      };
    }
    case "routineDeleted":
      return { ...state, routines: state.routines.filter((routine) => routine.id !== action.routineId) };
    case "routineRunsRemoved": {
      const gone = new Set(action.ids);
      return { ...state, routineRuns: state.routineRuns.filter((run) => !gone.has(run.id)) };
    }
    case "routineRunPatched": {
      const exists = state.routineRuns.some((run) => run.id === action.run.id);
      const runs = exists
        ? state.routineRuns.map((run) => (run.id === action.run.id ? action.run : run))
        : [action.run, ...state.routineRuns];
      return {
        ...state,
        routineRuns: trimRoutineRuns(runs),
      };
    }
    case "webhooksHydrated":
      return { ...state, webhooks: action.webhooks.map(webhookFromServer), webhookAttempts: action.attempts, webhookIngress: action.ingress, webhookGraphConnectors: action.graphConnectors ?? [] };
    case "webhookPatched": {
      const patched = webhookFromServer(action.webhook);
      const exists = state.webhooks.some((webhook) => webhook.id === action.webhook.id);
      return {
        ...state,
        webhooks: exists
          ? state.webhooks.map((webhook) => (webhook.id === action.webhook.id ? patched : webhook))
          : [patched, ...state.webhooks],
      };
    }
    case "webhookDeleted":
      return {
        ...state,
        webhooks: state.webhooks.filter((webhook) => webhook.id !== action.webhookId),
        webhookAttempts: state.webhookAttempts.filter((attempt) => attempt.webhookId !== action.webhookId),
      };
    case "webhookAttempted": {
      const attempts = state.webhookAttempts.some((attempt) => attempt.id === action.attempt.id)
        ? state.webhookAttempts.map((attempt) => attempt.id === action.attempt.id ? action.attempt : attempt)
        : [...state.webhookAttempts, action.attempt];
      return { ...state, webhookAttempts: attempts.slice(-2_000) };
    }
  }
  return undefined;
}
