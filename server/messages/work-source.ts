// Where the work of the request being served comes from, when it is not the person's own words. Set once as a request comes
// in (a bot's own act, by its header; a turn's own tools, by its conversation: request-pipeline/run-internal.ts) and read
// by whatever that request makes that acts later: a routine, a wait, a webhook, a subscription. Each keeps it with its own
// record, through a restart, and gives it to what it starts then (SAVED in
// scripts/testing/line-provenance.guard.test.mjs lists them all). It belongs to the request, whether who asked is still there or not: a
// connection that closes early never makes the work the person's own.
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import { BOT_ACT_ROUTE_HEADER } from "../../shared/agent-tool-headers.ts";
import type { ConfinedBy } from "../../shared/confined-by.ts";
import { isWorkSource, type LineProvenance, type WorkSource } from "../../shared/line-provenance.ts";

interface Work { source: WorkSource; answered: boolean }
const serving = new AsyncLocalStorage<Work | null>();

/** The mark as a record keeps it on disk: absent on an older one, and one that cannot be read is no one's word. */
export const storedWorkSource = z.custom<WorkSource>(isWorkSource).optional().catch("unproven");

/** From here on, this request does that work. Called by the function that serves it, never by one it awaits. */
export function serveWork(source: WorkSource | undefined, response: { once(event: "close", done: () => void): unknown; writableFinished?: boolean }): void {
  if (!source) return serving.enterWith(null);
  const work: Work = { source, answered: false };
  // closed with no answer sent whole, the request is still being served
  response.once("close", () => { work.answered = response.writableFinished === true; });
  serving.enterWith(work);
}

/** What a bot's own act says of the turn that asked it. */
export function actSource(headers: Record<string, string | string[] | undefined>): WorkSource | undefined {
  const said = headers[BOT_ACT_ROUTE_HEADER];
  return isWorkSource(said) ? said : undefined;
}

/** Where what is being made comes from; undefined, the person's own words. What the request goes on with once it is
 * answered is still its work. */
export const workSource = (): WorkSource | undefined => serving.getStore()?.source;

/** The same for a line that a bot hands on, until the request is answered: an engine it started runs on for later turns,
 * the person's own among them, and their lines are not its work. */
export const lineSource = (): WorkSource | undefined => {
  const work = serving.getStore();
  return work?.answered ? undefined : work?.source;
};

/** The same, for work that goes on from a record of its own (a request answered later). */
export const workingFor = <T>(source: WorkSource | undefined, work: () => T): T => serving.run(source ? { source, answered: false } : null, work);

/** The mark an object keeps of it. `kept`: the one it had; what asks before each action is never lost to what does not. */
export const keptSource = (made: WorkSource | undefined, kept?: WorkSource): WorkSource | undefined =>
  kept && kept !== "unproven" ? kept : made ?? kept;

/** The verdict it gives a run, a turn or a queued line: a text's work is confined and asks; the rest is only no one's word. */
export const startsFrom = (source: WorkSource | undefined): { confined?: ConfinedBy; provenance?: Extract<LineProvenance, "unproven"> } =>
  !source ? {} : source === "unproven" ? { provenance: source } : { confined: source };
