// The person's research routes (deep research lot 2) and start_research's
// internal route: scope `client` (no admin), another member reads an empty
// list, an administrator token with no person is refused, stop keeps the page
// id, and a research with no search provider is blocked with the existing
// sentence without writing a search step.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { json, readBody } from "../harness/http.ts";
import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import type { WebSearchConfig } from "../web-search/providers.ts";
import { createResearchStore, researchScope } from "../research/store.ts";
import { createResearchRoutes, RESEARCH_ME_PATH } from "./research.ts";
import { createResearchInternalRoutes, RESEARCH_INTERNAL_PATH } from "./research-internal.ts";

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
  function internal(over: { person?: string | null; native?: boolean; config?: WebSearchConfig | null } = {}) {
    const dir = makeDataDir();
    const proposals: Array<Record<string, unknown>> = [];
    const route = createResearchInternalRoutes({
      dataDir: () => dir,
      organization: () => true,
      person: () => over.person === undefined ? "pr_ada" : over.person,
      ownsThread: () => true,
      search: () => ({ native: over.native === true, config: () => (over.config === undefined ? { provider: "brave", key: "k" } : over.config) }),
      propose: (input) => { proposals.push({ ...input }); return { ok: true, pageId: "page-x1y2z3", version: 1 }; },
    });
    const call = async (body: unknown) => {
      let status = 0;
      let sent: unknown;
      await route({
        res: { headersSent: false, writableEnded: false } as never, path: RESEARCH_INTERNAL_PATH, method: "POST",
        json: ((_r: unknown, code: number, payload: unknown) => { status = code; sent = payload; }) as unknown as typeof json,
        capability: { botId: "bot-a", threadId: "thread-a", generation: "g" },
        readBody: async () => body as Record<string, unknown>,
      });
      return { status, body: sent as Record<string, unknown> };
    };
    return { call, proposals, dir };
  }

  it("a run with no search provider is blocked with the existing sentence and no search step", async () => {
    const h = internal({ config: null });
    const answer = await h.call({ question: "the river delta" });
    expect(answer.status).toBe(201);
    expect(answer.body).toMatchObject({ status: "blocked" });
    expect(String(answer.body.text)).toContain("No web search provider is set up for this person");
    const run = createResearchStore(h.dir).get(researchScope(true, "pr_ada")!, String(answer.body.runId));
    expect(run?.journal).toEqual([]);
  });

  it("a conversation with no person is refused", async () => {
    const h = internal({ person: null });
    expect((await h.call({ question: "x" })).status).toBe(401);
  });

  it("a missing question is a 400", async () => {
    const h = internal();
    expect((await h.call({})).status).toBe(400);
  });
});