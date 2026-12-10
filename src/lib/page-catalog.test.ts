// The one catalogue on the client (D-20261209-036): one read, each thing
// once; a server from before the catalogue still gives the same list.
import { beforeEach, describe, expect, it, vi } from "vitest";

const answers = new Map<string, unknown>();
const asked: string[] = [];
vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string) => {
    asked.push(path);
    if (!answers.has(path)) throw new Error(`unexpected ${path}`);
    return answers.get(path);
  }),
}));

import { fetchPageCatalog, formerArtifactThumbnail, patchFormerArtifact } from "./page-catalog";
import type { ArtifactSummary } from "../../shared/artifacts";
import { formerArtifactPage, formerArtifactVersion } from "../../shared/page-catalog";
import type { PublishedPageSummary } from "../../shared/published-pages";

const artifact = (id: string, over: Partial<ArtifactSummary> = {}): ArtifactSummary => ({
  id, botId: "bot1", threadId: "t1", title: "Queue overview", favorite: false, popped: false, createdAt: 1, updatedAt: 5, rev: 3, refresh: { state: "idle", failures: 0 }, ...over,
});
const page = (id: string): PublishedPageSummary => ({
  id, title: "Report", status: "published", access: "private", expiresAt: null, currentVersion: 1, botId: "bot1", threadId: "t1", createdAt: 1, updatedAt: 2, expired: false, versions: [],
});

beforeEach(() => { answers.clear(); asked.length = 0; });

describe("a former artifact as a page", () => {
  it("keeps its id, its pin and its documents, and is never published by the move", () => {
    const former = artifact("art_0000001", { favorite: true });
    const earlier = [formerArtifactVersion(former, { rev: 1, at: 1, title: "Queue", bytes: 10 }), formerArtifactVersion(former, { rev: 3, at: 4, title: "stale head" })];
    const entry = formerArtifactPage(former, earlier, 24);
    expect(entry).toMatchObject({ id: "art_0000001", title: "Queue overview", status: "draft", access: "private", currentVersion: null, expired: false, pinned: true, botId: "bot1", threadId: "t1", artifact: former });
    expect(entry.url).toBeUndefined();
    // its kept documents by rev, the live one last and once
    expect(entry.versions.map((version) => [version.n, version.title, version.bytes])).toEqual([[1, "Queue", 10], [3, "Queue overview", 24]]);
    expect(formerArtifactPage(artifact("art_0000002", { threadId: undefined })).threadId).toBe("");
  });
});

describe("fetchPageCatalog", () => {
  it("reads one list when the server joins the catalogue", async () => {
    const pages = [page("pageAAAA1111"), formerArtifactPage(artifact("art_0000001"))];
    answers.set("/api/pages?catalog=1", { catalog: true, pages });
    expect(await fetchPageCatalog()).toEqual(pages);
    expect(asked).toEqual(["/api/pages?catalog=1"]);
    answers.set("/api/pages?include=shared&catalog=1", { catalog: true, pages: [] });
    expect(await fetchPageCatalog(true)).toEqual([]);
  });

  it("joins the two lists itself on a server from before the catalogue, each thing once", async () => {
    answers.set("/api/pages?catalog=1", { pages: [page("pageAAAA1111")] });
    answers.set("/api/artifacts", { artifacts: [artifact("art_0000001", { favorite: true })] });
    const list = await fetchPageCatalog();
    expect(list.map((entry) => entry.id)).toEqual(["pageAAAA1111", "art_0000001"]);
    expect(list[1]).toMatchObject({ pinned: true, status: "draft", artifact: { id: "art_0000001" } });
    expect(asked).toEqual(["/api/pages?catalog=1", "/api/artifacts"]);
    // the artifact list failing leaves the pages as they were
    answers.delete("/api/artifacts");
    expect((await fetchPageCatalog()).map((entry) => entry.id)).toEqual(["pageAAAA1111"]);
  });
});

describe("a change the person made to a former artifact", () => {
  const pages = [page("pageAAAA1111"), formerArtifactPage(artifact("art_0000001")), formerArtifactPage(artifact("art_0000002"))];

  it("shows on its page at once: the pin, and nothing else moves", () => {
    const next = patchFormerArtifact(pages, "art_0000001", { favorite: true });
    expect(next[1]).toMatchObject({ id: "art_0000001", pinned: true, artifact: { favorite: true, rev: 3 } });
    expect(next[1]!.versions).toEqual(pages[1]!.versions);
    expect(next[0]).toBe(pages[0]);
    expect(next[2]).toBe(pages[2]);
  });

  it("removes only that former artifact, never a page with the same id", () => {
    expect(patchFormerArtifact(pages, "art_0000001", null).map((entry) => entry.id)).toEqual(["pageAAAA1111", "art_0000002"]);
    expect(patchFormerArtifact(pages, "pageAAAA1111", null)).toHaveLength(3);
    expect(patchFormerArtifact(pages, "pageAAAA1111", { favorite: true })[0]).toBe(pages[0]);
  });
});

describe("the still of a former artifact", () => {
  it("is asked from the artifact's own route, in the app's look", () => {
    const former = artifact("art_0000001");
    expect(formerArtifactThumbnail(former, {})).toBe("/api/bots/bot1/artifacts/art_0000001/thumbnail?v=3");
    expect(formerArtifactThumbnail(former, { theme: "dark", skin: "abc_DEF-1" })).toBe("/api/bots/bot1/artifacts/art_0000001/thumbnail?v=3&theme=dark&skin=abc_DEF-1");
    expect(formerArtifactThumbnail(former, { theme: "dark", skin: "no good" })).toBe("/api/bots/bot1/artifacts/art_0000001/thumbnail?v=3&theme=dark");
  });
});
