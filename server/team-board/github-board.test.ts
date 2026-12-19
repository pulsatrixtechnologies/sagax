// #8509, the data-change events' GitHub source: the reader says when a
// repository's snapshot changes since its last read (a push, a new issue),
// and only then: the first read of a repository and an unchanged answer are
// not changes.
import { describe, expect, it, vi } from "vitest";

import { createGithubBoardReader } from "./github-board.ts";

const NOW = 1_800_000_000_000;
const TOKEN = "ghp_tokenOfTheTestPerson_zzzzzzzzzzzzzzzzzzzzzz";

const repoAnswer = (titles: readonly string[]) => ({
  data: {
    repository: {
      issues: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: titles.map((title, i) => ({ number: i + 1, title, url: `https://github.com/acme/shared/issues/${i + 1}`, createdAt: "2026-12-01T00:00:00Z" })),
      },
      pullRequests: { nodes: [] },
    },
  },
});

function world(answers: readonly (readonly string[])[]) {
  let call = 0;
  const fetch = vi.fn(async () => new Response(JSON.stringify(repoAnswer(answers[Math.min(call++, answers.length - 1)]!)), { status: 200, headers: { "content-type": "application/json" } }));
  const changed: Array<[string, string]> = [];
  const reader = createGithubBoardReader({
    token: () => TOKEN,
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => NOW,
    onChanged: (person, repo) => { changed.push([person, repo]); },
  });
  return { fetch, changed, reader };
}

describe("GitHub reader data-change events (#8509)", () => {
  it("says when a repository's data changed since its last read, and not before", async () => {
    const { reader, changed, fetch } = world([["one issue"], ["one issue", "a second issue"]]);
    await reader.read("person-a", ["acme/shared"], { fresh: true });
    expect(changed).toEqual([]); // the first read is not a change
    const second = await reader.read("person-a", ["acme/shared"], { fresh: true });
    expect(second.snapshots.get("acme/shared")?.issues).toHaveLength(2);
    expect(changed).toEqual([["person-a", "acme/shared"]]);
    await reader.read("person-a", ["acme/shared"], { fresh: true });
    expect(changed).toHaveLength(1); // the same answer again is not a change
    await reader.read("person-a", ["acme/shared"]); // cached within the TTL: no read
    expect(fetch).toHaveBeenCalledTimes(3); // the cached read asked GitHub nothing
    expect(changed).toHaveLength(1);
  });

  it("keeps a person's change to their own repository", async () => {
    const { reader, changed } = world([["one issue"], ["two issues"]]);
    await reader.read("person-a", ["acme/shared"], { fresh: true });
    await reader.read("person-b", ["acme/shared"], { fresh: true });
    await reader.read("person-a", ["acme/shared"], { fresh: true });
    expect(changed).toEqual([["person-a", "acme/shared"]]);
  });
});
