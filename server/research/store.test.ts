// The run file is per person. A missing file is an empty list. A boot claims
// a run a dead boot left running once. Stop keeps the page id, and a step
// that comes back after it writes nothing. The file stores no key. A run
// started from a confidential conversation keeps its mark and goes with it.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { claimResearchOnBoot, currentResearchBootId } from "./boot.ts";
import {
  createResearchStore,
  researchPath,
  researchScope,
  type ResearchDraft,
  type ResearchStep,
  type ResearchStore,
} from "./store.ts";

const PLANTED = "planted-credential-value";
const PLANTED_TOKEN = "planted-token-value";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(): { dir: string; store: ResearchStore } {
  const dir = mkdtempSync(join(tmpdir(), "sagax-research-"));
  dirs.push(dir);
  return { dir, store: createResearchStore(dir) };
}

function draft(over: Partial<ResearchDraft> & { question: string }): ResearchDraft {
  return { bot: "bot-1", conversation: "thread-1", ...over };
}

const journal: ResearchStep[] = [
  { kind: "plan", note: "two sources", done: true },
  { kind: "search", query: "river delta", results: [{ title: "Delta", address: "https://example.com/delta", excerpt: "a river mouth" }], done: true },
  { kind: "read", address: "https://example.com/delta", excerpt: "a river mouth", done: true },
  { kind: "read", address: "https://example.com/skip", excerpt: null, done: true },
  { kind: "write", pageVersion: 1, done: true },
];

function namesOf(value: unknown, found = new Set<string>()): Set<string> {
  if (!value || typeof value !== "object") return found;
  for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
    found.add(name);
    namesOf(child, found);
  }
  return found;
}

describe("research record", () => {
  // A research belongs to the person who started it. Another person, and a session with no person, gets nothing.
  it("two people cannot read each other's research", () => {
    const { dir, store } = setup();
    const solo = researchScope(false, null);
    const ada = researchScope(true, "pr_ada");
    const bob = researchScope(true, "pr_bob");
    expect(solo).toEqual({ organization: false });
    expect(ada).toEqual({ organization: true, principalId: "pr_ada" });
    expect(bob).toEqual({ organization: true, principalId: "pr_bob" });
    expect(researchScope(true, null)).toBeNull();
    expect(researchScope(true, "  ")).toBeNull();
    expect(researchScope(true, "../pr_ada")).toBeNull();
    if (!solo || !ada || !bob) throw new Error("scope");
    const adaRun = store.create(ada, draft({ question: "how rivers form", pageId: "pageada001" }));
    const bobRun = store.create(bob, draft({ bot: "bot-bob", conversation: "thread-bob", question: "how lakes form" }));
    const soloRun = store.create(solo, draft({ bot: "bot-solo", conversation: "thread-solo", question: "how tides form" }));
    expect(adaRun.person).toBe("pr_ada");
    expect(bobRun.person).toBe("pr_bob");
    expect(soloRun.person).toBe("");
    expect(store.list(ada).map((run) => run.id)).toEqual([adaRun.id]);
    expect(store.list(bob).map((run) => run.id)).toEqual([bobRun.id]);
    expect(store.list(solo).map((run) => run.id)).toEqual([soloRun.id]);
    expect(store.get(bob, adaRun.id)).toBeNull();
    expect(store.get(ada, bobRun.id)).toBeNull();
    expect(store.get(ada, soloRun.id)).toBeNull();
    expect(store.stop(bob, adaRun.id)).toBeNull();
    expect(store.get(ada, adaRun.id)?.status).toBe("running");
    const taken = store.claim(bob, "boot-bob");
    expect(taken.map((run) => run.id)).toEqual([bobRun.id]);
    expect(store.get(ada, adaRun.id)?.bootId).toBeNull();
    expect(store.list(ada).map((run) => run.question)).toEqual(["how rivers form"]);
    expect(store.list(bob).map((run) => run.question)).toEqual(["how lakes form"]);
    expect(store.stop(bob, bobRun.id)?.status).toBe("stopped");
    const claimed = store.claimOnBoot("boot-server");
    expect(claimed.map((run) => run.id).sort()).toEqual([adaRun.id, soloRun.id].sort());
    expect(store.list(bob).map((run) => run.id)).toEqual([bobRun.id]);
    expect(store.get(bob, adaRun.id)).toBeNull();
    expect(store.claimOnBoot("boot-server")).toEqual([]);
    expect(researchPath(dir, ada)).toBe(join(dir, "principals", "pr_ada", "research.json"));
    expect(researchPath(dir, solo)).toBe(join(dir, "research.json"));
  });

  // A stopped server left the run running. This start takes it, and does not take it again.
  // A later start takes it again while it is still running: the research itself comes back.
  it("a dead boot is claimed once", () => {
    const { store } = setup();
    const solo = researchScope(false, null);
    if (!solo) throw new Error("scope");
    const running = store.create(solo, draft({ question: "how rivers form", status: "running", bootId: "boot-dead", pageId: "pagekeep01", journal }));
    const held = store.create(solo, draft({ question: "already held", status: "running", bootId: "boot-live", pageId: "pageheld001" }));
    const done = store.create(solo, draft({ question: "finished", status: "done", bootId: "boot-dead", pageId: "pagedone001" }));
    const first = store.claim(solo, "boot-live");
    expect(first.map((run) => run.id)).toEqual([running.id]);
    expect(first[0]).toMatchObject({ bootId: "boot-live", pageId: "pagekeep01", status: "running", journal });
    expect(store.claim(solo, "boot-live")).toEqual([]);
    expect(store.get(solo, held.id)?.bootId).toBe("boot-live");
    expect(store.get(solo, done.id)?.status).toBe("done");
    expect(store.claim(solo, "boot-next").map((run) => run.id)).toEqual([running.id, held.id]);
    expect(() => store.claim(solo, "")).toThrow(/boot id/i);

    const again = setup();
    const scope = researchScope(false, null);
    if (!scope) throw new Error("scope");
    const left = again.store.create(scope, draft({ question: "left running", status: "running", bootId: "boot-dead", pageId: "pageleft001", journal }));
    const stopped = again.store.create(scope, draft({ question: "already stopped", status: "stopped", bootId: "boot-dead", pageId: "pagestop001" }));
    const taken = claimResearchOnBoot(again.dir);
    expect(taken.map((run) => run.id)).toEqual([left.id]);
    expect(taken[0]?.bootId).toBe(currentResearchBootId());
    expect(taken[0]?.journal).toEqual(journal);
    expect(claimResearchOnBoot(again.dir)).toEqual([]);
    expect(again.store.claim(scope, currentResearchBootId())).toEqual([]);
    expect(again.store.get(scope, stopped.id)?.status).toBe("stopped");
    expect(again.store.get(scope, stopped.id)?.pageId).toBe("pagestop001");
  });

  // Stop ends the run and leaves the page that was saved. A later write cannot swap that page.
  it("stop keeps the page id", () => {
    const { store } = setup();
    const solo = researchScope(false, null);
    if (!solo) throw new Error("scope");
    const run = store.create(solo, draft({ question: "how rivers form", status: "running", bootId: "boot-dead", pageId: "pagekeep01", journal }));
    const stopped = store.stop(solo, run.id);
    expect(stopped).toMatchObject({ status: "stopped", pageId: "pagekeep01", bootId: null, journal });
    expect(store.get(solo, run.id)).toMatchObject({ status: "stopped", pageId: "pagekeep01", journal });
    expect(store.claim(solo, "boot-next")).toEqual([]);
    const current = store.get(solo, run.id);
    if (!current) throw new Error("run");
    expect(() => store.save(solo, { ...current, pageId: "otherpage1" })).toThrow(/page/i);
    expect(store.get(solo, run.id)?.pageId).toBe("pagekeep01");
    const saved = store.save(solo, { ...current, journal: [...journal, { kind: "plan", note: "more", done: false }] });
    expect(saved.pageId).toBe("pagekeep01");
    expect(saved.journal.at(-1)).toEqual({ kind: "plan", note: "more", done: false });
  });

  // A step that waited writes back only while the run is still running: a stop or a drop made meanwhile is never written over.
  it("advance writes a running run as it is kept now, and leaves a stopped or dropped one alone", () => {
    const { store } = setup();
    const solo = researchScope(false, null);
    if (!solo) throw new Error("scope");
    const run = store.create(solo, draft({ question: "how rivers form" }));
    // a step saved by another write since this pass read the run is kept
    store.save(solo, { ...run, journal: [journal[0]!] });
    const advanced = store.advance(solo, run.id, (kept) => ({ ...kept, journal: [...kept.journal, journal[1]!] }));
    expect(advanced).toMatchObject({ written: true, run: { status: "running", journal: [journal[0], journal[1]] } });
    store.stop(solo, run.id);
    const after = store.advance(solo, run.id, (kept) => ({ ...kept, status: "blocked", pageId: "pagekeep01", journal: [] }));
    expect(after).toMatchObject({ written: false, run: { status: "stopped", pageId: null, journal: [journal[0], journal[1]] } });
    expect(store.get(solo, run.id)).toMatchObject({ status: "stopped", pageId: null, journal: [journal[0], journal[1]] });
    store.remove(solo, run.id);
    expect(store.advance(solo, run.id, (kept) => kept)).toEqual({ written: false, run: null });
    expect(store.list(solo)).toEqual([]);
  });

  // A research started from a confidential conversation stays in it: the mark is kept on disk, no later write
  // takes it off, and the run goes when its conversation is deleted. Any other run is left, as its page is.
  it("a run that stays in its conversation keeps that mark, and is removed with its conversation in every person's file", () => {
    const { dir, store } = setup();
    const ada = researchScope(true, "pr_ada");
    const bob = researchScope(true, "pr_bob");
    if (!ada || !bob) throw new Error("scope");
    const kept = store.create(ada, draft({ question: "a private matter", conversation: "thread-secret", conversationOnly: true }));
    const ordinary = store.create(ada, draft({ question: "how rivers form", conversation: "thread-secret" }));
    const other = store.create(bob, draft({ question: "another private matter", conversation: "thread-other", conversationOnly: true }));
    expect(kept.conversationOnly).toBe(true);
    expect(ordinary.conversationOnly).toBeUndefined();
    expect(JSON.parse(readFileSync(researchPath(dir, ada), "utf8")).runs.map((run: { conversationOnly?: unknown }) => run.conversationOnly)).toEqual([true, undefined]);
    // a later write that leaves the mark out does not take it off
    const { conversationOnly: _mark, ...unmarked } = kept;
    expect(store.save(ada, { ...unmarked, status: "running" }).conversationOnly).toBe(true);
    expect(store.advance(ada, kept.id, (run) => ({ ...run, conversationOnly: undefined, journal: [journal[0]!] }))).toMatchObject({ written: true, run: { conversationOnly: true } });
    expect(store.stop(ada, kept.id)?.conversationOnly).toBe(true);
    expect(store.get(ada, kept.id)?.conversationOnly).toBe(true);

    expect(store.removeConversationRuns([])).toBe(0);
    expect(store.removeConversationRuns(["thread-unknown"])).toBe(0);
    expect(store.removeConversationRuns(["thread-secret", "thread-other"])).toBe(2);
    expect(store.list(ada).map((run) => run.id)).toEqual([ordinary.id]);
    expect(store.list(bob)).toEqual([]);
    expect(readFileSync(researchPath(dir, ada), "utf8")).not.toContain("a private matter");
    void other;

    // a mark this store did not write is not read as "not kept": the record is refused
    writeFileSync(researchPath(dir, bob), JSON.stringify({ version: 1, runs: [{ ...kept, conversationOnly: "yes" }] }));
    expect(store.list(bob)).toEqual([]);
    expect(() => store.create(bob, draft({ question: "next" }))).toThrow(/could not be read/);
  });

  // The record has no key field. A value planted beside the run is not kept.
  it("the file contains no key", () => {
    const { dir, store } = setup();
    const solo = researchScope(false, null);
    if (!solo) throw new Error("scope");
    const created = store.create(solo, Object.assign(draft({ question: "how rivers form", pageId: "pagekeep01" }), { key: PLANTED, token: PLANTED_TOKEN }));
    const createdRaw = readFileSync(researchPath(dir, solo), "utf8");
    expect(createdRaw).not.toContain(PLANTED);
    expect(createdRaw).not.toContain(PLANTED_TOKEN);
    expect(JSON.stringify(created)).not.toContain(PLANTED);
    for (const name of ["key", "token", "secret", "apiKey", "password", "authorization"]) {
      expect(namesOf(JSON.parse(createdRaw)).has(name)).toBe(false);
    }
    if (process.platform !== "win32") expect(statSync(researchPath(dir, solo)).mode & 0o777).toBe(0o600);

    const planted = setup();
    const scope = researchScope(false, null);
    if (!scope) throw new Error("scope");
    const path = researchPath(planted.dir, scope);
    writeFileSync(join(planted.dir, "research.json"), JSON.stringify({
      version: 1,
      runs: [{
        id: "runplanted",
        person: "other",
        bot: "bot-1",
        conversation: "thread-1",
        pageId: "pageplant1",
        status: "running",
        question: "how rivers form",
        bootId: "boot-dead",
        journal: [],
        key: PLANTED,
        token: PLANTED_TOKEN,
        secret: PLANTED,
        apiKey: PLANTED,
      }],
    }));
    const listed = planted.store.list(scope);
    expect(JSON.stringify(listed)).not.toContain(PLANTED);
    expect(JSON.stringify(listed)).not.toContain(PLANTED_TOKEN);
    expect(listed[0]?.person).toBe("");
    planted.store.stop(scope, "runplanted");
    const raw = readFileSync(path, "utf8");
    expect(raw).not.toContain(PLANTED);
    expect(raw).not.toContain(PLANTED_TOKEN);
    for (const name of ["key", "token", "secret", "apiKey", "password", "authorization"]) {
      expect(namesOf(JSON.parse(raw)).has(name)).toBe(false);
    }
  });

  // No file yet means no research, and reading it does not create one.
  it("a missing file is an empty list", () => {
    const { dir, store } = setup();
    const solo = researchScope(false, null);
    const ada = researchScope(true, "pr_ada");
    if (!solo || !ada) throw new Error("scope");
    expect(store.list(solo)).toEqual([]);
    expect(store.list(ada)).toEqual([]);
    expect(store.get(solo, "missing")).toBeNull();
    expect(store.get(ada, "missing")).toBeNull();
    expect(store.claim(solo, "boot-1")).toEqual([]);
    expect(store.claim(ada, "boot-1")).toEqual([]);
    expect(store.stop(solo, "missing")).toBeNull();
    expect(store.claimOnBoot("boot-1")).toEqual([]);
    expect(store.list(solo)).toEqual([]);
    expect(() => readFileSync(join(dir, "research.json"))).toThrow();
    expect(() => readFileSync(researchPath(dir, ada))).toThrow();
  });
});
