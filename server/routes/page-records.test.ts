// The bot tool page_records (#6437): a page's own records, through the one
// store (server/pages/page-store.ts). Another person, another page or a room
// is refused before that store is read.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { pageCapabilitiesPersonal, PAGE_CAP_LIMITS, type PageCapabilities, type PageStoreRule } from "../../shared/page-capabilities.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { PageStore } from "../pages/page-store.ts";
import { pageRecordHost, runPageRecords, type PageRecordsCaller, type PageRecordsDeps, type PageRecordsPage } from "../pages/page-records.ts";

const ID = "page-own1";
const SECRET = "shelf-secret-a";

function caps(store?: Record<string, PageStoreRule>, extra: Partial<PageCapabilities> = {}): PageCapabilities {
  return { data: [], viewer: false, open: false, files: [], ...(store ? { store } : {}), ...extra };
}

function page(over: Partial<PageRecordsPage> = {}): PageRecordsPage {
  return {
    id: ID,
    botId: "bot-a",
    threadId: "thread-a",
    ownerId: "person-a",
    status: "published",
    currentVersion: 1,
    versions: [{ n: 1 }],
    ...over,
  };
}

function caller(over: Partial<PageRecordsCaller> = {}): PageRecordsCaller {
  return { botId: "bot-a", threadId: "thread-a", personId: "person-a", room: false, confidential: false, ...over };
}

function world(options: {
  record?: PageRecordsPage;
  byVersion?: Record<number, PageCapabilities>;
  caps?: PageCapabilities;
  personal?: boolean;
  ownerBytes?: number;
  dir?: string | null;
  now?: () => number;
} = {}) {
  const record = options.record ?? page();
  const store = new PageStore(options.dir ?? null, options.now ?? (() => 1_800_000_000_000));
  const live = { store: (..._args: [string, string, string?]) => undefined, calls: [] as Array<[string, string, string?]> };
  live.store = (pageId, name, personId) => { live.calls.push([pageId, name, personId]); };
  const reads = { list: 0, get: 0, put: 0, delete: 0 };
  const orig = {
    list: store.list.bind(store),
    get: store.get.bind(store),
    put: store.put.bind(store),
    delete: store.delete.bind(store),
  };
  store.list = ((...args: Parameters<PageStore["list"]>) => { reads.list += 1; return orig.list(...args); }) as PageStore["list"];
  store.get = ((...args: Parameters<PageStore["get"]>) => { reads.get += 1; return orig.get(...args); }) as PageStore["get"];
  store.put = ((...args: Parameters<PageStore["put"]>) => { reads.put += 1; return orig.put(...args); }) as PageStore["put"];
  store.delete = ((...args: Parameters<PageStore["delete"]>) => { reads.delete += 1; return orig.delete(...args); }) as PageStore["delete"];
  let lookups = 0;
  const deps: PageRecordsDeps = {
    getPage: (id) => { lookups += 1; return id === record.id ? record : null; },
    capabilities: (_id, n) => options.byVersion?.[n ?? record.currentVersion ?? 0] ?? options.caps ?? caps({ rows: { write: "owner", scope: "shared" } }),
    stateReadOnlyForData: () => options.personal === true,
    ownerBytes: () => options.ownerBytes ?? 0,
    readerHandle: (_pageId, by) => `h-${by}`,
    store,
    live,
  };
  const run = (who: PageRecordsCaller, body: Record<string, unknown>) => runPageRecords(deps, who, body);
  return { deps, store, live, reads, run, record, lookups: () => lookups };
}

describe("page_records (#6437)", () => {
  const dir = mkdtempSync(join(tmpdir(), "page-records-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("lets the person's bot read back what that person wrote, and refuses another person's bot with no field", () => {
    const { run, reads, lookups, live } = world();
    const wrote = run(caller(), { page_id: ID, collection: "rows", action: "put", id: "n1", value: { place: "Northwind", secret: SECRET } });
    expect(wrote.status).toBe(200);
    expect(wrote.body).toMatchObject({ id: "n1", value: { place: "Northwind", secret: SECRET }, by: "h-person-a" });
    expect(live.calls).toEqual([[ID, "rows", undefined]]);
    const again = run(caller({ threadId: "thread-later" }), { page_id: ID, collection: "rows", action: "get", id: "n1" });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ value: { secret: SECRET } });

    const before = { ...reads };
    const other = run(caller({ botId: "bot-b", threadId: "thread-b", personId: "person-b" }), { page_id: ID, collection: "rows", action: "list" });
    expect(other.status).toBe(404);
    expect(other.body).toEqual({ error: "page_id: no page of yours for this person has that id." });
    expect(JSON.stringify(other.body)).not.toContain(SECRET);
    expect(reads).toEqual(before);
    // same bot, other person, other topic: still not this page, and the store is not opened
    const sharedBot = run(caller({ threadId: "thread-b", personId: "person-b" }), { page_id: ID, collection: "rows", action: "get", id: "n1" });
    expect(sharedBot.status).toBe(404);
    expect(JSON.stringify(sharedBot.body)).not.toContain(SECRET);
    expect(reads).toEqual(before);
    // a room is refused before the page is even looked up
    const seen = lookups();
    const room = run(caller({ room: true }), { page_id: ID, collection: "rows", action: "list" });
    expect(room).toEqual({ status: 409, body: { error: "Pages are not available in rooms." } });
    expect(lookups()).toBe(seen);
    const quiet = run(caller({ confidential: true }), { page_id: ID, collection: "rows", action: "list" });
    expect(quiet).toEqual({ status: 409, body: { error: "This is a confidential thread: no page is read or answered from it." } });
    expect(lookups()).toBe(seen);
    expect(reads).toEqual(before);
    expect(run(caller(), { page_id: ID, collection: "rows", action: "delete", id: "n1" })).toMatchObject({ status: 200, body: { ok: true } });
    expect(run(caller(), { page_id: ID, collection: "rows", action: "get", id: "n1" }).body.code).toBe("not_found");
  });

  it("refuses a collection the page does not declare, for a read and for a write", () => {
    const { run, reads } = world({
      byVersion: {
        1: caps(),
        2: caps({ rows: { write: "owner", scope: "shared" } }),
      },
    });
    // published version 1 omits the collection; version 2 is not the one served
    for (const action of ["list", "put"] as const) {
      const answer = run(caller(), { page_id: ID, collection: "rows", action, ...(action === "put" ? { value: { n: 1 } } : {}) });
      expect(answer.status).toBe(403);
      expect(answer.body.code).toBe("not_declared");
    }
    expect(reads).toEqual({ list: 0, get: 0, put: 0, delete: 0 });
    // unpublished: the latest version is the one that declares it
    const draft = world({
      record: page({ status: "draft", currentVersion: null, versions: [{ n: 1 }, { n: 2 }] }),
      byVersion: { 1: caps(), 2: caps({ rows: { write: "owner", scope: "shared" } }) },
    });
    expect(draft.run(caller(), { page_id: ID, collection: "rows", action: "put", value: { n: 1 } }).status).toBe(200);
  });

  it("returns too_large for the 2001st document, a document over 32 KB, and the byte past the person's share", () => {
    const full = world();
    for (let i = 0; i < PAGE_CAP_LIMITS.storeDocuments; i++) {
      expect(full.store.put(ID, "rows", { scope: "shared", by: "person-a", id: `r${i}`, value: { i } }).ok).toBe(true);
    }
    const overCount = full.run(caller(), { page_id: ID, collection: "rows", action: "put", id: "past", value: { i: "no" } });
    expect(overCount.body.code).toBe("too_large");
    expect(full.store.get(ID, "rows", "past", { scope: "shared", reader: "person-a" })).toBeNull();

    const overDoc = world();
    const huge = overDoc.run(caller(), { page_id: ID, collection: "rows", action: "put", id: "big", value: "x".repeat(PAGE_CAP_LIMITS.storeDocumentBytes + 1) });
    expect(huge.body.code).toBe("too_large");
    expect(overDoc.store.bytes(ID)).toBe(0);

    const overShare = world({ ownerBytes: PAGE_LIMITS.bytesPerOwner });
    const byte = overShare.run(caller(), { page_id: ID, collection: "rows", action: "put", id: "one", value: { n: 1 } });
    expect(byte.body.code).toBe("too_large");
    expect(overShare.store.bytes(ID)).toBe(0);
  });

  it("forget removes the file, and a revoked page no longer answers", () => {
    const kept = world({ dir });
    expect(kept.run(caller(), { page_id: ID, collection: "rows", action: "put", id: "n1", value: { secret: SECRET } }).status).toBe(200);
    const file = join(dir, `${ID}.json`);
    expect(existsSync(file)).toBe(true);
    kept.store.forget(ID);
    expect(existsSync(file)).toBe(false);

    const revoked = world();
    revoked.store.put(ID, "rows", { scope: "shared", by: "person-a", id: "n1", value: { secret: SECRET } });
    const before = { ...revoked.reads };
    revoked.record.status = "revoked";
    const answer = revoked.run(caller(), { page_id: ID, collection: "rows", action: "list" });
    expect(answer.status).toBe(404);
    expect(JSON.stringify(answer.body)).not.toContain(SECRET);
    expect(revoked.reads).toEqual(before);
  });

  it("keeps a reader collection per person: B's list has nothing A wrote", () => {
    const store = new PageStore(null, () => 1_800_000_000_000);
    const record = page({ editors: ["person-b"] });
    const host = pageRecordHost({
      get: (id) => (id === record.id ? record : null),
      capabilities: () => caps({ notes: { write: "editors", scope: "reader" } }),
      stateReadOnlyForData: () => false,
      ownerBytes: () => 0,
      readerHandle: (_pageId, by) => `h-${by}`,
    }, store, { store: () => undefined });
    const a = caller();
    const b = caller({ threadId: "thread-b", personId: "person-b" });
    expect(host({ page_id: ID, collection: "notes", action: "put", id: "mine", value: { secret: SECRET } }, a).status).toBe(200);
    const listed = host({ page_id: ID, collection: "notes", action: "list" }, b);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain(SECRET);
    expect(listed.body.docs).toEqual([]);
    expect(host({ page_id: ID, collection: "notes", action: "put", id: "mine", value: { secret: "b-own" } }, b).status).toBe(200);
    expect(host({ page_id: ID, collection: "notes", action: "get", id: "mine" }, a).body).toMatchObject({ value: { secret: SECRET } });
    expect(host({ page_id: ID, collection: "notes", action: "get", id: "mine" }, b).body).toMatchObject({ value: { secret: "b-own" } });
    // an editor may read a shared collection, and may not write one reserved to the owner
    const owned = pageRecordHost({
      get: () => page({ editors: ["person-b"] }),
      capabilities: () => caps({ rows: { write: "owner", scope: "shared" } }),
      stateReadOnlyForData: () => false,
      ownerBytes: () => 0,
      readerHandle: (_pageId, by) => `h-${by}`,
    }, store);
    expect(owned({ page_id: ID, collection: "rows", action: "put", value: { n: 1 } }, b).body.code).toBe("not_allowed");
  });

  it("refuses a shared put once a shared page declares a connector, and still allows a reader collection", () => {
    const declared: PageCapabilities = caps(
      { votes: { write: "signed_in", scope: "shared" }, mine: { write: "signed_in", scope: "reader" } },
      { connectors: { board: ["list_rows"] } },
    );
    expect(pageCapabilitiesPersonal(declared)).toBe(true);
    const { run, store } = world({ caps: declared, personal: true });
    const shared = run(caller(), { page_id: ID, collection: "votes", action: "put", value: { secret: SECRET } });
    expect(shared.status).toBe(409);
    expect(shared.body.code).toBe("shared_write_after_data");
    expect(store.bytes(ID)).toBe(0);
    expect(run(caller(), { page_id: ID, collection: "mine", action: "put", id: "mine", value: { secret: SECRET } }).status).toBe(200);
    expect(JSON.stringify(run(caller(), { page_id: ID, collection: "votes", action: "list" }).body)).not.toContain(SECRET);
  });

  it("lists at most 50 documents and continues with offset", () => {
    let at = 1;
    const { run, reads } = world({ now: () => at++ });
    for (let i = 0; i < 60; i++) expect(run(caller(), { page_id: ID, collection: "rows", action: "put", id: `r${i}`, value: { i } }).status).toBe(200);
    const first = run(caller(), { page_id: ID, collection: "rows", action: "list" });
    expect(first.body.limit).toBe(50);
    expect(first.body.offset).toBe(0);
    expect((first.body.docs as unknown[]).length).toBe(50);
    const next = run(caller(), { page_id: ID, collection: "rows", action: "list", offset: 50 });
    expect((next.body.docs as { id: string }[]).map((doc) => doc.id)).toEqual(["r50", "r51", "r52", "r53", "r54", "r55", "r56", "r57", "r58", "r59"]);
    expect((run(caller(), { page_id: ID, collection: "rows", action: "list", query: { where: { i: 3 } }, limit: 10 }).body.docs as { id: string }[]).map((doc) => doc.id)).toEqual(["r3"]);
    const before = reads.list;
    expect(run(caller(), { page_id: ID, collection: "rows", action: "list", limit: 51 }).body.code).toBe("bad_request");
    expect(reads.list).toBe(before);
  });
});
