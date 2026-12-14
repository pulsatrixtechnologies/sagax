// Sending an approved draft later (D-20261213-034): the routes of lot 2.
//
//   GET  /api/scheduled-sends            -> { sends: [{ id, receipt, botId, threadId, messageId }] }
//   POST /api/scheduled-sends/:id/cancel -> { ok, receipt } (the person stops their send)
//   GET  /api/scheduled-sends/journal    -> { journal: [JournalLine] }
//
// A scheduled send belongs to the person: every route runs for the person
// behind the request and reads only their own sends (the store is theirs).
// Nobody else reads, changes or cancels one: an administrator, another
// person, a bot's shell or a service reaches no send of theirs. Nothing
// here sends: the schedule, the cancel and the journal only.
//
// Pure move style: the host is passed explicitly; the person's stores are
// built here from the host's data (the same folder their Memory lives in).

import { join } from "node:path";

import { PASS, type RouteHandler } from "../routes/table.ts";
import { cancelScheduledSend, listScheduledSends, scheduledSendJournal, type ScheduledSendActor } from "../scheduled-sends/scheduled-send-service.ts";
import { ScheduledSendStore } from "../scheduled-sends/scheduled-send-store.ts";
import { memoryOwnerOf } from "../person-memory/memory-hub.ts";

export type Host = Record<string, any>;

/** The person behind the request, or null: a bot's shell or a service has
 * no schedule of their own to read. */
function personOf(host: Host, auth: unknown): ScheduledSendActor | null {
  const owner = memoryOwnerOf(auth as never, { operator: (who: unknown) => host.viewerIsOperator(who), principal: (who: unknown) => host.sessionPrincipal(who) });
  if (!owner) return null;
  const person = owner.person ?? host.localPrincipalId();
  if (typeof person !== "string" || !person.trim()) return null;
  return { person: person.trim(), actor: person.trim() };
}

/** The person's store: their scheduled-sends folder, beside their Memory,
 * sealed under their key when the server seals content. */
function storeFor(host: Host, person: string): ScheduledSendStore {
  const dataDir = host.DATA_DIR as string;
  const root = person === host.localPrincipalId()
    ? join(dataDir, "scheduled-sends")
    : join(dataDir, "principals", person, "scheduled-sends");
  const seal = host.IDENTITY?.kind === "perspicax" ? { scope: { owner: person }, label: person } : undefined;
  return new ScheduledSendStore({ root, ...(seal ? { seal } : {}) });
}

export function createScheduledSendRoutes(getHost: () => Host): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    const host = getHost();
    const person = personOf(host, auth);
    if (!person) return PASS;
    const store = storeFor(host, person.person);
    if (method === "GET" && path === "/api/scheduled-sends") {
      res.setHeader("cache-control", "no-store");
      return json(res, 200, { sends: listScheduledSends(store, person) });
    }
    if (method === "GET" && path === "/api/scheduled-sends/journal") {
      res.setHeader("cache-control", "no-store");
      return json(res, 200, { journal: scheduledSendJournal(store, person) });
    }
    const cancel = method === "POST" ? /^\/api\/scheduled-sends\/([\w-]+)\/cancel$/.exec(path) : null;
    if (cancel) {
      const result = cancelScheduledSend(store, cancel[1]!, person);
      if (!result.ok) return json(res, result.refusal.status, { error: result.refusal.error, code: result.refusal.code });
      return json(res, 200, { ok: true, receipt: result.receipt });
    }
    return PASS;
  };
}