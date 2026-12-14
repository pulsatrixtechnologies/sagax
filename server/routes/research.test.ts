// The person's research routes (deep research lot 2) and start_research's
// internal route, built as the server builds them (server/research/wiring.ts):
// scope `client` (no admin), another member reads an empty list, an
// administrator token with no person is refused, stop keeps the page id, a
// research with no search provider is blocked with the existing sentence
// without writing a search step, the search goes through the address refusal
// sagax_web_search applies, and the run, its page and the key are the
// asker's.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { json, readBody } from "../harness/http.ts";
import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import type { WebSearchConfig } from "../web-search/providers.ts";
import { webSearchScope, type WebSearchScope } from "../web-search/store.ts";
import { createResearchStore, researchScope } from "../research/store.ts";
import { researchRoutes } from "../research/wiring.ts";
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
