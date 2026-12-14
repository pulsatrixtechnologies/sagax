// Deep research (plan lot 2): starting a run, its search into the journal,
// and its first private page. No model call and no read of a page live here
// yet; those are lot 3. One path per thing: the run record is the store
// (server/research/store.ts), the search is the same person's saved provider
// the sagax_web_search tool uses (server/web-search/store.ts, providers.ts)
// or the engine's own search (server/web-search/native.ts); a second list,
// store or route is never made.
import { wrapUntrusted } from "../../shared/safety-review.ts";
import { RESEARCH_QUESTION_MAX } from "../../shared/research.ts";
import { runWebSearch, type WebSearchConfig } from "../web-search/providers.ts";
import { readyConfig } from "../web-search/store.ts";
import { createResearchStore, researchScope, type ResearchRun, type ResearchScope } from "./store.ts";

/** The sentence a run that cannot search gets: the same one the internal
 * web search route answers (server/routes/web-search-internal.ts), so a
 * blocked run says it in the words Settings already uses. */
export const RESEARCH_NO_SEARCH =
  "No web search provider is set up for this person. They can add one in Settings > Models > Web search.";

/** What this turn's engine can search with. A run uses one, never both: the
 * engine's own search when it has one (never billed as a provider call), else
 * the person's saved provider, else the sentence above. */
export interface ResearchSearcher {
  native: boolean;
  /** The person's saved provider and key; null when there are none. */
  config(): WebSearchConfig | null;
}

export type ResearchPageProposal =
  | { ok: true; pageId: string; version: number }
  | { ok: false; status: number; error: string };

/** What starting a research needs. The caller binds each to its own one
 * existing path: the store of runs, the web search store, the page store. */
export interface ResearchStartDeps {
  dataDir: string;
  /** Organization server: runs are kept under the person who started them. */
  organization: boolean;
  /** The person this conversation belongs to (threadOwner in
   * server/threads/thread-privacy.ts): the run and its page are that
   * person's. null when the conversation names nobody (a list is empty). */
  person(botId: string, threadId: string): string | null;
  /** Whether the conversation belongs to this bot. */
  ownsThread(botId: string, threadId: string): boolean;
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
  }): ResearchPageProposal;
}

export function researchQuestionOf(raw: unknown): string | null {
  const question = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!question || question.length > RESEARCH_QUESTION_MAX) return null;
  return question;
}

function formatHits(query: string, hits: ReadonlyArray<{ title: string; address: string; excerpt: string }>): string {
  if (!hits.length) return `No results for: ${query}`;
  return hits.map((hit, index) => `${index + 1}. ${hit.title}\n   ${hit.address}\n   ${hit.excerpt}`).join("\n");
}

/** Start a research for the person of this conversation. Pure of side
 * effects beyond the store, the search and the page store. */
export async function startResearch(
  deps: ResearchStartDeps,
  input: { botId: string; threadId: string; question?: unknown; runId?: unknown },
): Promise<{ ok: true; run: ResearchRun; text: string } | { ok: false; status: number; error: string }> {
  if (!deps.ownsThread(input.botId, input.threadId)) {
    return { ok: false, status: 403, error: "source conversation does not belong to sender" };
  }
  const question = researchQuestionOf(input.question);
  if (!question) return { ok: false, status: 400, error: `question: what the report is about, at most ${RESEARCH_QUESTION_MAX} characters.` };

  // The run belongs to the person of this conversation: a member's own
  // research on an organization server, the operator's on a one-person one.
  // On an organization server the conversation must name a person; the run
  // starts in their own file, and no other person reads it.
  const person = deps.person(input.botId, input.threadId);
  const scope = deps.organization ? researchScope(true, person) : { organization: false } as ResearchScope;
  if (deps.organization && !scope) {
    return { ok: false, status: 401, error: "This conversation names no person: a research belongs to the person who starts it." };
  }
  const ownScope: ResearchScope = scope ?? { organization: false };
  const store = createResearchStore(deps.dataDir);

  const runId = typeof input.runId === "string" ? input.runId.trim() : "";
  let run: ResearchRun;
  if (runId) {
    const existing = store.get(ownScope, runId);
    if (!existing || existing.bot !== input.botId) {
      return { ok: false, status: 404, error: "That research does not exist. start_research without page_id starts a new one." };
    }
    // A further request on the same subject: the same journal, the same page.
    run = store.save(ownScope, { ...existing, status: "running", question, pageId: existing.pageId });
  } else {
    run = store.create(ownScope, { bot: input.botId, conversation: input.threadId, question });
  }

  const searcher = deps.search();
  // No search at all: blocked, the existing sentence, nothing else written.
  if (!searcher.native) {
    const config = searcher.config();
    if (!config || !readyConfig(config)) {
      run = store.save(ownScope, { ...run, status: "blocked" });
      return { ok: true, run, text: RESEARCH_NO_SEARCH };
    }
  }

  // The first private page: one run keeps one page id, a later start on the
  // same run passes it back and never makes a second page (lot 3 adds versions).
  const content = `# ${question}\n\n${
    searcher.native
      ? "_The research is running with the engine's own search. This first version keeps the question while the report is written._\n"
      : "_The research is running. This first version keeps the question while the report is written._\n"
  }`;
  if (!searcher.native) {
    const config = searcher.config()!;
    const results = await runWebSearch(config, question, { count: 5 });
    const hits = results.map((result) => ({ title: result.title, address: result.url, excerpt: result.snippet }));
    run = store.save(ownScope, { ...run, journal: [...run.journal, { kind: "search", query: question, results: hits, done: true }] });
  }

  const proposed = deps.propose({
    ownerId: run.person || undefined,
    botId: run.bot,
    threadId: run.conversation,
    pageId: run.pageId ?? undefined,
    title: `Research: ${question}`.slice(0, 120),
    content,
  });
  if (!proposed.ok) return { ok: false, status: proposed.status, error: proposed.error };
  run = store.save(ownScope, { ...run, pageId: proposed.pageId });

  const hits = run.journal.findLast((step) => step.kind === "search");
  const kept = hits && hits.kind === "search" ? hits.results.length : 0;
  return {
    ok: true,
    run,
    text: `Research ${run.id} started as page ${run.pageId}, private to this person: it is on its card in this conversation and in the Library as any page.${
      searcher.native
        ? " The engine searches the web with its own search; the results stay in the run and the report is written from them."
        : ` The first search is saved in the journal (${kept} result${kept === 1 ? "" : "s"}). ${wrapUntrusted("web search", formatHits(question, hits && hits.kind === "search" ? hits.results : []))}`
    } The research continues from the journal after this turn ends.`,
  };
}

