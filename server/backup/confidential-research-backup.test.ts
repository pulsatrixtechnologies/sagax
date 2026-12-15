// A workspace backup is an export an admin downloads: the research of a
// confidential conversation (its run, question and sources, its report page
// and what that page keeps on disk) stays out of it, and every other
// person's research and page goes in untouched.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { attachPageLifecycle } from "../pages/page-lifecycle.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import { startResearch, type ResearchStartDeps } from "../research/research.ts";
import { createResearchStore, researchScope } from "../research/store.ts";
import { createWorkspaceBackup, stageWorkspaceBackup } from "../workspace-backup.ts";
import { confidentialPageIds, confidentialPagePath, confidentialResearchCopy, researchFilePath } from "./confidential-research-backup.ts";

const PASSWORD = "correct horse battery staple";
const scratch: string[] = [];
afterEach(() => { for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const threads = new Map([["thread-secret", "bot-1"]]);
const run = (over: Record<string, unknown>) => ({ id: "r1", bot: "bot-1", conversation: "thread-1", pageId: null, status: "done", question: "how rivers form", bootId: null, journal: [], ...over });

describe("a confidential conversation's research in a workspace backup", () => {
  it("knows a person's research file, solo and per person", () => {
    expect(researchFilePath("research.json")).toBe(true);
    expect(researchFilePath("principals/pr_ada/research.json")).toBe(true);
    expect(researchFilePath("principals/pr_ada/web-search.json")).toBe(false);
    expect(researchFilePath("bots/bot-1/research.json")).toBe(false);
    expect(researchFilePath("principals/pr_ada/deep/research.json")).toBe(false);
  });

  it("leaves out the runs of a confidential conversation and the runs marked to stay in theirs, and keeps the others as they are", () => {
    const ordinary = run({ id: "r1" });
    const file = { version: 1, runs: [
      ordinary,
      run({ id: "r2", conversation: "thread-secret", question: "a private matter", conversationOnly: true }),
      // started before the conversation turned confidential: no mark, the conversation says it
      run({ id: "r3", conversation: "thread-secret", question: "an earlier private matter" }),
      // its conversation is no longer in the roster: the mark says it
      run({ id: "r4", conversation: "thread-gone", question: "a deleted private matter", conversationOnly: true }),
      "not a run",
    ] };
    const copy = confidentialResearchCopy("principals/pr_ada/research.json", () => file, threads, new Set());
    expect(copy).toEqual({ version: 1, runs: [ordinary] });
    expect(JSON.stringify(copy)).not.toContain("private matter");
    // the mark alone is enough, with no confidential conversation in the roster
    expect(confidentialResearchCopy("research.json", () => file, new Map(), new Set())).toEqual({ version: 1, runs: [ordinary, run({ id: "r3", conversation: "thread-secret", question: "an earlier private matter" })] });
  });

  it("copies a research file with nothing to leave out as it is, and never reads another file", () => {
    expect(confidentialResearchCopy("research.json", () => ({ version: 1, runs: [run({})] }), threads, new Set())).toBeUndefined();
    const read = () => { throw new Error("read"); };
    expect(confidentialResearchCopy("config.json", read, threads, new Set(["page-secret-1"]))).toBeUndefined();
    expect(confidentialResearchCopy("published-pages.json", read, threads, new Set())).toBeUndefined();
  });

  it("a research file that cannot be read as one goes in empty", () => {
    expect(confidentialResearchCopy("research.json", () => { throw new Error("not JSON"); }, threads, new Set())).toEqual({ version: 1, runs: [] });
    expect(confidentialResearchCopy("research.json", () => ({ version: 1, runs: "a private matter" }), threads, new Set())).toEqual({ version: 1, runs: [] });
  });

  it("leaves out the report page that stays in a confidential conversation, with what it keeps on disk", () => {
    const index = { version: 2, linksAllowed: true, pages: [
      { id: "page-secret-1", threadId: "thread-secret", conversationOnly: true, versions: [{ n: 1, title: "Research: a private matter" }] },
      // an ordinary page made there before the conversation turned confidential stays a page of the Library
      { id: "page-before-1", threadId: "thread-secret", versions: [{ n: 1, title: "Earlier page" }] },
      // a conversation-only page of an ordinary conversation is that conversation's, backed up with it
      { id: "page-plain-01", threadId: "thread-1", conversationOnly: true, versions: [{ n: 1, title: "Draft" }] },
    ] };
    const ids = confidentialPageIds(index, threads);
    expect([...ids]).toEqual(["page-secret-1"]);
    expect([...confidentialPageIds(index, new Map())]).toEqual([]);
    expect([...confidentialPageIds("not an index", threads)]).toEqual([]);

    const copy = confidentialResearchCopy("published-pages.json", () => index, threads, ids);
    expect(copy).toEqual({ version: 2, linksAllowed: true, pages: [index.pages[1], index.pages[2]] });
    expect(JSON.stringify(copy)).not.toContain("a private matter");

    for (const path of ["published-pages/page-secret-1", "published-pages/page-secret-1/1", "published-pages/page-secret-1/live/state.json", "page-files/page-secret-1", "page-files/page-secret-1/a.pdf", "page-store/page-secret-1.json"]) {
      expect(confidentialPagePath(path, ids), path).toBe(true);
    }
    for (const path of ["published-pages", "published-pages/page-before-1/1", "page-files/page-plain-01/a.pdf", "page-store/page-plain-01.json", "page-store", "attachments/page-secret-1"]) {
      expect(confidentialPagePath(path, ids), path).toBe(false);
    }
    expect(confidentialPagePath("published-pages/page-secret-1/1", new Set())).toBe(false);
  });

  // Through the real backup, over files the real stores wrote.
  it("a workspace backup carries nothing of a confidential conversation's research, and every other research whole", async () => {
    const source = mkdtempSync(join(tmpdir(), "sagax-research-backup-"));
    scratch.push(source);
    writeFileSync(join(source, "bots.json"), JSON.stringify([{ id: "bot", threadId: "plain", tasks: [{ threadId: "plain" }, { threadId: "secret", confidential: true }] }]));
    const pages = new PublishedPages(source);
    const propose = (threadId: string, question: string, conversationOnly: boolean) => {
      const proposed = pages.propose({ ownerId: "pr_ada", botId: "bot", threadId, title: `Research: ${question}`, kind: "markdown", content: `# ${question}\n`, ...(conversationOnly ? { conversationOnly: true as const } : {}) });
      if (!proposed.ok) throw new Error(proposed.error);
      return proposed.page.id;
    };
    const secretPage = propose("secret", "PRIVATE_QUESTION", true);
    const plainPage = propose("plain", "how rivers form", false);
    const store = createResearchStore(source);
    const ada = researchScope(true, "pr_ada")!;
    const hit = (title: string) => ({ kind: "search" as const, query: title, results: [{ title, address: "https://example.com/found", excerpt: title }], done: true });
    store.create(ada, { bot: "bot", conversation: "secret", question: "PRIVATE_QUESTION", conversationOnly: true, pageId: secretPage, journal: [hit("PRIVATE_SOURCE")] });
    store.create(ada, { bot: "bot", conversation: "plain", question: "how rivers form", pageId: plainPage, journal: [hit("Delta facts")] });
    // the solo file of the same data folder, with a run that stayed in a conversation since deleted
    store.create({ organization: false }, { bot: "bot", conversation: "gone", question: "PRIVATE_QUESTION of a deleted conversation", conversationOnly: true });

    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const staging = join(source, ".backups", staged.id, "staged");
    const paths: string[] = JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8")).entries.map((entry: { path: string }) => entry.path);
    const data = (path: string) => readFileSync(join(staging, "data", path), "utf8");

    for (const path of paths) {
      if (statSync(join(staging, "data", path)).isFile()) expect(data(path), path).not.toContain("PRIVATE_");
    }
    expect(paths.filter((path) => path.includes(secretPage))).toEqual([]);
    // every other research is whole: the run with its sources, the page with its content
    expect(JSON.parse(data("principals/pr_ada/research.json")).runs).toEqual([expect.objectContaining({ conversation: "plain", question: "how rivers form", pageId: plainPage, journal: [hit("Delta facts")] })]);
    expect(JSON.parse(data("research.json")).runs).toEqual([]);
    expect(JSON.parse(data("published-pages.json")).pages.map((page: { id: string }) => page.id)).toEqual([plainPage]);
    expect(data(`published-pages/${plainPage}/1`)).toContain("how rivers form");
  }, 60_000);

  // A conversation made confidential after its research started (docs/confidential-threads.md):
  // through the real research start, page store, backup and conversation deletion.
  it("a conversation made confidential after its research started puts none of its later questions in a backup, before or after it is deleted", async () => {
    const source = mkdtempSync(join(tmpdir(), "sagax-research-converted-"));
    scratch.push(source);
    const roster = (tasks: Array<Record<string, unknown>>) => writeFileSync(join(source, "bots.json"), JSON.stringify([{ id: "bot", threadId: "plain", tasks: [{ threadId: "plain" }, ...tasks] }]));
    roster([{ threadId: "converted" }]);
    const pages = new PublishedPages(source);
    const ada = researchScope(true, "pr_ada")!;
    const secret = new Set<string>();
    const deps: ResearchStartDeps = {
      dataDir: source,
      scope: () => ada,
      ownsThread: () => true,
      confidential: (threadId) => secret.has(threadId),
      search: () => ({ native: false, search: async (query) => ({ ok: true, provider: "brave", results: [{ title: `found for ${query}`, url: "https://example.com/found", snippet: query }] }) }),
      // the adapter server/index-leaves/personSearchRoutes.ts gives the page store
      propose: ({ ownerId, pageId, botId, threadId, title, content, conversationOnly }) => {
        const proposed = pages.propose({ ...(ownerId ? { ownerId } : {}), ...(pageId ? { pageId } : {}), ...(conversationOnly ? { conversationOnly: true } : {}), botId, threadId, title, kind: "markdown", content });
        return proposed.ok ? { ok: true, pageId: proposed.page.id, version: proposed.version.n } : { ok: false, status: proposed.status, error: proposed.error };
      },
    };
    const started = await startResearch(deps, { botId: "bot", threadId: "converted", question: "how rivers form" });
    if (!started.ok) throw new Error(started.error);

    // the person makes the conversation confidential, then the bot goes on with the research from it
    roster([{ threadId: "converted", confidential: true }]);
    secret.add("converted");
    // soft: each place the question could reach is reported on its own
    expect.soft(await startResearch(deps, { botId: "bot", threadId: "converted", question: "PRIVATE_QUESTION", runId: started.run.id })).toMatchObject({ ok: false, status: 404 });
    const fresh = await startResearch(deps, { botId: "bot", threadId: "converted", question: "PRIVATE_QUESTION" });
    expect(fresh).toMatchObject({ ok: true, run: { conversationOnly: true } });

    const backup = async (when: string) => {
      const exported = await createWorkspaceBackup(source, { password: PASSWORD });
      const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
      const staging = join(source, ".backups", staged.id, "staged");
      const paths: string[] = JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8")).entries.map((entry: { path: string }) => entry.path);
      const data = (path: string) => readFileSync(join(staging, "data", path), "utf8");
      for (const path of paths) {
        if (statSync(join(staging, "data", path)).isFile()) expect.soft(data(path), `${when}: ${path}`).not.toContain("PRIVATE_");
      }
      return data;
    };
    // while the conversation is confidential, none of its runs goes in
    expect(JSON.parse((await backup("confidential"))("principals/pr_ada/research.json")).runs).toEqual([]);

    // the person deletes the conversation (server/pages/page-lifecycle.ts): what was asked inside it goes with it
    let deleted: (change: { type: "threads.deleted"; threadIds: string[] }) => void = () => {};
    attachPageLifecycle(source, { onChange: (listener) => { deleted = listener as typeof deleted; return () => {}; } }, pages, () => false);
    roster([]);
    deleted({ type: "threads.deleted", threadIds: ["converted"] });
    expect.soft(createResearchStore(source).list(ada).map((run) => run.question)).toEqual(["how rivers form"]);
    // the question asked before it was made confidential stays an ordinary research, whole in the backup
    expect(JSON.parse((await backup("deleted"))("principals/pr_ada/research.json")).runs).toEqual([expect.objectContaining({ id: started.run.id, question: "how rivers form" })]);
  }, 60_000);
});
