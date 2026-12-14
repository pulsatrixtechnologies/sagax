// Deep research lot 2: start_research creates one run and one page, the
// search goes into the journal, a second start on the same run makes no
// second page, a member with no search provider is blocked with the existing
// sentence, a native engine never runs the provider search, an organization
// conversation with no person starts nothing, and nothing crosses people.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { RESEARCH_NO_SEARCH, startResearch, type ResearchStartDeps } from "./research.ts";
import { createResearchStore, researchScope } from "./store.ts";
import type { WebSearchResult } from "../web-search/providers.ts";

const KEY = "test-key-not-real-1111-lmno";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const RESULTS: WebSearchResult[] = [
  { title: "Delta facts", url: "https://example.com/delta", snippet: "a river mouth" },
  { title: "More", url: "https://example.org/other", snippet: "other text" },
];

/** A fake provider: runWebSearch reaches the global fetch, so the fake counts
 * its HTTP calls here. */
function fakeProvider() {
  const calls: string[] = [];
  const real = globalThis.fetch;
  const fetch: typeof globalThis.fetch = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ web: { results: RESULTS.map((r) => ({ title: r.title, url: r.url, description: r.snippet })) } }), { status: 200 });
  }) as typeof fetch;
  return {
    calls,
    use() { globalThis.fetch = fetch; },
    restore() { globalThis.fetch = real; },
  };
}

function setup(over: Partial<ResearchStartDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-research-start-"));
  dirs.push(dir);
  const proposals: Array<Record<string, unknown>> = [];
  let pages = 0;
  const base: ResearchStartDeps = {
    dataDir: dir,
    organization: false,
    person: () => null,
    ownsThread: () => true,
    search: () => ({ native: false, config: () => ({ provider: "brave", key: KEY }) }),
    propose: (input) => {
      proposals.push({ ...input });
      // A fake page store: no page id for a version of a page that exists.
      return { ok: true, pageId: input.pageId ?? `page-${++pages}-x1y2z3`, version: 1 };
    },
    ...over,
  };
  return { dir, proposals, base };
}

const QUESTION = "the river delta";

describe("startResearch", () => {
  it("starts one run, searches with the person's provider into the journal, and makes one page", async () => {
    const fake = fakeProvider();
    fake.use();
    try {
      const { dir, base } = setup();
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
      expect(fake.calls).toHaveLength(1);
      expect(out.text).toContain("https://example.com/delta");
      expect(out.text).not.toContain(KEY);
      const stored = createResearchStore(dir).list({ organization: false });
      expect(stored).toHaveLength(1);
      expect(stored[0]?.id).toBe(out.run.id);
      expect(readFileSync(join(dir, "research.json"), "utf8")).not.toContain(KEY);
    } finally {
      fake.restore();
    }
  });

  it("a second start on the same run keeps one page id and appends to the journal", async () => {
    const fake = fakeProvider();
    fake.use();
    try {
      const { base } = setup();
      const first = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const again = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "the river delta, further", runId: first.run.id });
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      expect(again.run.id).toBe(first.run.id);
      expect(again.run.pageId).toBe(first.run.pageId);
      expect(again.run.journal.filter((step) => step.kind === "search")).toHaveLength(2);
      expect(again.run.question).toBe("the river delta, further");
    } finally {
      fake.restore();
    }
  });

  it("blocks with the existing sentence and writes nothing else when there is no search", async () => {
    const fake = fakeProvider();
    fake.use();
    try {
      const { base } = setup({ search: () => ({ native: false, config: () => null }) });
      const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.run.status).toBe("blocked");
      // The sentence the internal web search route already answers.
      expect(out.text).toBe(RESEARCH_NO_SEARCH);
      expect(fake.calls).toHaveLength(0);
      expect(out.run.journal).toHaveLength(0);
    } finally {
      fake.restore();
    }
  });

  it("a native engine is not also billed as a provider search", async () => {
    const fake = fakeProvider();
    fake.use();
    try {
      const { base } = setup({ search: () => ({ native: true, config: () => ({ provider: "brave", key: KEY }) }) });
      const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(fake.calls).toHaveLength(0);
      expect(out.run.journal.some((step) => step.kind === "search")).toBe(false);
      expect(out.text).toContain("engine searches the web with its own search");
    } finally {
      fake.restore();
    }
  });

  it("refuses an organization conversation with no person", async () => {
    const { base } = setup({ organization: true, person: () => null });
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "x" })).toMatchObject({ ok: false, status: 401 });
  });

  it("another member's file never receives this run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-research-start-"));
    dirs.push(dir);
    const base: ResearchStartDeps = {
      dataDir: dir,
      organization: true,
      person: () => "pr_ada",
      ownsThread: () => true,
      search: () => ({ native: false, config: () => null }),
      propose: () => ({ ok: true, pageId: "page-x1y2z3", version: 1 }),
    };
    const out = await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: QUESTION });
    expect(out.ok).toBe(true);
    const store = createResearchStore(dir);
    const ada = researchScope(true, "pr_ada")!;
    const bob = researchScope(true, "pr_bob")!;
    expect(store.list(ada)).toHaveLength(1);
    expect(store.list(bob)).toEqual([]);
  });

  it("refuses a conversation that is not this bot's, and a question that is empty", async () => {
    const { base } = setup({ ownsThread: () => false });
    expect(await startResearch(base, { botId: "bot-1", threadId: "thread-1", question: "x" })).toMatchObject({ ok: false, status: 403 });
    const { base: own } = setup();
    expect(await startResearch(own, { botId: "bot-1", threadId: "thread-1", question: "   " })).toMatchObject({ ok: false, status: 400 });
  });
});