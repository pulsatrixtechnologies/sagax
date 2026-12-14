// The person's research routes (deep research lot 2) and start_research's
// internal route, built as the server builds them (server/research/wiring.ts):
// scope `client` (no admin), another member reads an empty list, an
// administrator token with no person is refused, stop keeps the page id, a
// research with no search provider is blocked with the existing sentence
// without writing a search step, the search goes through the address refusal
// sagax_web_search applies, the run, its page and the key are the asker's, a
// Stop while the search is out is kept, an administrator reads nothing
// of a member's research while its page is private, and a research started
// from a confidential conversation stays in it and goes with it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { json, readBody } from "../harness/http.ts";
import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import type { WebSearchConfig } from "../web-search/providers.ts";
import { webSearchScope, type WebSearchScope } from "../web-search/store.ts";
import { attachPageLifecycle } from "../pages/page-lifecycle.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import { createResearchStore, researchScope } from "../research/store.ts";
import { researchRoutes } from "../research/wiring.ts";
import { createPublishedPageRoutes } from "./published-pages.ts";
import { createResearchRoutes, RESEARCH_ME_PATH } from "./research.ts";
import { RESEARCH_INTERNAL_PATH } from "./research-internal.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function makeDataDir() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-research-routes-"));
  dirs.push(dir);
  return dir;
}

const member = (principalId: string) => ({ kind: "session", via: "bearer", scopes: ["client"], session: { principalId } }) as unknown as RequestAuth;
const noPerson = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;

function personRoutes(organization: boolean, dataDir: string) {
  const route = createResearchRoutes({ dataDir: () => dataDir, scope: (auth) => researchScope(organization, auth.kind === "session" ? (auth.session as { principalId?: string }).principalId : null) });
  const call = async (method: string, path: string, auth: RequestAuth) => {
    let status = 0;
    let sent: unknown;
    const res = { headersSent: false, writableEnded: false, setHeader() {} };
    await route({
      req: {} as never, res: res as never, url: new URL(path, "http://x"), path, method, auth,
      json: ((_r: unknown, code: number, payload: unknown) => { status = code; sent = payload; }) as unknown as typeof json,
      readBody: (async () => ({})) as unknown as typeof readBody,
    });
    return { status, body: sent as Record<string, unknown> };
  };
  return call;
}

describe("/api/me/research", () => {
  it("needs no admin scope: a client session may call it", () => {
    expect(requiredScope("GET", RESEARCH_ME_PATH)).toBe("client");
    expect(requiredScope("GET", "/api/me/research/run-1")).toBe("client");
    expect(requiredScope("POST", "/api/me/research/run-1/stop")).toBe("client");
    expect(requiredScope("DELETE", "/api/me/research/run-1")).toBe("client");
  });

  it("another member gets an empty list and an administrator with no person is refused", async () => {
    const dir = makeDataDir();
    const call = personRoutes(true, dir);
    const ada = member("pr_ada");
    // Ada starts a run in her own file.
    const store = createResearchStore(dir);
    const run = store.create(researchScope(true, "pr_ada")!, { bot: "bot-1", conversation: "thread-1", question: "the river delta", pageId: "page-x1y2z3" });
    expect((await call("GET", RESEARCH_ME_PATH, ada)).body).toMatchObject({ runs: [{ id: run.id, pageId: "page-x1y2z3" }] });
    expect((await call("GET", RESEARCH_ME_PATH, member("pr_bob"))).body).toEqual({ runs: [] });
    expect((await call("GET", RESEARCH_ME_PATH, noPerson)).status).toBe(401);
    expect((await call("GET", `/api/me/research/${run.id}/stop`, noPerson)).status).toBe(401);
  });

  it("stop keeps the page id, delete leaves the page alone", async () => {
    const dir = makeDataDir();
    const call = personRoutes(true, dir);
    const ada = member("pr_ada");
    const store = createResearchStore(dir);
    const run = store.create(researchScope(true, "pr_ada")!, { bot: "bot-1", conversation: "thread-1", question: "x", pageId: "page-x1y2z3" });
    const stopped = await call("POST", `/api/me/research/${run.id}/stop`, ada);
    expect(stopped.status).toBe(200);
    expect(stopped.body).toMatchObject({ run: { status: "stopped", pageId: "page-x1y2z3" } });
    const deleted = await call("DELETE", `/api/me/research/${run.id}`, ada);
    expect(deleted.status).toBe(200);
    // The run is gone from the person's file; nothing in this route touches pages.
    expect(store.list(researchScope(true, "pr_ada")!)).toEqual([]);
    expect((await call("GET", `/api/me/research/${run.id}`, ada)).status).toBe(404);
    expect((await call("DELETE", "/api/me/research/nope", ada)).status).toBe(404);
  });
});

describe("/api/internal/research", () => {
  const SEARXNG: WebSearchConfig = { provider: "searxng", baseUrl: "http://search.internal:8080" };

  /** The internal route as the server wires it, on an organization server
   * where Ada is the person who asked, over a fake provider and page store. */
  function internal(over: { asker?: string | null; native?: boolean; config?: WebSearchConfig | null; refuse?: (url: string) => Promise<string | null> } = {}) {
    const dir = makeDataDir();
    const proposals: Array<Record<string, unknown>> = [];
    const keysRead: WebSearchScope[] = [];
    const fetched: string[] = [];
    const refused: string[] = [];
    const asker = over.asker === undefined ? "pr_ada" : over.asker;
    const { internal: route } = researchRoutes({
      dataDir: () => dir,
      organization: () => true,
      sessionPrincipal: () => null,
      searchScope: () => webSearchScope(true, asker),
      searchConfig: (scope) => { keysRead.push(scope); return over.config === undefined ? { provider: "brave", key: "k" } : over.config; },
      ...(over.refuse ? { refuseAddress: async (url: string) => { refused.push(url); return over.refuse!(url); } } : {}),
      fetch: async (url) => {
        fetched.push(url);
        return new Response(JSON.stringify({ web: { results: [{ title: "T", url: "https://t.example/", description: "s" }] }, results: [{ title: "T", url: "https://t.example/", content: "s" }] }), { status: 200 });
      },
      ownsThread: () => true,
      confidential: () => false,
      delegated: () => false,
      proposePage: (input) => { proposals.push({ ...input }); return { ok: true, pageId: "page-x1y2z3", version: 1 }; },
    });
    const call = async (body: unknown) => {
      let status = 0;
      let sent: unknown;
      await route({
        res: { headersSent: false, writableEnded: false } as never, path: RESEARCH_INTERNAL_PATH, method: "POST",
        json: ((_r: unknown, code: number, payload: unknown) => { status = code; sent = payload; }) as unknown as typeof json,
        // a room's thread: the room's or the bot's owner is not the asker
        capability: { botId: "bot-of-bob", threadId: "thread-room", generation: "g", ...(over.native ? { nativeWebSearch: true } : {}) },
        readBody: async () => body as Record<string, unknown>,
      });
      return { status, body: sent as Record<string, unknown> };
    };
    return { call, proposals, dir, keysRead, fetched, refused };
  }
  const runsOf = (dir: string, person: string) => createResearchStore(dir).list(researchScope(true, person)!);

  it("the run, its private page and the search key are the asker's, in a room too", async () => {
    const h = internal();
    const answer = await h.call({ question: "the river delta" });
    expect(answer.status).toBe(201);
    expect(answer.body).toMatchObject({ status: "running", pageId: "page-x1y2z3" });
    expect(h.keysRead).toEqual([{ organization: true, principalId: "pr_ada" }]);
    expect(h.proposals).toEqual([expect.objectContaining({ ownerId: "pr_ada", botId: "bot-of-bob", threadId: "thread-room" })]);
    expect(runsOf(h.dir, "pr_ada")).toEqual([expect.objectContaining({ id: answer.body.researchId, person: "pr_ada", pageId: "page-x1y2z3" })]);
    expect(runsOf(h.dir, "pr_bob")).toEqual([]);
    expect(h.fetched).toHaveLength(1);
  });

  it("an address the server must not call is refused before any call, and the run is left blocked", async () => {
    const refusal = "On an organization server, the SearXNG instance must be reachable on the public internet.";
    const h = internal({ config: SEARXNG, refuse: async () => refusal });
    const answer = await h.call({ question: "the river delta" });
    expect(answer).toEqual({ status: 403, body: { error: refusal } });
    expect(h.refused).toEqual(["http://search.internal:8080"]);
    expect(h.fetched).toEqual([]);
    expect(h.proposals).toEqual([]);
    expect(runsOf(h.dir, "pr_ada")).toEqual([expect.objectContaining({ status: "blocked", pageId: null, journal: [] })]);
    // an address the check lets through is searched
    const open = internal({ config: SEARXNG, refuse: async () => null });
    expect((await open.call({ question: "the river delta" })).status).toBe(201);
    expect(open.fetched).toHaveLength(1);
  });

  it("a run with no search provider is blocked with the existing sentence and no search step", async () => {
    const h = internal({ config: null });
    const answer = await h.call({ question: "the river delta" });
    expect(answer.status).toBe(201);
    expect(answer.body).toMatchObject({ status: "blocked" });
    expect(String(answer.body.text)).toBe("No web search provider is set up for this person. They can add one in Settings > Models > Web search.");
    expect(runsOf(h.dir, "pr_ada")).toEqual([expect.objectContaining({ id: answer.body.researchId, journal: [] })]);
    expect(h.fetched).toEqual([]);
  });

  it("an engine with its own search never reads the person's key", async () => {
    const h = internal({ native: true });
    const answer = await h.call({ question: "the river delta" });
    expect(answer.status).toBe(201);
    expect(h.keysRead).toEqual([]);
    expect(h.fetched).toEqual([]);
  });

  it("Stop from the person's route while the search is out: the answer says stopped, and no page is made", async () => {
    const dir = makeDataDir();
    const proposals: unknown[] = [];
    let back = () => {};
    const out = new Promise<Response>((resolve) => {
      back = () => resolve(new Response(JSON.stringify({ web: { results: [{ title: "T", url: "https://t.example/", description: "s" }] } }), { status: 200 }));
    });
    const { internal: start } = researchRoutes({
      dataDir: () => dir,
      organization: () => true,
      sessionPrincipal: () => null,
      searchScope: () => webSearchScope(true, "pr_ada"),
      searchConfig: () => ({ provider: "brave", key: "k" }),
      fetch: () => out,
      ownsThread: () => true,
      confidential: () => false,
      delegated: () => false,
      proposePage: (input) => { proposals.push(input); return { ok: true, pageId: "page-x1y2z3", version: 1 }; },
    });
    let status = 0;
    let sent: Record<string, unknown> = {};
    const pending = start({
      res: { headersSent: false, writableEnded: false } as never, path: RESEARCH_INTERNAL_PATH, method: "POST",
      json: ((_r: unknown, code: number, payload: unknown) => { status = code; sent = payload as Record<string, unknown>; }) as unknown as typeof json,
      capability: { botId: "bot-1", threadId: "thread-1", generation: "g" },
      readBody: async () => ({ question: "the river delta" }),
    });
    // the route reads its body first: wait until the run is kept and its search is out
    const run = await vi.waitFor(() => {
      const [kept] = runsOf(dir, "pr_ada");
      expect(kept).toMatchObject({ status: "running" });
      return kept;
    });
    const stopped = await personRoutes(true, dir)("POST", `/api/me/research/${run!.id}/stop`, member("pr_ada"));
    expect(stopped.body).toMatchObject({ run: { status: "stopped" } });
    back();
    await pending;
    expect(status).toBe(201);
    expect(sent).toMatchObject({ researchId: run!.id, status: "stopped", pageId: null });
    expect(String(sent.text)).not.toContain("https://t.example/");
    expect(proposals).toEqual([]);
    expect(runsOf(dir, "pr_ada")).toEqual([expect.objectContaining({ id: run!.id, status: "stopped", pageId: null, journal: [] })]);
  });

  it("an administrator reads nothing of a member's research while its page is private: not its question, its title or its conversation", async () => {
    const dir = makeDataDir();
    const pages = new PublishedPages(join(dir, "pages"));
    const QUESTION = "the merger nobody else knows about";
    const { internal: start, person } = researchRoutes({
      dataDir: () => dir,
      organization: () => true,
      sessionPrincipal: (auth) => auth.kind === "session" ? (auth.session as { principalId?: string }).principalId ?? null : null,
      searchScope: () => webSearchScope(true, "pr_ada"),
      searchConfig: () => ({ provider: "brave", key: "k" }),
      fetch: async () => new Response(JSON.stringify({ web: { results: [{ title: "T", url: "https://t.example/", description: "s" }] } }), { status: 200 }),
      ownsThread: () => true,
      confidential: () => false,
      delegated: () => false,
      // the page store the server hands the research (server/index-leaves/personSearchRoutes.ts)
      proposePage: ({ ownerId, pageId, botId, threadId, title, content }) => {
        const proposed = pages.propose({ ...(ownerId ? { ownerId } : {}), ...(pageId ? { pageId } : {}), botId, threadId, title, kind: "markdown", content });
        return proposed.ok ? { ok: true, pageId: proposed.page.id, version: proposed.version.n } : { ok: false, status: proposed.status, error: proposed.error };
      },
    });
    const rows: unknown[] = [];
    const pageRoutes = createPublishedPageRoutes({
      pages,
      owner: (auth) => auth.kind === "session" ? (auth.session as { principalId?: string }).principalId : undefined,
      isPerson: () => true,
      isAdmin: (auth) => auth.kind === "session" && (auth.session as { principalId?: string }).principalId === "pr_admin",
      audit: (_auth, _req, row) => rows.push(row),
      origin: () => "https://sagax.example.com",
      reachable: () => true,
    });
    const answer = (route: (ctx: never) => unknown) => async (method: string, path: string, auth: RequestAuth) => {
      let status = 0;
      let sent: unknown;
      await route({
        req: {} as never, res: { headersSent: false, writableEnded: false, setHeader() {} } as never, url: new URL(path, "http://x"), path, method, auth,
        json: ((_r: unknown, code: number, payload: unknown) => { status = code; sent = payload; }) as unknown as typeof json,
        readBody: (async () => ({})) as unknown as typeof readBody,
      } as never);
      return { status, text: JSON.stringify(sent ?? null) };
    };
    const page = answer(pageRoutes as never);
    const mine = answer(person as never);

    let started: Record<string, unknown> = {};
    await start({
      res: { headersSent: false, writableEnded: false } as never, path: RESEARCH_INTERNAL_PATH, method: "POST",
      json: ((_r: unknown, _code: number, payload: unknown) => { started = payload as Record<string, unknown>; }) as unknown as typeof json,
      capability: { botId: "bot-1", threadId: "thread-private", generation: "g" },
      readBody: async () => ({ question: QUESTION }),
    });
    const pageId = String(started.pageId);
    expect(pages.get(pageId)).toMatchObject({ ownerId: "pr_ada", status: "draft", access: "private" });

    const admin = member("pr_admin");
    const listed = await page("GET", "/api/admin/pages", admin);
    expect(listed).toEqual({ status: 200, text: JSON.stringify({ pages: [] }) });
    const revoked = await page("POST", `/api/admin/pages/${pageId}/revoke`, admin);
    expect(revoked.status).toBe(404);
    const direct = await page("GET", `/api/pages/${pageId}`, admin);
    expect(direct.status).toBe(404);
    const adminRuns = await mine("GET", RESEARCH_ME_PATH, admin);
    const adminRun = await mine("GET", `${RESEARCH_ME_PATH}/${String(started.researchId)}`, admin);
    expect(adminRuns.text).toBe(JSON.stringify({ runs: [] }));
    expect(adminRun.status).toBe(404);
    for (const seen of [listed, revoked, direct, adminRuns, adminRun]) {
      expect(seen.text).not.toContain(QUESTION);
      expect(seen.text).not.toContain("thread-private");
    }
    expect(rows).toEqual([]);
    // their person reads it all: the run with its question, and the page in their own list
    expect((await mine("GET", RESEARCH_ME_PATH, member("pr_ada"))).text).toContain(QUESTION);
    expect((await page("GET", "/api/pages", member("pr_ada"))).text).toContain(`Research: ${QUESTION}`);
    expect(pages.get(pageId)?.status).toBe("draft");
  });

  // The owner's choice: a research started from a confidential conversation is allowed, and all of it stays
  // private with that conversation: nobody else reads it, an administrator included.
  it("a research from a confidential conversation stays in it: no administrator reads it, a request made on the person's behalf does not see it, and it goes with the conversation", async () => {
    const dir = makeDataDir();
    const pages = new PublishedPages(dir);
    const QUESTION = "the diagnosis nobody else knows about";
    let onBehalf = false;
    const { internal: start, person } = researchRoutes({
      dataDir: () => dir,
      organization: () => true,
      sessionPrincipal: (auth) => auth.kind === "session" ? (auth.session as { principalId?: string }).principalId ?? null : null,
      searchScope: () => webSearchScope(true, "pr_ada"),
      searchConfig: () => ({ provider: "brave", key: "k" }),
      fetch: async () => new Response(JSON.stringify({ web: { results: [{ title: "T", url: "https://t.example/", description: "s" }] } }), { status: 200 }),
      ownsThread: () => true,
      confidential: (threadId) => threadId === "thread-secret",
      delegated: () => onBehalf,
      // the page store as the server hands it to the research (server/index-leaves/personSearchRoutes.ts)
      proposePage: ({ ownerId, pageId, botId, threadId, title, content, conversationOnly }) => {
        const proposed = pages.propose({ ...(ownerId ? { ownerId } : {}), ...(pageId ? { pageId } : {}), ...(conversationOnly ? { conversationOnly: true as const } : {}), botId, threadId, title, kind: "markdown", content });
        return proposed.ok ? { ok: true, pageId: proposed.page.id, version: proposed.version.n } : { ok: false, status: proposed.status, error: proposed.error };
      },
    });
    const pageRoutes = createPublishedPageRoutes({
      pages,
      owner: (auth) => auth.kind === "session" ? (auth.session as { principalId?: string }).principalId : undefined,
      isPerson: () => true,
      isAdmin: (auth) => auth.kind === "session" && (auth.session as { principalId?: string }).principalId === "pr_admin",
      origin: () => "https://sagax.example.com",
      reachable: () => true,
    });
    const answer = (route: (ctx: never) => unknown) => async (method: string, path: string, auth: RequestAuth) => {
      let status = 0;
      let sent: unknown;
      await route({
        req: {} as never, res: { headersSent: false, writableEnded: false, setHeader() {} } as never, url: new URL(path, "http://x"), path, method, auth,
        json: ((_r: unknown, code: number, payload: unknown) => { status = code; sent = payload; }) as unknown as typeof json,
        readBody: (async () => ({})) as unknown as typeof readBody,
      } as never);
      return { status, text: JSON.stringify(sent ?? null) };
    };
    const page = answer(pageRoutes as never);
    const mine = answer(person as never);
    const ada = member("pr_ada");

    let started: Record<string, unknown> = {};
    let code = 0;
    await start({
      res: { headersSent: false, writableEnded: false } as never, path: RESEARCH_INTERNAL_PATH, method: "POST",
      json: ((_r: unknown, status: number, payload: unknown) => { code = status; started = payload as Record<string, unknown>; }) as unknown as typeof json,
      capability: { botId: "bot-1", threadId: "thread-secret", generation: "g" },
      readBody: async () => ({ question: QUESTION }),
    });
    // allowed: the run is kept with its search, and its report page is made
    expect(code).toBe(201);
    const pageId = String(started.pageId);
    const runId = String(started.researchId);
    expect(runsOf(dir, "pr_ada")).toEqual([expect.objectContaining({ id: runId, conversationOnly: true, conversation: "thread-secret", journal: [expect.objectContaining({ kind: "search" })] })]);
    expect(pages.get(pageId)).toMatchObject({ ownerId: "pr_ada", status: "draft", access: "private", conversationOnly: true, threadId: "thread-secret" });

    // the report never leaves: its person cannot publish or share it either
    expect(pages.publish(pageId, { version: 1, access: "org", expiresAt: null })).toMatchObject({ ok: false, status: 409, code: "conversation_only" });
    expect(pages.share(pageId, { kind: "person" })).toMatchObject({ ok: false, status: 409, code: "conversation_only" });
    expect(pages.get(pageId)?.status).toBe("draft");
    // nobody else reads the question, the page or the conversation: an administrator, another member
    const seen = [
      await page("GET", "/api/admin/pages", member("pr_admin")),
      await page("POST", `/api/admin/pages/${pageId}/revoke`, member("pr_admin")),
      await page("GET", `/api/pages/${pageId}`, member("pr_admin")),
      await mine("GET", RESEARCH_ME_PATH, member("pr_admin")),
      await mine("GET", `${RESEARCH_ME_PATH}/${runId}`, member("pr_admin")),
      await page("GET", "/api/pages", member("pr_bob")),
      await mine("GET", `${RESEARCH_ME_PATH}/${runId}`, member("pr_bob")),
    ];
    for (const one of seen) {
      expect(one.text).not.toContain(QUESTION);
      expect(one.text).not.toContain("thread-secret");
    }
    // a bot acting as the person from another conversation, or an AI client: the run is not there
    onBehalf = true;
    expect(await mine("GET", RESEARCH_ME_PATH, ada)).toEqual({ status: 200, text: JSON.stringify({ runs: [] }) });
    expect((await mine("GET", `${RESEARCH_ME_PATH}/${runId}`, ada)).status).toBe(404);
    expect((await mine("POST", `${RESEARCH_ME_PATH}/${runId}/stop`, ada)).status).toBe(404);
    expect((await mine("DELETE", `${RESEARCH_ME_PATH}/${runId}`, ada)).status).toBe(404);
    onBehalf = false;
    // the person, in the app, reads all of it and still stops it
    expect(runsOf(dir, "pr_ada")).toEqual([expect.objectContaining({ id: runId, status: "running" })]);
    expect((await mine("GET", `${RESEARCH_ME_PATH}/${runId}`, ada)).text).toContain(QUESTION);
    expect((await page("GET", "/api/pages", ada)).text).toContain(`Research: ${QUESTION}`);
    expect((await mine("POST", `${RESEARCH_ME_PATH}/${runId}/stop`, ada)).status).toBe(200);

    // deleting the conversation takes the run and its page (server/pages/page-lifecycle.ts)
    let deleted: (change: { type: "threads.deleted"; threadIds: string[] }) => void = () => {};
    attachPageLifecycle(dir, { onChange: (listener) => { deleted = listener as typeof deleted; return () => {}; } }, pages, () => false);
    deleted({ type: "threads.deleted", threadIds: ["thread-secret"] });
    expect(runsOf(dir, "pr_ada")).toEqual([]);
    expect(pages.get(pageId)).toBeNull();
  });

  it("a turn with no person is refused and writes nothing", async () => {
    const h = internal({ asker: null });
    expect((await h.call({ question: "x" })).status).toBe(401);
    expect(h.proposals).toEqual([]);
  });

  it("a missing question is a 400", async () => {
    const h = internal();
    expect((await h.call({})).status).toBe(400);
  });
});
