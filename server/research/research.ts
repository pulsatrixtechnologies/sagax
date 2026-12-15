// Deep research (plan lot 2): starting a run, its search into the journal,
// and its first private page. No model call and no read of a page live here
// yet; those are lot 3. One path per thing: the run record is the store
// (server/research/store.ts), the search is the one step sagax_web_search
// uses (server/web-search/person-search.ts) or the engine's own search
// (server/web-search/native.ts); a second list, store or route is never made.
import { wrapUntrusted } from "../../shared/safety-review.ts";
import { RESEARCH_QUESTION_MAX, RESEARCH_TOOL_NAME } from "../../shared/research.ts";
import type { PersonSearchOutcome } from "../web-search/person-search.ts";
import { formatWebSearchResults } from "../web-search/providers.ts";
import { createResearchStore, type ResearchRun, type ResearchScope } from "./store.ts";

/** How many results the first search of a run keeps in its journal. */
export const RESEARCH_SEARCH_RESULTS = 5;

/** What this turn can search with. A run uses one, never both: the engine's
 * own search when it has one (never billed as a provider call), else the
 * person's saved provider. */
export interface ResearchSearcher {
  native: boolean;
  /** One search with the person's saved provider, behind the address refusal
   * sagax_web_search applies. Not called when `native` is true. */
  search(query: string): Promise<PersonSearchOutcome>;
}

export type ResearchPageProposal =
  | { ok: true; pageId: string; version: number }
  | { ok: false; status: number; error: string };

/** What starting a research needs. The caller binds each to its own one
 * existing path: the store of runs, the web search step, the page store. */
export interface ResearchStartDeps {
  dataDir: string;
  /** Whose research this turn starts: the person who asked. The run, its page
   * and the search key are all that person's. null when the turn names no
   * person on an organization server. */
  scope(): ResearchScope | null;
  /** Whether the conversation belongs to this bot. */
  ownsThread(botId: string, threadId: string): boolean;
  /** Whether the conversation is confidential (server/threads/confidential-threads.ts).
   * A research is allowed there and all of it stays in that conversation:
   * the run, its question, its sources and its report page. */
  confidential(threadId: string): boolean;
  search(): ResearchSearcher;
  /** The report page: a new private version of the run's page, or its first
   * version when the run has none yet. */
  propose(input: {
    ownerId: string | undefined;
    botId: string;
    threadId: string;
    pageId: string | undefined;
    title: string;
    content: string;
    /** The page stays in its conversation: never published, shared or
     * opened from another conversation, and deleted with it. */
    conversationOnly: boolean;
  }): ResearchPageProposal;
}

function researchQuestionOf(raw: unknown): string | null {
  const question = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!question || question.length > RESEARCH_QUESTION_MAX) return null;
  return question;
}

export type StartResearchOutcome = { ok: true; run: ResearchRun; text: string } | { ok: false; status: number; error: string };

/** Start a research for the person who asked. Pure of side effects beyond
 * the store, the search and the page store. A run that cannot go on (no
 * search, a refused address, a provider error, a page the store refuses) is
 * left blocked, never running with nothing behind it. A run its person
 * stopped while it searched stays stopped: no journal step, no page. */
export async function startResearch(
  deps: ResearchStartDeps,
  input: { botId: string; threadId: string; question?: unknown; runId?: unknown },
): Promise<StartResearchOutcome> {
  if (!deps.ownsThread(input.botId, input.threadId)) {
    return { ok: false, status: 403, error: "source conversation does not belong to sender" };
  }
  const question = researchQuestionOf(input.question);
  if (!question) return { ok: false, status: 400, error: `question: what the report is about, at most ${RESEARCH_QUESTION_MAX} characters.` };

  const scope = deps.scope();
  if (!scope) {
    return { ok: false, status: 401, error: "This turn names no person: a research belongs to the person who starts it." };
  }
  const store = createResearchStore(deps.dataDir);

  const runId = typeof input.runId === "string" ? input.runId.trim() : "";
  let run: ResearchRun;
  if (runId) {
    const existing = store.get(scope, runId);
    // Nothing goes into or out of a confidential conversation: a run that
    // stays in its conversation is continued only from there, and a
    // confidential conversation continues only runs marked to stay in it. An
    // unmarked run, its own from before it was made confidential included,
    // would carry the new question into an ordinary page and outlive the
    // conversation; the bot starts a new, marked run there instead.
    const elsewhere = existing !== null && (existing.conversationOnly === true
      ? existing.conversation !== input.threadId
      : deps.confidential(input.threadId) || deps.confidential(existing.conversation));
    if (!existing || existing.bot !== input.botId || elsewhere) {
      return { ok: false, status: 404, error: `That research does not exist. ${RESEARCH_TOOL_NAME} without research_id starts a new one.` };
    }
    // A further request on the same subject: the same journal, the same page.
    run = store.save(scope, { ...existing, status: "running", question, pageId: existing.pageId });
  } else {
    run = store.create(scope, { bot: input.botId, conversation: input.threadId, question, ...(deps.confidential(input.threadId) ? { conversationOnly: true as const } : {}) });
  }
  // Every write after this point goes through `advance`: the person may stop
  // or drop the run while its search is out, and a run that is no longer
  // running takes no journal step, no page and no new state. Stopped stays
  // stopped; a later start with its research_id resumes it.
  const startedId = run.id;
  const halted = (kept: ResearchRun | null): StartResearchOutcome => kept
    ? { ok: true, run: kept, text: `Research ${kept.id} was stopped by its person while it searched. Nothing was written after the stop, and it stays stopped until it is resumed.` }
    : { ok: false, status: 404, error: "That research was dropped by its person while it searched. Nothing was written." };

  const searcher = deps.search();
  let found = "";
  if (!searcher.native) {
    const outcome = await searcher.search(question);
    if (!outcome.ok) {
      const blocked = store.advance(scope, startedId, (kept) => ({ ...kept, status: "blocked" }));
      if (!blocked.written) return halted(blocked.run);
      // No provider: the sentence Settings already uses, as the tool's answer.
      if (outcome.status === 404) return { ok: true, run: blocked.run, text: outcome.error };
      return { ok: false, status: outcome.status, error: outcome.error };
    }
    const results = outcome.results.map((result) => ({ title: result.title, address: result.url, excerpt: result.snippet }));
    const searched = store.advance(scope, startedId, (kept) => ({ ...kept, journal: [...kept.journal, { kind: "search", query: question, results, done: true }] }));
    if (!searched.written) return halted(searched.run);
    run = searched.run;
    found = ` Its first search is kept in its journal. ${wrapUntrusted("web search", formatWebSearchResults(question, outcome.provider, outcome.results))}`;
  }

  // The first private page: one run keeps one page id, a later start on the
  // same run passes it back and never makes a second page (lot 3 adds versions).
  const proposed = deps.propose({
    ownerId: run.person || undefined,
    botId: run.bot,
    threadId: run.conversation,
    pageId: run.pageId ?? undefined,
    title: `Research: ${question}`.slice(0, 120),
    content: `# ${question}\n\n_Research started. This first version holds the question only._\n`,
    conversationOnly: run.conversationOnly === true,
  });
  if (!proposed.ok) {
    store.advance(scope, startedId, (kept) => ({ ...kept, status: "blocked" }));
    return { ok: false, status: proposed.status, error: proposed.error };
  }
  const paged = store.advance(scope, startedId, (kept) => ({ ...kept, pageId: proposed.pageId }));
  if (!paged.written) return halted(paged.run);
  run = paged.run;

  return {
    ok: true,
    run,
    text: `Research ${run.id} started. Its report is page ${run.pageId}, ${
      run.conversationOnly
        ? "private to this person and kept with this confidential conversation: it is never published or shared, and it is deleted with the conversation."
        : "private to this person and in their Library as any page."
    }${
      searcher.native ? " This engine searches the web on its own, so no provider search ran." : found
    }`,
  };
}
