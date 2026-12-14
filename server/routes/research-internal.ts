// POST /api/internal/research: start_research (deep research lot 2). The
// same shape as /api/internal/web-search (server/routes/web-search-internal.ts):
// behind the per-turn capability, the person is the one who asked, the answer
// carries no key. Starting a run, its search into the journal and its first
// private page live in server/research/research.ts.
import { startResearch, type ResearchStartDeps } from "../research/research.ts";
import type { ResearchScope } from "../research/store.ts";
import type { InternalCapabilityView, InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

export const RESEARCH_INTERNAL_PATH = "/api/internal/research";

export interface ResearchInternalDeps {
  dataDir(): string;
  /** Whose research this turn starts: the person who asked; null when the
   * turn names no person on an organization server. */
  scope(capability: InternalCapabilityView): ResearchScope | null;
  ownsThread: ResearchStartDeps["ownsThread"];
  confidential: ResearchStartDeps["confidential"];
  search(capability: InternalCapabilityView): ReturnType<ResearchStartDeps["search"]>;
  /** The first private version of the report page. */
  propose: ResearchStartDeps["propose"];
}

export function createResearchInternalRoutes(deps: ResearchInternalDeps): InternalRouteHandler {
  return async ({ res, path, method, json, capability, readBody }) => {
    if (!(method === "POST" && path === RESEARCH_INTERNAL_PATH)) return PASS;
    const body = await readBody();
    const runId = typeof body.research_id === "string" ? body.research_id.trim() : "";
    const result = await startResearch(
      {
        dataDir: deps.dataDir(),
        scope: () => deps.scope(capability),
        ownsThread: deps.ownsThread,
        confidential: deps.confidential,
        search: () => deps.search(capability),
        propose: deps.propose,
      },
      { botId: capability.botId, threadId: capability.threadId, question: body.question, ...(runId ? { runId } : {}) },
    );
    if (!result.ok) return json(res, result.status, { error: result.error });
    return json(res, 201, { researchId: result.run.id, pageId: result.run.pageId, status: result.run.status, text: result.text });
  };
}
