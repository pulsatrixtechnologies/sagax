import { join } from "node:path";
import type { Coordinator } from "../runtime/coordinator-types.ts";
import { LimitFailoverStore } from "./limit-failover.ts";

/** The test clock (#3120): a fixture that isolated HOME may shorten the
 * wait after a reset; nothing else may. */
export function limitAfterResetMs(): number | undefined {
  const raw = process.env.SAGAX_TEST_LIMIT_AFTER_RESET_MS;
  if (!raw || !process.env.SAGAX_DATA_DIR || process.env.SAGAX_DATA_DIR !== process.env.HOME) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function createLimitFailoverStore(
  dataDir: string,
  coordinator: Pick<Coordinator, "requestRoot" | "continueRoot" | "children">,
): LimitFailoverStore {
  return new LimitFailoverStore({
    file: join(dataDir, "limit-failovers.json"),
    now: () => Date.now(),
    afterResetMs: limitAfterResetMs(),
    awaitingTeammates(threadId, messageId) {
      const root = coordinator.requestRoot(threadId, messageId);
      return !!root && coordinator.continueRoot(root, null) === "continued" && coordinator.children(root).length > 0;
    },
  });
}
