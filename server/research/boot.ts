// This process's claim on research runs. One boot id for the whole start, so
// a run a dead boot left running is taken once and a second pass takes nothing.
import { randomBytes } from "node:crypto";

import { createResearchStore, type ResearchRun } from "./store.ts";

let bootId: string | null = null;

/** The id of this process. A later step of the same start uses this same id. */
export function currentResearchBootId(): string {
  bootId ??= randomBytes(8).toString("hex");
  return bootId;
}

/** Claim every running research a previous process left, once for this start. */
export function claimResearchOnBoot(dataDir: string): ResearchRun[] {
  return createResearchStore(dataDir).claimOnBoot(currentResearchBootId());
}
