// The person's research routes (deep research lot 2): the runs of the person
// who signs in, never another person's and never an administrator's list.
// Same shape as the person's web search (server/routes/web-search.ts):
//
//   GET    /api/me/research        { runs: summary[] } this person's runs
//   GET    /api/me/research/:id    { run } with its journal
//   POST   /api/me/research/:id/stop   stop it; the page keeps its last version
//   DELETE /api/me/research/:id        drop the run; the page stays
//
// The record stores no key and no token, so the answer is the record as it is
// kept. An organization session with no person is refused: a research belongs
// to the person who started it.
import { createResearchStore, ResearchStoreError, type ResearchRun, type ResearchScope } from "../research/store.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const RESEARCH_ME_PATH = "/api/me/research";
const ONE = /^\/api\/me\/research\/([\w-]+)(\/stop)?$/;

export interface ResearchRouteDeps {
  dataDir(): string;
  /** Whose research this session reads: null when it names no person. */
  scope(auth: RequestAuth): ResearchScope | null;
  /** Whether this request is made on the person's behalf (a bot acting as
   * them, an AI client). A run that stays in its confidential conversation
   * is not there for such a request: not listed, and 404 by id. */
  delegated?(): boolean;
}

/** What a person is told of one of their runs. Pure. */
export function researchSummary(run: ResearchRun) {
  return {
    id: run.id,
    bot: run.bot,
    conversation: run.conversation,
    pageId: run.pageId,
    status: run.status,
    question: run.question,
    steps: run.journal.length,
    // it stays in its confidential conversation, as its report page does
    ...(run.conversationOnly ? { conversationOnly: true as const } : {}),
  };
}

export function createResearchRoutes(deps: ResearchRouteDeps): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    if (path !== RESEARCH_ME_PATH && !ONE.test(path)) return PASS;
    res.setHeader("cache-control", "no-store");
    const scope = deps.scope(auth);
    if (!scope) return json(res, 401, { error: "Research belongs to one person: sign in first." });
    const store = createResearchStore(deps.dataDir());
    const onBehalf = deps.delegated?.() === true;
    try {
      if (path === RESEARCH_ME_PATH) {
        if (method !== "GET") return json(res, 405, { error: "GET only" });
        return json(res, 200, { runs: store.list(scope).filter((run) => !(onBehalf && run.conversationOnly)).map(researchSummary) });
      }
      const id = ONE.exec(path)![1]!;
      if (onBehalf && store.get(scope, id)?.conversationOnly) return json(res, 404, { error: "No research with that id." });
      if (ONE.exec(path)![2] === "/stop") {
        if (method !== "POST") return json(res, 405, { error: "POST only" });
        const stopped = store.stop(scope, id);
        return stopped ? json(res, 200, { run: researchSummary(stopped) }) : json(res, 404, { error: "No research with that id." });
      }
      if (method === "DELETE") {
        const removed = store.remove(scope, id);
        return removed ? json(res, 200, { ok: true }) : json(res, 404, { error: "No research with that id." });
      }
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      const run = store.get(scope, id);
      return run ? json(res, 200, { run }) : json(res, 404, { error: "No research with that id." });
    } catch (error) {
      if (error instanceof ResearchStoreError) return json(res, error.status, { error: error.message, code: error.code });
      throw error;
    }
  };
}