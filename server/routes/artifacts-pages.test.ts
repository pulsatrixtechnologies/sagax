// A page that refreshes itself, made from a room or a person's conversation
// (M-20261210-003): a page of the registry with the person who spoke as its
// owner, seen by exactly the people who saw the artifact it replaces. Each
// check runs on the earlier artifact store and on the page registry, and
// both must answer the same.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import { createArtifactStore, type ArtifactStore } from "../artifacts/artifacts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createPageSourceStore } from "../pages/page-source-store.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import type { Artifact } from "../../shared/artifacts.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import { createArtifactInternalRoutes, createArtifactRoutes } from "./artifacts.ts";
import { createPageCatalogRoutes } from "./page-catalog.ts";
import { PASS, type RouteContext } from "./table.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) void removeTempDir(dir); });

function stores(): Array<{ name: string; store: ArtifactStore; pages: PublishedPages; registry: boolean }> {
  const dir = mkdtempSync(join(tmpdir(), "sagax-artifact-pages-"));
  dirs.push(dir);
  const pages = new PublishedPages(join(dir, "pages"));
  return [
    { name: "the artifact store", store: createArtifactStore({ file: join(dir, "artifacts.json") }), pages: new PublishedPages(join(dir, "empty")), registry: false },
    { name: "the page registry", store: createPageSourceStore({ pages, file: join(dir, "page-sources.json") }), pages, registry: true },
  ];
}

const auth = (principalId: string, admin = false): RequestAuth => ({ kind: "session", session: { principalId }, via: "cookie", scopes: admin ? ["client", "admin"] : ["client"] }) as unknown as RequestAuth;
const viewerOf = (who: RequestAuth) => (who as unknown as { session: { principalId: string } }).session.principalId;

/** The server's own verdict (server/index.ts artifactRouteDeps): the bot's
 * users, then the person whose conversation saved it, or an admin. */
const deps = (store: ArtifactStore) => ({
  artifacts: () => store,
  mayUseBot: (_who: RequestAuth, botId: string) => botId === "team-bot",
  mayView: (who: RequestAuth, artifact: Artifact) => who.scopes.includes("admin") || !artifact.ownerPrincipalId || artifact.ownerPrincipalId === viewerOf(who),
});

async function save(store: ArtifactStore, threadId: string, speaker: string, args: Record<string, unknown>) {
  const route = createArtifactInternalRoutes({ artifacts: () => store, ownsThread: () => true, speaker: () => speaker });
  const sent: Array<{ status: number; body: any }> = [];
  await route({
    res: {} as ServerResponse,
    path: "/api/internal/artifacts",
    method: "POST",
    json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as InternalRouteContext["json"],
    capability: { botId: "team-bot", threadId, generation: "g" },
    readBody: async () => ({ tool: "save_artifact", args }),
  });
  return sent[0]!;
}

/** The page list's own dependencies: every page of the registry, the person's own. */
const pageDeps = (pages: PublishedPages) => ({ pages, isPerson: () => true, origin: () => "http://x", reachable: () => false, owner: viewerOf, reader: () => null, summary: undefined }) as never;

async function get(store: ArtifactStore, pages: PublishedPages, who: RequestAuth, path: string) {
  const routes = [
    createPageCatalogRoutes({ pages: pageDeps(pages), artifacts: () => deps(store) }),
    createArtifactRoutes(deps(store)),
  ];
  const url = new URL(`http://x${path}`);
  for (const route of routes) {
    const sent: Array<{ status: number; body: any }> = [];
    const out = await route({
      req: { headers: {} } as unknown as IncomingMessage,
      res: { setHeader: () => {} } as unknown as ServerResponse,
      url,
      path: url.pathname,
      method: "GET",
      auth: who,
      json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => ({}),
    } as RouteContext);
    if (out !== PASS) return sent[0]!;
  }
  return { status: 404, body: null };
}

describe("a page made from a room", () => {
  it("is its speaker's page and is seen by the same people as before: the speaker and an admin, not the room's other member", async () => {
    const seen: Record<string, unknown[]> = {};
    for (const { name, store, pages, registry } of stores()) {
      const made = await save(store, "room-thread", "ana", { title: "Room board", html: "<p>x</p>", source: { kind: "tool", tool: "workspace_read", args: { path: "a.json" } }, interval_seconds: 60 });
      expect(made.status, name).toBe(201);
      const id = made.body.artifact.id as string;
      if (registry) expect(pages.get(id), name).toMatchObject({ ownerId: "ana", threadId: "room-thread", status: "draft", access: "private" });
      const answers = [];
      for (const [who, path] of [
        [auth("ana"), `/api/bots/team-bot/artifacts/${id}`],
        [auth("ben"), `/api/bots/team-bot/artifacts/${id}`],
        [auth("cleo", true), `/api/bots/team-bot/artifacts/${id}`],
        [auth("ana"), `/api/pages/${id}`],
        [auth("ben"), `/api/pages/${id}`],
        [auth("ana"), "/api/pages?catalog=1"],
        [auth("ben"), "/api/pages?catalog=1"],
        [auth("ben"), "/api/artifacts"],
      ] as const) {
        const answer = await get(store, pages, who, path);
        answers.push([viewerOf(who), path.replace(id, "<id>"), answer.status, (answer.body?.pages ?? answer.body?.artifacts ?? []).length]);
      }
      seen[name] = answers;
    }
    const [before, after] = Object.values(seen);
    expect(after).toEqual(before);
    expect(after).toEqual([
      ["ana", "/api/bots/team-bot/artifacts/<id>", 200, 0],
      ["ben", "/api/bots/team-bot/artifacts/<id>", 404, 0],
      ["cleo", "/api/bots/team-bot/artifacts/<id>", 200, 0],
      ["ana", "/api/pages/<id>", 200, 0],
      ["ben", "/api/pages/<id>", 404, 0],
      ["ana", "/api/pages?catalog=1", 200, 1],
      ["ben", "/api/pages?catalog=1", 200, 0],
      ["ben", "/api/artifacts", 200, 0],
    ]);
  });
});

describe("a bot lists, revises and deletes its pages for this person, never another person's", () => {
  async function call(store: ArtifactStore, pages: PublishedPages, threadId: string, botId: string, tool: string, args: Record<string, unknown> = {}, person: (threadId: string) => string | null | undefined = (thread) => (thread === "t-ana" ? "ana" : "ben")) {
    const route = createArtifactInternalRoutes({
      artifacts: () => store, pages, ownsThread: () => true,
      speaker: (thread) => person(thread) ?? undefined,
      person: (_bot, thread) => person(thread),
    });
    const sent: Array<{ status: number; body: any }> = [];
    await route({
      res: {} as ServerResponse,
      path: "/api/internal/artifacts",
      method: "POST",
      json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as InternalRouteContext["json"],
      capability: { botId, threadId, generation: "g" },
      readBody: async () => ({ tool, args }),
    });
    return sent[0]!;
  }

  function world() {
    const { store, pages } = stores()[1]!;
    const propose = (ownerId: string, botId: string, threadId: string, title: string) => {
      const made = pages.propose({ ownerId, botId, threadId, title, kind: "markdown", content: `# ${title}` });
      if (!made.ok) throw new Error(made.error);
      return made.page.id;
    };
    return { store, pages, propose };
  }

  it("two people on one team bot: each list holds only that person's pages, both kinds", async () => {
    const { store, pages, propose } = world();
    const anaPage = propose("ana", "team-bot", "t-ana", "Ana report");
    const benPage = propose("ben", "team-bot", "t-ben", "Ben report");
    propose("ana", "other-bot", "t-other", "Other bot");
    const anaLive = (await call(store, pages, "t-ana", "team-bot", "save_artifact", { title: "Ana board", html: "<p>", source: { kind: "command", command: "x" }, interval_seconds: 60 })).body.artifact.id;
    const benLive = (await call(store, pages, "t-ben", "team-bot", "save_artifact", { title: "Ben board", html: "<p>" })).body.artifact.id;
    const ids = async (thread: string) => ((await call(store, pages, thread, "team-bot", "list_pages")).body.pages as Array<{ id: string }>).map((page) => page.id).sort();
    expect(await ids("t-ana")).toEqual([anaPage, anaLive].sort());
    expect(await ids("t-ben")).toEqual([benPage, benLive].sort());
    // the old name answers the same pages
    expect(((await call(store, pages, "t-ana", "team-bot", "list_artifacts")).body.pages as Array<{ id: string }>).map((page) => page.id).sort()).toEqual([anaPage, anaLive].sort());
    // what the bot is told of a page that refreshes itself: its settings, never its document
    const listed = (await call(store, pages, "t-ana", "team-bot", "list_pages")).body.pages.find((page: { id: string }) => page.id === anaLive);
    expect(listed).toMatchObject({ id: anaLive, title: "Ana board", status: "draft", source: { kind: "command", command: "x" }, interval_seconds: 60, refresh: { state: "idle" } });
    expect(JSON.stringify(listed)).not.toContain("<p>");
  });

  it("refuses updates from another speaker in the same room thread", async () => {
    const { store, pages } = world();
    const args = { title: "Room board", html: "<p>Board</p>" };
    const saved = await call(store, pages, "room-thread", "team-bot", "save_artifact", args, () => "ana");
    const id = saved.body.artifact.id;
    const update = { artifact_id: id, title: "Revised board" };
    for (const person of ["ben", undefined]) {
      expect((await call(store, pages, "room-thread", "team-bot", "list_pages", {}, () => person)).body.pages).toEqual([]);
      expect((await call(store, pages, "room-thread", "team-bot", "update_artifact", update, () => person)).status).toBe(404);
    }
    expect(store.get(id)?.title).toBe(args.title);
    expect((await call(store, pages, "room-thread", "team-bot", "update_artifact", update, () => "ana")).status).toBe(200);
    expect(store.get(id)?.title).toBe(update.title);
  });

  it("refuses to delete or revise another person's page, and deletes this person's", async () => {
    const { store, pages, propose } = world();
    const benPage = propose("ben", "team-bot", "t-ben", "Ben report");
    const benLive = (await call(store, pages, "t-ben", "team-bot", "save_artifact", { title: "Ben board", html: "<p>" })).body.artifact.id;
    const anaPage = propose("ana", "team-bot", "t-ana", "Ana report");
    const anaLive = (await call(store, pages, "t-ana", "team-bot", "save_artifact", { title: "Ana board", html: "<p>" })).body.artifact.id;
    for (const id of [benPage, benLive]) {
      expect((await call(store, pages, "t-ana", "team-bot", "delete_page", { page_id: id })).status).toBe(404);
      expect((await call(store, pages, "t-ana", "team-bot", "delete_artifact", { artifact_id: id })).status).toBe(404);
    }
    expect((await call(store, pages, "t-ana", "team-bot", "update_artifact", { artifact_id: benLive, title: "Taken" })).status).toBe(404);
    expect(pages.get(benPage)).not.toBeNull();
    expect(store.get(benLive)?.title).toBe("Ben board");
    // another bot never reaches them either, for the same person
    expect((await call(store, pages, "t-ana", "other-bot", "delete_page", { page_id: anaPage })).status).toBe(404);
    // nobody known: nothing listed, nothing deleted
    expect((await call(store, pages, "t-x", "team-bot", "list_pages", {}, () => undefined)).body.pages).toEqual([]);
    expect((await call(store, pages, "t-x", "team-bot", "delete_page", { page_id: anaPage }, () => undefined)).status).toBe(404);
    // this person's own, both kinds
    expect((await call(store, pages, "t-ana", "team-bot", "delete_page", { page_id: anaPage })).status).toBe(200);
    expect((await call(store, pages, "t-ana", "team-bot", "delete_page", { page_id: anaLive })).status).toBe(200);
    expect(pages.get(anaPage)).toBeNull();
    expect(store.get(anaLive)).toBeNull();
    // a one-person server: every page of the bot is that person's
    expect(((await call(store, pages, "t-ben", "team-bot", "list_pages", {}, () => null)).body.pages as unknown[])).toHaveLength(2);
  });
});
