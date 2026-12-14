// D-20261210-034 "Un seul plafond": all of a person's pages count against one
// cap, a page that refreshes itself included; the page cap keeps its value
// and its refusal; there is no second cap. A store moved in above the cap is
// never deleted: its pages stay, only a new page is refused.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createArtifactStore } from "../artifacts/artifacts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { migrateStoredArtifacts } from "./page-source-migration.ts";
import { createPageSourceStore, joinArtifactStores } from "./page-source-store.ts";
import { PublishedPages } from "./published-pages.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) removeTempDir(dir); });

const PERSON = "pr_person";
const widget = { title: "Board", html: "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.count})</script>" };
const source = { kind: "command", command: "cat stats.json" };
const PER_OWNER = `This person has ${PAGE_LIMITS.pagesPerOwner} pages; they must delete one first.`;
const PER_BOT = `This bot already proposed ${PAGE_LIMITS.pagesPerBot} pages; the person must delete one first.`;

function world() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-room-"));
  dirs.push(dir);
  let clock = 1_800_000_000_000;
  const now = () => clock;
  const pages = new PublishedPages(join(dir, "pages"), now);
  const store = createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now });
  const propose = (ownerId: string, botId: string, n: number) =>
    pages.propose({ ownerId, botId, threadId: `t${n}`, title: `Page ${n}`, kind: "markdown", content: `# ${n}` });
  return { dir, pages, store, propose, tick: () => { clock += 1_000; } };
}

describe("one cap for every page of a person (D-20261210-034)", () => {
  it("a page that refreshes itself is one of the person's pages: the same cap, the same refusal, either way", () => {
    const a = world();
    for (let n = 0; n < PAGE_LIMITS.pagesPerOwner - 1; n += 1) expect(a.propose(PERSON, `bot-${n % 5}`, n).ok, `page ${n}`).toBe(true);
    expect(a.store.create("bot-x", "t-live", { ...widget, source, interval_seconds: 60 }, PERSON).ok).toBe(true);
    expect(a.propose(PERSON, "bot-y", 99)).toMatchObject({ ok: false, status: 409, code: "too_many_owner", error: PER_OWNER });
    // the other way round: the person's pages are full, a self-refreshing page is refused with the same words
    const b = world();
    for (let n = 0; n < PAGE_LIMITS.pagesPerOwner; n += 1) expect(b.propose(PERSON, `bot-${n % 5}`, n).ok, `page ${n}`).toBe(true);
    expect(b.store.create("bot-x", "t-live", { ...widget, source, interval_seconds: 60 }, PERSON)).toEqual({ ok: false, status: 409, error: PER_OWNER });
    // another person keeps their own room
    expect(b.store.create("bot-x", "t-other", { ...widget, source, interval_seconds: 60 }, "pr_other").ok).toBe(true);
  });

  it("a bot's count holds its self-refreshing pages too, and there is no second cap of its own", () => {
    const w = world();
    for (let n = 0; n < PAGE_LIMITS.pagesPerBot - 1; n += 1) expect(w.propose(`pr_${n}`, "bot-a", n).ok, `page ${n}`).toBe(true);
    expect(w.store.create("bot-a", "t-live", widget, "pr_live").ok).toBe(true);
    expect(w.propose("pr_new", "bot-a", 99)).toMatchObject({ ok: false, code: "too_many_bot", error: PER_BOT });
    expect(w.store.create("bot-a", "t-live2", widget, "pr_live2")).toEqual({ ok: false, status: 409, error: PER_BOT });
  });

  it("a new document of a self-refreshing page counts in the person's bytes, as any new version does", () => {
    const w = world();
    const made = w.store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, PERSON);
    if (!made.ok) throw new Error(made.error);
    // the person's pages keep all their bytes beside their versions (their store, their files)
    w.pages.countKeptBytes((id) => (id === made.artifact.id ? PAGE_LIMITS.bytesPerOwner : 0));
    w.tick();
    expect(w.store.update("bot-a", made.artifact.id, { html: "<p>new</p>" })).toEqual({ ok: false, status: 409, error: "This person's pages are full; they must delete some first." });
    expect(w.pages.propose({ pageId: made.artifact.id, ownerId: PERSON, botId: "bot-a", threadId: "t1", title: "x", kind: "html", content: "<p>x</p>" })).toMatchObject({ ok: false, code: "owner_full" });
    // what adds no version still works: a pin, a refresh
    expect(w.store.update("bot-a", made.artifact.id, { favorite: true }).ok).toBe(true);
    expect(w.store.recordRun(made.artifact.id, { ok: true, value: { count: 1 } })?.data?.value).toEqual({ count: 1 });
  });

  it("a moved store above the cap keeps every page: only a new one is refused, until the person is under the cap", async () => {
    const w = world();
    // an artifacts.json from before: 60 for one person on one bot, more than both caps
    const file = join(w.dir, "artifacts.json");
    const earlier = createArtifactStore({ file });
    for (let n = 0; n < 60; n += 1) expect(earlier.create("bot-a", `t${n}`, { ...widget, title: `Board ${n}`, source, interval_seconds: 60 }, PERSON).ok).toBe(true);
    const moved = migrateStoredArtifacts({ file, sources: join(w.dir, "page-sources.json"), pages: w.pages });
    expect(moved.moved).toHaveLength(60);
    const store = joinArtifactStores(createPageSourceStore({ pages: w.pages, file: join(w.dir, "page-sources.json") }), createArtifactStore({ file }));
    expect(store.list("bot-a")).toHaveLength(60);
    // after a restart, still every one
    const reopened = new PublishedPages(join(w.dir, "pages"));
    expect(reopened.list(PERSON).filter((page) => page.selfRefresh)).toHaveLength(60);
    // a new page is refused, both kinds, with the page cap's words
    expect(store.create("bot-b", "t-new", widget, PERSON)).toEqual({ ok: false, status: 409, error: PER_OWNER });
    expect(w.propose(PERSON, "bot-b", 100)).toMatchObject({ ok: false, error: PER_OWNER });
    // the pages already there keep working
    const first = store.list("bot-a")[0]!;
    expect(store.update("bot-a", first.id, { html: "<p>still mine</p>" }).ok).toBe(true);
    expect(store.recordRun(first.id, { ok: true, value: { count: 2 } })?.data?.value).toEqual({ count: 2 });
    expect(store.list("bot-a")).toHaveLength(60);
    // down to the cap: still full; one under it: room again. The removal
    // is the registry's one ordered delete (settle, then remove), so the
    // room frees once the order has run (review of #7910, finding 6)
    for (const artifact of store.list("bot-a").slice(0, 10)) expect(store.remove(artifact.id)).toBe(true);
    await vi.waitFor(() => expect(store.list("bot-a")).toHaveLength(50));
    expect(store.create("bot-b", "t-new", widget, PERSON)).toMatchObject({ ok: false, error: PER_OWNER });
    expect(store.remove(store.list("bot-a")[0]!.id)).toBe(true);
    await vi.waitFor(() => expect(store.list("bot-a")).toHaveLength(49));
    expect(store.create("bot-b", "t-new", widget, PERSON).ok).toBe(true);
  });
});
