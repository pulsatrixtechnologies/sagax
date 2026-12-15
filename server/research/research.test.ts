// Deep research lot 2: start_research creates one run and one page, the
// search goes into the journal, a second start on the same run makes no
// second page, a person with no search provider is blocked with the existing
// sentence, a native engine never runs the provider search, a turn that names
// no person starts nothing, nothing crosses people, and a run that cannot go
// on is left blocked, never running with nothing behind it. A run its person
// stops while its search is out stays stopped (no journal step, no page), and
// a later start on it resumes it. A research started from a confidential
// conversation is allowed and stays in it: the run and its page are marked,
// and no run crosses that conversation's edge.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { startResearch, type ResearchStartDeps } from "./research.ts";
import { createResearchStore, researchScope } from "./store.ts";
import { NO_WEB_SEARCH_PROVIDER, personWebSearch, type PersonSearchOutcome } from "../web-search/person-search.ts";
import type { WebSearchConfig, WebSearchResult } from "../web-search/providers.ts";

const KEY = "test-key-not-real-1111-lmno";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const RESULTS: WebSearchResult[] = [
  { title: "Delta facts", url: "https://example.com/delta", snippet: "a river mouth" },
  { title: "More", url: "https://example.org/other", snippet: "other text" },
];

/** The real search step over a fake provider: every HTTP call is counted. */
function provider(config: WebSearchConfig | null = { provider: "brave", key: KEY }, status = 200) {
  const calls: string[] = [];
  const search = (query: string) => personWebSearch({
    config: () => config,
    fetch: async (url) => {
      calls.push(url);
      return new Response(JSON.stringify({ web: { results: RESULTS.map((r) => ({ title: r.title, url: r.url, description: r.snippet })) } }), { status });
    },
  }, query, { count: 5 });
  return { calls, search };
}

function setup(over: Partial<ResearchStartDeps> = {}, fake = provider()) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-research-start-"));
  dirs.push(dir);
  const proposals: Array<Record<string, unknown>> = [];
  let pages = 0;
  const base: ResearchStartDeps = {
    dataDir: dir,
    scope: () => ({ organization: false }),
    ownsThread: () => true,
    confidential: () => false,
    search: () => ({ native: false, search: fake.search }),
    propose: (input) => {
      proposals.push({ ...input });
      // A fake page store: no new page id for a version of a page that exists.
      return { ok: true, pageId: input.pageId ?? `page-${++pages}-x1y2z3`, version: 1 };
    },
    ...over,
  };
  return { dir, proposals, base, calls: fake.calls };
}

const QUESTION = "the river delta";

describe("startResearch", () => {
  it("starts one run, searches with the person's provider into the journal, and makes one page", async () => {
    const { dir, base, calls, proposals } = setup();
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.run.person).toBe("");
    expect(out.run.status).toBe("running");
    const search = out.run.journal.find((step) => step.kind === "search");
    expect(search).toMatchObject({ kind: "search", query: QUESTION, done: true });
    if (search && search.kind === "search") {
      expect(search.results.map((hit) => hit.address)).toEqual(["https://example.com/delta", "https://example.org/other"]);
    }
    expect(calls).toHaveLength(1);
    expect(proposals).toHaveLength(1);
    expect(out.run.pageId).toBe("page-1-x1y2z3");
    // what the bot reads names the run and its page, carries the results as
    // untrusted data, and promises nothing this lot does not do
    expect(out.text).toContain(out.run.id);
    expect(out.text).toContain("page-1-x1y2z3");
    expect(out.text).toContain("<<<UNTRUSTED source=\"web search\">>>");
    expect(out.text).toContain("https://example.com/delta");
    expect(out.text).not.toMatch(/card|continues|keeps going/i);
    expect(out.text).not.toContain(KEY);
    const stored = createResearchStore(dir).list({ organization: false });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.id).toBe(out.run.id);
    expect(readFileSync(join(dir, "research.json"), "utf8")).not.toContain(KEY);
  });

  it("a second start on the same run keeps one page id and appends to the journal", async () => {
    const { base, proposals } = setup();
    const first = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "the river delta, further", runId: first.run.id });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.run.id).toBe(first.run.id);
    expect(again.run.pageId).toBe(first.run.pageId);
    expect(proposals.map((proposal) => proposal.pageId)).toEqual([undefined, first.run.pageId]);
    expect(again.run.journal.filter((step) => step.kind === "search")).toHaveLength(2);
    expect(again.run.question).toBe("the river delta, further");
    // another bot of the same person does not go on with this run
    expect(await startResearch(base, { botId: "bot-2", threadId: "thread-1", question: QUESTION, runId: first.run.id })).toMatchObject({ ok: false, status: 404 });
  });

  it("blocks with the existing sentence and writes nothing else when there is no search", async () => {
    const { base, calls, proposals } = setup({}, provider(null));
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.run.status).toBe("blocked");
    // The sentence the internal web search route answers, from the one step.
    expect(out.text).toBe(NO_WEB_SEARCH_PROVIDER);
    expect(calls).toHaveLength(0);
    expect(out.run.journal).toHaveLength(0);
    expect(proposals).toHaveLength(0);
  });

  it("a native engine is not also billed as a provider search", async () => {
    const { base, calls } = setup({ search: () => ({ native: true, search: async () => { throw new Error("a native engine never runs the provider search"); } }) });
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(calls).toHaveLength(0);
    expect(out.run.journal.some((step) => step.kind === "search")).toBe(false);
    expect(out.run.pageId).toBe("page-1-x1y2z3");
    expect(out.text).toContain("searches the web on its own");
  });

  it("a provider that fails leaves the run blocked, with no page and no search step", async () => {
    const { dir, base, proposals } = setup({}, provider({ provider: "brave", key: KEY }, 500));
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out).toMatchObject({ ok: false, status: 502 });
    expect(proposals).toHaveLength(0);
    const [run] = createResearchStore(dir).list({ organization: false });
    expect(run).toMatchObject({ status: "blocked", pageId: null, journal: [] });
  });

  it("a page the store refuses leaves the run blocked", async () => {
    const { dir, base } = setup({ propose: () => ({ ok: false, status: 409, error: "The pages are full." }) });
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out).toEqual({ ok: false, status: 409, error: "The pages are full." });
    const [run] = createResearchStore(dir).list({ organization: false });
    expect(run).toMatchObject({ status: "blocked", pageId: null });
  });

  /** A search that stays out until the test lets it come back. */
  function heldSearch(outcome: PersonSearchOutcome = { ok: true, provider: "brave", results: RESULTS }) {
    let release = () => {};
    const out = new Promise<PersonSearchOutcome>((resolve) => { release = () => resolve(outcome); });
    return { release, searcher: () => ({ native: false, search: () => out }) };
  }

  it("a run its person stops while it searches stays stopped: no journal step, no page; a later start resumes it", async () => {
    const held = heldSearch();
    const { dir, base, proposals } = setup({ search: held.searcher });
    const store = createResearchStore(dir);
    const solo = { organization: false } as const;
    const pending = startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    const [started] = store.list(solo);
    expect(started).toMatchObject({ status: "running" });
    // the person's Stop, through the store their route calls
    expect(store.stop(solo, started!.id)).toMatchObject({ status: "stopped" });
    held.release();
    const out = await pending;
    expect(out).toMatchObject({ ok: true, run: { id: started!.id, status: "stopped", pageId: null, journal: [] } });
    if (out.ok) {
      expect(out.text).toContain("stopped");
      expect(out.text).not.toContain("https://example.com/delta");
    }
    expect(proposals).toHaveLength(0);
    expect(store.list(solo)).toEqual([expect.objectContaining({ id: started!.id, status: "stopped", pageId: null, journal: [] })]);

    // Retry: the same run goes on, with its search and its one page
    const { base: again, proposals: later } = setup({ dataDir: dir });
    const resumed = await startResearch(again, { botId: "bot-1", threadId: "thread-1", question: QUESTION, runId: started!.id });
    expect(resumed).toMatchObject({ ok: true, run: { id: started!.id, status: "running", pageId: "page-1-x1y2z3" } });
    expect(later).toHaveLength(1);
    expect(store.list(solo)[0]?.journal.filter((step) => step.kind === "search")).toHaveLength(1);
  });

  it("a stop during a search that then fails stays stopped, never blocked; a run dropped meanwhile is not written back", async () => {
    const failing = heldSearch({ ok: false, status: 502, error: "The web search failed." });
    const { dir, base, proposals } = setup({ search: failing.searcher });
    const store = createResearchStore(dir);
    const solo = { organization: false } as const;
    const pending = startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    store.stop(solo, store.list(solo)[0]!.id);
    failing.release();
    expect(await pending).toMatchObject({ ok: true, run: { status: "stopped" } });
    expect(store.list(solo)).toEqual([expect.objectContaining({ status: "stopped", pageId: null, journal: [] })]);

    const held = heldSearch();
    const second = setup({ search: held.searcher });
    const other = createResearchStore(second.dir);
    const dropped = startResearch(second.base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(other.remove(solo, other.list(solo)[0]!.id)).toBe(true);
    held.release();
    expect(await dropped).toMatchObject({ ok: false, status: 404 });
    expect(other.list(solo)).toEqual([]);
    expect([...proposals, ...second.proposals]).toHaveLength(0);
  });

  // The owner's choice for a confidential conversation: a research is allowed there and all of it stays private.
  it("from a confidential conversation the research is allowed: the run and its page are marked to stay in it", async () => {
    const { dir, base, proposals, calls } = setup({ confidential: (threadId) => threadId === "thread-secret" });
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-secret", question: QUESTION });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(calls).toHaveLength(1);
    expect(out.run).toMatchObject({ status: "running", conversation: "thread-secret", conversationOnly: true });
    expect(proposals).toEqual([expect.objectContaining({ threadId: "thread-secret", conversationOnly: true })]);
    expect(out.text).toContain("kept with this confidential conversation");
    expect(out.text).not.toContain("in their Library as any page");
    expect(createResearchStore(dir).get({ organization: false }, out.run.id)?.conversationOnly).toBe(true);
    // the same conversation goes on with it: the same page, still marked
    const again = await startResearch(base, { botId: "bot-1", threadId: "thread-secret", question: "the delta, part two", runId: out.run.id });
    expect(again).toMatchObject({ ok: true, run: { id: out.run.id, conversationOnly: true, pageId: out.run.pageId } });
    expect(proposals[1]).toMatchObject({ pageId: out.run.pageId, conversationOnly: true });

    // an ordinary conversation is as before: no mark, a page of the Library
    const plain = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(plain).toMatchObject({ ok: true });
    if (!plain.ok) return;
    expect(plain.run.conversationOnly).toBeUndefined();
    expect(proposals[2]).toMatchObject({ threadId: "thread-1", conversationOnly: false });
    expect(plain.text).toContain("in their Library as any page");
  });

  it("nothing goes into or out of a confidential conversation: its run is not continued from another one, and it continues no other's", async () => {
    const secret = new Set(["thread-secret"]);
    const { dir, base, proposals, calls } = setup({ confidential: (threadId) => secret.has(threadId) });
    const store = createResearchStore(dir);
    const kept = await startResearch(base, { botId: "bot-1", threadId: "thread-secret", question: "a private matter" });
    const plain = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    if (!kept.ok || !plain.ok) throw new Error("start");
    const before = { searches: calls.length, pages: proposals.length, runs: JSON.stringify(store.list({ organization: false })) };

    // from an ordinary conversation, the confidential one's run does not exist
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "tell me more", runId: kept.run.id })).toMatchObject({ ok: false, status: 404 });
    // from the confidential conversation, an ordinary run is not pulled in (its question would leave with it)
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-secret", question: "the private follow-up", runId: plain.run.id })).toMatchObject({ ok: false, status: 404 });
    // the mark alone is enough, were the conversation no longer known as confidential
    secret.clear();
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "tell me more", runId: kept.run.id })).toMatchObject({ ok: false, status: 404 });
    expect({ searches: calls.length, pages: proposals.length, runs: JSON.stringify(store.list({ organization: false })) }).toEqual(before);

    // two ordinary conversations of the same bot still share a run, as before
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-2", question: "the delta again", runId: plain.run.id })).toMatchObject({ ok: true, run: { id: plain.run.id } });
  });

  it("a conversation made confidential after its research started continues it no more: 404, and a new start there is marked", async () => {
    const secret = new Set<string>();
    const { dir, base, proposals, calls } = setup({ confidential: (threadId) => secret.has(threadId) });
    const store = createResearchStore(dir);
    const plain = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    if (!plain.ok) throw new Error("start");
    secret.add("thread-1");
    const before = { searches: calls.length, pages: proposals.length, runs: JSON.stringify(store.list({ organization: false })) };

    // the question asked inside the confidential conversation never reaches the unmarked run or its ordinary page
    const resumed = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "PRIVATE_FOLLOW_UP", runId: plain.run.id });
    expect(resumed).toMatchObject({ ok: false, status: 404 });
    if (!resumed.ok) expect(resumed.error).toContain("without research_id starts a new one");
    expect({ searches: calls.length, pages: proposals.length, runs: JSON.stringify(store.list({ organization: false })) }).toEqual(before);

    // the bot starts a new run there: marked, with a page that stays in the conversation
    const fresh = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "PRIVATE_FOLLOW_UP" });
    expect(fresh).toMatchObject({ ok: true, run: { conversation: "thread-1", conversationOnly: true } });
    if (!fresh.ok) return;
    expect(fresh.run.id).not.toBe(plain.run.id);
    expect(proposals.at(-1)).toMatchObject({ threadId: "thread-1", conversationOnly: true });
    expect(proposals.at(-1)?.pageId).toBeUndefined();
    expect(store.get({ organization: false }, plain.run.id)?.question).toBe(QUESTION);
  });

  it("refuses a turn that names no person", async () => {
    const { dir, base } = setup({ scope: () => null });
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "x" })).toMatchObject({ ok: false, status: 401 });
    expect(createResearchStore(dir).list({ organization: false })).toEqual([]);
  });

  it("another member's file never receives this run, and the page is the asker's", async () => {
    const ada = researchScope(true, "pr_ada")!;
    const { dir, base, proposals } = setup({ scope: () => ada });
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out.ok).toBe(true);
    const store = createResearchStore(dir);
    expect(store.list(ada)).toHaveLength(1);
    expect(store.list(researchScope(true, "pr_bob")!)).toEqual([]);
    expect(proposals[0]).toMatchObject({ ownerId: "pr_ada" });
  });

  it("refuses a conversation that is not this bot's, and a question that is empty or too long", async () => {
    const { base } = setup({ ownsThread: () => false });
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "x" })).toMatchObject({ ok: false, status: 403 });
    const { base: own } = setup();
    expect(await startResearch(own, { botId: "bot-1", threadId: "thread-1", question: "   " })).toMatchObject({ ok: false, status: 400 });
    expect(await startResearch(own, { botId: "bot-1", threadId: "thread-1", question: "x".repeat(2001) })).toMatchObject({ ok: false, status: 400 });
  });
});
