// POST /api/internal/research: start_research (deep research lot 2). The
// same shape as /api/internal/web-search (server/routes/web-search-internal.ts):
// behind the per-turn capability, the person is the conversation's, the
// answer carries no key. Starting a run, its search into the journal and its
// first private page live in server/research/research.ts.
import { RESEARCH_QUESTION_MAX } from "../../shared/research.ts";
import { startResearch, type ResearchPageProposal, type ResearchSearcher } from "../research/research.ts";
import type { InternalCapabilityView, InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

export const RESEARCH_INTERNAL_PATH = "/api/internal/research";

export interface ResearchInternalDeps {
  dataDir(): string;
  /** Organization server: runs are kept under the person who started them. */
  organization(): boolean;
  /** The person this conversation belongs to (threadOwner), the same verdict
   * the page store takes: the run and its page are that person's. */
  person(botId: string, threadId: string): string | null;
  ownsThread(botId: string, threadId: string): boolean;
  search(capability: InternalCapabilityView): ResearchSearcher;
  /** The first private version of the report page. */
  propose(input: {
    ownerId: string | undefined;
    botId: string;
    threadId: string;
    pageId: string | undefined;
    title: string;
    content: string;
  }): ResearchPageProposal;
}

export function createResearchInternalRoutes(deps: ResearchInternalDeps): InternalRouteHandler {
  return async ({ res, path, method, json, capability, readBody }) => {
    if (!(method === "POST" && path === RESEARCH_INTERNAL_PATH)) return PASS;
    const body = await readBody();
    const question = typeof body.question === "string" ? body.question.replace(/\s+/g, " ").trim().slice(0, RESEARCH_QUESTION_MAX) : "";
    if (!question) return json(res, 400, { error: "question: what the report is about." });
    const runId = typeof body.page_id === "string" ? body.page_id.trim() : undefined;
    const result = await startResearch(
      {
        dataDir: deps.dataDir(),
        organization: deps.organization(),
        person: deps.person,
        ownsThread: deps.ownsThread,
        search: () => deps.search(capability),
        propose: deps.propose,
      },
      { botId: capability.botId, threadId: capability.threadId, question, ...(runId ? { runId } : {}) },
    );
    if (!result.ok) return json(res, result.status, { error: result.error });
    return json(res, 201, { runId: result.run.id, pageId: result.run.pageId, status: result.run.status, text: result.text });
  };
}