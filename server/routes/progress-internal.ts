// POST /api/internal/progress: the progress_update tool's route
// (server/progress-registry.ts). The registry lives on the thread record,
// written through the store; behind the agents capability, so no approval
// card: a bot writes only its own thread's registry. The handler and its
// store wiring live here (not in server/index.ts) so the index does not grow.
import { applyProgressUpdate, progressPrompt, type ProgressRecord, type ProgressUpdateInput } from "../progress-registry.ts";
import type { Store } from "../store.ts";
import type { InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

export interface ProgressInternalDeps {
  /** The thread's registry, or undefined. */
  read(botId: string, threadId: string): ProgressRecord | undefined;
  /** Stores the registry (undefined removes it). False when no such thread. */
  write(botId: string, threadId: string, record: ProgressRecord | undefined): boolean;
}

/** Answers `{ text }` (200), or `{ error }` on a bad update. */
export function createProgressInternalRoutes(deps: ProgressInternalDeps): InternalRouteHandler {
  return async ({ res, path, method, json, capability, readBody }) => {
    if (!(method === "POST" && path === "/api/internal/progress")) return PASS;
    const body = await readBody();
    const action = typeof body.action === "string" ? body.action : "";
    const { botId, threadId } = capability;
    const existing = deps.read(botId, threadId);
    if (action === "read") return json(res, 200, { text: progressPrompt(existing) || "This thread has no progress registry yet. Write one with progress_update." });
    if (action !== "write" && action !== "clear") return json(res, 400, { error: "action: read, write or clear." });
    const input: ProgressUpdateInput & { clear?: boolean } = { clear: action === "clear" };
    // The bounds live in applyProgressUpdate; the route only picks the fields.
    for (const field of ["goal", "fact", "unfact", "next"] as const) {
      if (body[field] !== undefined) input[field] = body[field] as string;
    }
    if (body.steps !== undefined) input.steps = body.steps as ProgressUpdateInput["steps"];
    const applied = applyProgressUpdate(existing, input);
    if (!applied.ok) return json(res, 400, { error: applied.error });
    if (!deps.write(botId, threadId, applied.record)) return json(res, 400, { error: "That thread no longer exists." });
    return json(res, 200, { text: progressPrompt(applied.record) || "Progress registry cleared." });
  };
}

/** progress_update (server/routes/progress-internal.ts, server/progress-registry.ts):
 * the bot's durable progress registry on its thread record; no approval.
 * The wiring server/index.ts used to hold inline, moved here unchanged. */
export function createProgressInternalRoutesFromStore(store: Pick<Store, "taskByThread" | "patchTask">): InternalRouteHandler {
  return createProgressInternalRoutes({
    read: (botId, threadId) => store.taskByThread(botId, threadId)?.progress,
    write: (botId, threadId, record) => {
      if (!store.taskByThread(botId, threadId)) return false;
      store.patchTask(botId, threadId, { progress: record });
      return true;
    },
  });
}