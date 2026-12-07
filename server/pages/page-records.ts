// The bot's view of a page's store (#6437). The store itself stays
// server/pages/page-store.ts: this only decides whether this conversation's
// bot may touch this person's page, which declared collection it may use,
// and how large a list the model receives.
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { parsePageStoreQuery, type PageCapabilities, type PageStoreRule } from "../../shared/page-capabilities.ts";
import { stateMayWrite, type StateRole } from "../../shared/page-state.ts";
import type { PageStore, StoredDoc } from "./page-store.ts";

export const PAGE_RECORDS_LIST_DEFAULT = 50;
export const PAGE_RECORDS_LIST_MAX = 50;

const ROOM = "Pages are not available in rooms.";
const CONFIDENTIAL = "This is a confidential thread: no page is read or answered from it.";
const NO_PAGE = "page_id: no page of yours for this person has that id.";
const NOT_DECLARED = "This page does not declare this capability.";
const NOT_ALLOWED = "Your role on this page does not allow this.";
const SHARED_LOCKED = "This page reads personal data: its shared state is read only while it is shared.";
const BAD_REQUEST = "This request is not valid.";
const NOT_FOUND = "This document does not exist.";

export interface PageRecordsPage {
  id: string;
  botId: string;
  threadId?: string;
  ownerId?: string;
  editors?: string[];
  status?: string;
  currentVersion: number | null;
  versions: Array<{ n: number }>;
}

/** The bot of this turn, and the person it is speaking with. `personId` is
 * absent on a one-person server, where the page's owner is that person. */
export interface PageRecordsCaller {
  botId: string;
  threadId: string;
  personId: string | undefined;
  room: boolean;
  confidential: boolean;
}

export interface PageRecordsDeps {
  getPage(id: string): PageRecordsPage | null | undefined;
  capabilities(id: string, n: number): Pick<PageCapabilities, "store"> | null;
  stateReadOnlyForData(id: string): boolean;
  ownerBytes(ownerId: string | undefined): number;
  readerHandle?(pageId: string, by: string): string;
  store: PageStore;
  live?: { store(pageId: string, name: string, personId?: string): void };
}

export interface PageRecordsAnswer {
  status: number;
  body: Record<string, unknown>;
}

export interface PageRecordHostPages {
  get(id: string): {
    id: string;
    botId: string;
    threadId?: string;
    ownerId?: string;
    editors?: string[];
    status?: string;
    currentVersion: number | null;
    versions: Array<{ n: number }>;
  } | null | undefined;
  capabilities(id: string, n?: number): PageCapabilities | null;
  stateReadOnlyForData(id: string): boolean;
  ownerBytes(ownerId: string | undefined): number;
  readerHandle(pageId: string, by: string): string;
}

function fail(status: number, code: string, error: string): PageRecordsAnswer {
  return { status, body: { error, code } };
}

function sameOwner(a: string | undefined, b: string | undefined): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}

/** This bot, and this person: the page's owner, an editor, or the topic the
 * page was proposed in. A page shared in the bot's library is not enough. */
function mayRead(page: PageRecordsPage, caller: PageRecordsCaller): boolean {
  if (page.status === "revoked" || page.botId !== caller.botId) return false;
  if (page.threadId === caller.threadId) return true;
  if (sameOwner(page.ownerId, caller.personId)) return true;
  const person = (caller.personId ?? "").toLowerCase();
  return Boolean(person) && (page.editors ?? []).some((id) => id.toLowerCase() === person);
}

function roleOf(page: PageRecordsPage, personId: string | undefined): StateRole {
  if (!page.ownerId || sameOwner(page.ownerId, personId)) return "owner";
  const person = (personId ?? "").toLowerCase();
  if (person && (page.editors ?? []).some((id) => id.toLowerCase() === person)) return "editor";
  return "signed_in";
}

/** The published version when the page has one. Otherwise the latest. */
function declared(deps: PageRecordsDeps, page: PageRecordsPage, name: string): PageStoreRule | null {
  const n = page.status === "published" && page.currentVersion != null ? page.currentVersion : page.versions.at(-1)?.n;
  if (n == null) return null;
  const store = deps.capabilities(page.id, n)?.store;
  if (!store || !Object.prototype.hasOwnProperty.call(store, name)) return null;
  return store[name] ?? null;
}

function publicDoc(deps: PageRecordsDeps, pageId: string, doc: StoredDoc): { id: string; value: unknown; by: string; at: number } {
  return { id: doc.id, value: doc.value, by: deps.readerHandle ? deps.readerHandle(pageId, doc.by) : doc.by, at: doc.at };
}

function integer(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

/** One call of the page_records tool. A refusal returns before the store is read. */
export function runPageRecords(deps: PageRecordsDeps, caller: PageRecordsCaller, body: unknown): PageRecordsAnswer {
  if (caller.room) return { status: 409, body: { error: ROOM } };
  if (caller.confidential) return { status: 409, body: { error: CONFIDENTIAL } };
  const record = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const pageId = typeof record.page_id === "string" ? record.page_id : "";
  const page = pageId ? deps.getPage(pageId) ?? null : null;
  if (!page || !mayRead(page, caller)) return { status: 404, body: { error: NO_PAGE } };
  const name = typeof record.collection === "string" ? record.collection : "";
  const rule = name ? declared(deps, page, name) : null;
  if (!rule) return fail(403, "not_declared", NOT_DECLARED);
  const by = caller.personId || page.ownerId || "owner";
  const scope = { scope: rule.scope, reader: by };
  const action = record.action;
  if (action === "list") {
    const query = parsePageStoreQuery(record.query === undefined ? null : record.query);
    if (!query) return fail(400, "bad_request", BAD_REQUEST);
    const limit = record.limit === undefined ? PAGE_RECORDS_LIST_DEFAULT : integer(record.limit, 1, PAGE_RECORDS_LIST_MAX);
    const offset = record.offset === undefined ? 0 : integer(record.offset, 0, Number.MAX_SAFE_INTEGER);
    if (limit === null || offset === null) return fail(400, "bad_request", BAD_REQUEST);
    const docs = deps.store.list(page.id, name, { ...scope, query: { ...query, limit, offset } });
    return { status: 200, body: { pageId: page.id, collection: name, docs: docs.map((doc) => publicDoc(deps, page.id, doc)), offset, limit } };
  }
  if (action === "get") {
    if (typeof record.id !== "string") return fail(400, "bad_request", BAD_REQUEST);
    const doc = deps.store.get(page.id, name, record.id, scope);
    return doc ? { status: 200, body: { ...publicDoc(deps, page.id, doc) } } : fail(404, "not_found", NOT_FOUND);
  }
  if (action !== "put" && action !== "delete") return fail(400, "bad_request", BAD_REQUEST);
  if (!stateMayWrite(roleOf(page, caller.personId), rule.write, { publicLink: false, locked: false })) return fail(403, "not_allowed", NOT_ALLOWED);
  if (rule.scope === "shared" && deps.stateReadOnlyForData(page.id)) return fail(409, "shared_write_after_data", SHARED_LOCKED);
  const told = () => deps.live?.store(page.id, name, rule.scope === "reader" ? by : undefined);
  if (action === "delete") {
    if (typeof record.id !== "string") return fail(400, "bad_request", BAD_REQUEST);
    if (!deps.store.delete(page.id, name, record.id, scope)) return fail(404, "not_found", NOT_FOUND);
    told();
    return { status: 200, body: { ok: true } };
  }
  if (!Object.prototype.hasOwnProperty.call(record, "value")) return fail(400, "bad_request", BAD_REQUEST);
  if (record.id !== undefined && typeof record.id !== "string") return fail(400, "bad_request", BAD_REQUEST);
  const room = Math.max(0, PAGE_LIMITS.bytesPerOwner - deps.ownerBytes(page.ownerId));
  const result = deps.store.put(page.id, name, { scope: rule.scope, by, ...(typeof record.id === "string" ? { id: record.id } : {}), value: record.value, room });
  if (!result.ok) return { status: result.status, body: { error: result.error, code: result.code } };
  told();
  return { status: 200, body: { ...publicDoc(deps, page.id, result.doc) } };
}

/** The internal route's dependency: the published pages, the one store, and
 * the live bar. Two lines at the call site, so the server entry stays put. */
export function pageRecordHost(
  pages: PageRecordHostPages,
  store: PageStore,
  live?: { store(pageId: string, name: string, personId?: string): void },
): (body: unknown, caller: PageRecordsCaller) => PageRecordsAnswer {
  return (body, caller) => runPageRecords({
    getPage(id) {
      const page = pages.get(id);
      if (!page) return null;
      return {
        id: page.id,
        botId: page.botId,
        threadId: page.threadId,
        ownerId: page.ownerId,
        editors: page.editors,
        status: page.status,
        currentVersion: page.currentVersion,
        versions: page.versions.map((version) => ({ n: version.n })),
      };
    },
    capabilities: (id, n) => pages.capabilities(id, n),
    stateReadOnlyForData: (id) => pages.stateReadOnlyForData(id),
    ownerBytes: (ownerId) => pages.ownerBytes(ownerId),
    readerHandle: (pageId, by) => pages.readerHandle(pageId, by),
    store,
    live,
  }, caller, body);
}
