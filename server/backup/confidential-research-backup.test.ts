// A workspace backup is an export an admin downloads: the research of a
// confidential conversation (its run, question and sources, its report page
// and what that page keeps on disk) stays out of it, and every other
// person's research and page goes in untouched.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { PublishedPages } from "../pages/published-pages.ts";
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
});
