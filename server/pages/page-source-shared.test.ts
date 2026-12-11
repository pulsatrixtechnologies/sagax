// A page that refreshes itself, read as a page (M-20261210-003,
// D-20261209-036): the catalogue numbers its versions as the page registry
// does, never by its run counter `rev`, so a card or a Library row opens the
// version that is there.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import type { ArtifactStore } from "../artifacts/artifacts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createArtifactRoutes } from "../routes/artifacts.ts";
import { createPageCatalogRoutes } from "../routes/page-catalog.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import type { Artifact } from "../../shared/artifacts.ts";
import type { PublishedPageSummary } from "../../shared/published-pages.ts";
import { createPageSourceStore } from "./page-source-store.ts";
import { PublishedPages } from "./published-pages.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) void removeTempDir(dir); });

const OWNER = "pr_owner";
const READER = "pr_reader";
const widget = { title: "Open tickets", html: "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.count})</script>" };
const source = { kind: "tool", tool: "tickets_count", args: {} };

function world() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-shared-"));
  dirs.push(dir);
  let clock = 1_000_000;
  const now = () => clock;
  const pages = new PublishedPages(dir, now);
  const store = createPageSourceStore({ pages, file: join(dir, "page-sources.json"), now });
  return { dir, pages, store, now, tick: (ms = 1_000) => { clock += ms; } };
}

const auth = (principalId: string, admin = false): RequestAuth => ({ kind: "session", session: { principalId }, via: "cookie", scopes: admin ? ["client", "admin"] : ["client"] }) as unknown as RequestAuth;
const viewerOf = (who: RequestAuth) => (who as unknown as { session: { principalId: string } }).session.principalId;

/** The server's own verdict (server/index.ts artifactRouteDeps, private conversations). */
const artifactDeps = (store: ArtifactStore, refreshNow?: (artifact: Artifact) => Promise<Artifact | null>) => ({
  artifacts: () => store,
  mayUseBot: (_who: RequestAuth, botId: string) => botId === "bot-a",
  mayView: (who: RequestAuth, artifact: Artifact) => who.scopes.includes("admin") || !artifact.ownerPrincipalId || artifact.ownerPrincipalId === viewerOf(who),
  ...(refreshNow ? { refreshNow } : {}),
});

const pageDeps = (pages: PublishedPages) => ({ pages, isPerson: () => true, origin: () => "http://x", reachable: () => false, owner: viewerOf, reader: () => null }) as never;

/** The catalogue, then the artifact routes, as the server chains them. */
async function api(store: ArtifactStore, pages: PublishedPages, who: RequestAuth, method: string, path: string, refreshNow?: (artifact: Artifact) => Promise<Artifact | null>) {
  const url = new URL(`http://x${path}`);
  for (const route of [createPageCatalogRoutes({ pages: pageDeps(pages), artifacts: () => artifactDeps(store, refreshNow) }), createArtifactRoutes(artifactDeps(store, refreshNow))]) {
    const sent: Array<{ status: number; body: any }> = [];
    const out = await route({
      req: { headers: {} } as unknown as IncomingMessage,
      res: { setHeader: () => {} } as unknown as ServerResponse,
      url, path: url.pathname, method, auth: who,
      json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => ({}),
    } as RouteContext);
    if (out !== PASS) return sent[0]!;
  }
  return { status: 404, body: null };
}

/** A page made with a source, three runs, a new document, two more runs. */
function madeAndRun(w: ReturnType<typeof world>) {
  const made = w.store.create("bot-a", "t1", { ...widget, source, interval_seconds: 60 }, OWNER);
  if (!made.ok) throw new Error(made.error);
  const id = made.artifact.id;
  for (let count = 1; count <= 3; count += 1) { w.tick(); w.store.recordRun(id, { ok: true, value: { count } }); }
  w.tick();
  expect(w.store.update("bot-a", id, { html: "<p id=n></p><script>sagax.onData(function(d){n.textContent='v2 '+d.count})</script>" }).ok).toBe(true);
  for (let count = 4; count <= 5; count += 1) { w.tick(); w.store.recordRun(id, { ok: true, value: { count } }); }
  return id;
}

describe("the catalogue numbers a self-refreshing page as the page registry does", () => {
  it("its last version is the registry's last, never the run counter, for its person and for an admin alike", async () => {
    const w = world();
    const id = madeAndRun(w);
    const registry = w.pages.get(id)!.versions.map((version) => version.n);
    const head = registry.at(-1)!;
    // the run counter has moved past every version
    expect(w.store.get(id)!.rev).toBeGreaterThan(head);
    const listed = (await api(w.store, w.pages, auth(OWNER), "GET", "/api/pages?catalog=1")).body.pages as PublishedPageSummary[];
    expect(listed.map((page) => page.id)).toEqual([id]);
    expect(listed[0]!.versions.map((version) => version.n)).toEqual(registry);
    expect(listed[0]).toMatchObject({ status: "draft", access: "private", artifact: { id, rev: w.store.get(id)!.rev } });
    const opened = (await api(w.store, w.pages, auth(OWNER), "GET", `/api/pages/${id}`)).body.page as PublishedPageSummary;
    expect(opened.versions.map((version) => version.n)).toEqual(registry);
    // an admin the artifact routes let see it: the former artifact's entry, the registry's last version still
    const admin = (await api(w.store, w.pages, auth("pr_admin", true), "GET", `/api/pages/${id}`)).body.page as PublishedPageSummary;
    expect(admin.versions.at(-1)!.n).toBe(head);
    expect(admin.versions.map((version) => version.n)).toEqual(registry);
    // another person: nothing, as before
    expect((await api(w.store, w.pages, auth(READER), "GET", `/api/pages/${id}`)).status).toBe(404);
    expect((await api(w.store, w.pages, auth(READER), "GET", "/api/pages?catalog=1")).body.pages).toEqual([]);
  });

  it("follows its sharing: once its person shares it, the catalogue says so", async () => {
    const w = world();
    const id = madeAndRun(w);
    const head = w.pages.get(id)!.versions.at(-1)!.n;
    expect(w.pages.publish(id, { version: head, access: "link", expiresAt: null })).toMatchObject({ status: "published", currentVersion: head });
    const opened = (await api(w.store, w.pages, auth(OWNER), "GET", `/api/pages/${id}`)).body.page as PublishedPageSummary;
    expect(opened).toMatchObject({ status: "published", access: "link", currentVersion: head, artifact: { id } });
    expect(opened.url).toBeTruthy();
  });
});
