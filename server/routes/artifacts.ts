// Artifacts over HTTP (docs/superpowers/specs/2026-10-16-artifacts-design.md).
//
// The person's routes (member scope, request-auth.ts CLIENT_ALLOW):
//   GET    /api/artifacts                       { artifacts: summary[] } every bot this viewer sees
//   GET    /api/bots/:id/artifacts              { artifacts: summary[] }
//   GET    /api/bots/:id/artifacts/:aid         { artifact }  with its document and last data
//   GET    ...?versions=1                       also { versions } of earlier documents
//   POST   /api/bots/:id/artifacts/:aid         { restoreRev } puts that document back
//   PATCH  /api/bots/:id/artifacts/:aid         { favorite?, popped? }  nothing else
//   DELETE /api/bots/:id/artifacts/:aid
//   POST   /api/bots/:id/artifacts/:aid/refresh run its source now (page-source-refresh.ts)
//   GET    /api/bots/:id/artifacts/:aid/thumbnail a still of it, for its card in My apps
//          (artifact-thumbnail.ts; ?theme=&skin= as a page's preview takes them)
//   POST   /api/artifacts/watch                 { ids } these are on screen (page-source-refresh.ts)
//
// The bot's tools (server/drivers/agents-call-artifacts.ts), behind the
// per-turn capability, so in INTERNAL_ROUTES:
//   POST   /api/internal/artifacts              { tool, args }
//          save_artifact, update_artifact (a page that refreshes itself),
//          list_pages, delete_page (page-list-tools.ts: this person's only)
// The bot is always the capability's, never the body's.
import { z } from "zod";

import { placeArtifactChatCard, type ArtifactChatCardStore } from "../artifacts/artifact-chat-card.ts";
import type { ArtifactStore } from "../artifacts/artifacts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { ArtifactStill } from "../artifacts/artifact-thumbnail.ts";
import { isArtifactId, sortArtifacts, summarizeArtifact, type Artifact } from "../../shared/artifacts.ts";
import type { InternalRouteHandler } from "./internal-route.ts";
import { previewLook, type PreviewLook } from "./published-page-preview-look.ts";
import { botPages, botReachesPage, deleteBotPage, type BotPageRegistry } from "./page-list-tools.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface ArtifactRouteDeps {
  artifacts: () => ArtifactStore;
  /** The bot exists and this viewer may use it. */
  mayUseBot(auth: RequestAuth, botId: string): boolean;
  /** This viewer may see this artifact (on a shared server: the person who
   * asked for it, or an admin). */
  mayView(auth: RequestAuth, artifact: Artifact): boolean;
  /** Run the source now; absent until the refresher is wired. */
  refreshNow?(artifact: Artifact, auth: RequestAuth): Promise<Artifact | null>;
  /** The viewer has these artifacts on screen (refresh while visible). */
  watch?(ids: readonly string[], auth: RequestAuth): void;
  /** The person's own changes, for the admin activity log. */
  audit?(auth: RequestAuth, action: "artifact.delete" | "artifact.flags", artifact: Artifact): void;
  /** A still of the artifact as it is now; absent where nothing draws one. */
  thumbnail?(artifact: Artifact, look: PreviewLook): Promise<ArtifactStill | null>;
  /** The Page registry: a Page behind an artifact id is deleted in order
   * (settle, then remove), as delete_page does. Absent: today's path. */
  pages?: Pick<BotPageRegistry, "list" | "settle" | "drop" | "remove">;
}

/** The one verdict of every artifact read, list, catalogue and still
 * included: this viewer may use its bot and may see it. */
export function artifactVisible(deps: Pick<ArtifactRouteDeps, "mayUseBot" | "mayView">, auth: RequestAuth, artifact: Artifact): boolean {
  return deps.mayUseBot(auth, artifact.botId) && deps.mayView(auth, artifact);
}

const ONE = /^\/api\/bots\/([\w-]+)\/artifacts(?:\/([\w-]+)(\/refresh|\/thumbnail)?)?$/;
const flagsBody = z.object({ favorite: z.boolean().optional(), popped: z.boolean().optional() }).strict();
const watchBody = z.object({ ids: z.array(z.string().max(80)).max(100) }).strict();

export function createArtifactRoutes(deps: ArtifactRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path === "/api/artifacts") {
      if (method !== "GET") return json(res, 405, { error: "GET only" });
      res.setHeader("cache-control", "private, no-store");
      const shown = deps.artifacts().all().filter((artifact) => artifactVisible(deps, auth, artifact));
      return json(res, 200, { artifacts: sortArtifacts(shown.map(summarizeArtifact)) });
    }
    if (path === "/api/artifacts/watch") {
      if (method !== "POST") return json(res, 405, { error: "POST only" });
      const parsed = watchBody.safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "send { ids }" });
      const store = deps.artifacts();
      const ids = parsed.data.ids.filter((id) => {
        const artifact = isArtifactId(id) ? store.get(id) : null;
        return Boolean(artifact && artifactVisible(deps, auth, artifact));
      });
      deps.watch?.(ids, auth);
      return json(res, 200, { ok: true, watching: ids.length });
    }
    const m = ONE.exec(path);
    if (!m) return PASS;
    const [, botId, artifactId, tail] = m;
    const refresh = tail === "/refresh";
    if (!deps.mayUseBot(auth, botId!)) return json(res, 404, { error: "no such bot" });
    res.setHeader("cache-control", "private, no-store");
    const store = deps.artifacts();
    if (!artifactId) {
      if (method !== "GET") return json(res, 405, { error: "GET only" });
      const shown = store.list(botId!).filter((artifact) => deps.mayView(auth, artifact));
      return json(res, 200, { artifacts: sortArtifacts(shown.map(summarizeArtifact)) });
    }
    const artifact = isArtifactId(artifactId) ? store.get(artifactId) : null;
    if (!artifact || artifact.botId !== botId || !deps.mayView(auth, artifact)) return json(res, 404, { error: "no such artifact" });
    if (tail === "/thumbnail") {
      if (method !== "GET") return json(res, 405, { error: "GET only" });
      const still = await deps.thumbnail?.(artifact, previewLook(req)).catch(() => null);
      // drawing takes a moment: the same verdict again on what is there now
      const now = store.get(artifact.id);
      if (!still || !now || now.botId !== botId || !artifactVisible(deps, auth, now)) return json(res, 404, { error: "no such artifact" });
      // every revalidation comes back through the checks above, a kept still included
      res.setHeader("cache-control", "private, no-cache");
      res.setHeader("cross-origin-resource-policy", "same-origin");
      res.setHeader("etag", still.etag);
      if (req.headers["if-none-match"] === still.etag) { res.writeHead(304).end(); return; }
      res.writeHead(200, { "content-type": "image/jpeg", "content-length": still.image.byteLength });
      res.end(still.image);
      return;
    }
    if (refresh) {
      if (method !== "POST") return json(res, 405, { error: "POST only" });
      if (!deps.refreshNow) return json(res, 409, { error: "This page has no refresh." });
      if (!artifact.source) return json(res, 409, { error: "This page has no source to refresh. Ask the bot to add one." });
      const next = await deps.refreshNow(artifact, auth);
      return json(res, 200, { artifact: next ?? artifact });
    }
    if (method === "GET") {
      const versions = url.searchParams.get("versions") === "1" ? store.versions(artifact.id) : undefined;
      return json(res, 200, versions ? { artifact, versions } : { artifact });
    }
    if (method === "POST") {
      const parsed = z.object({ restoreRev: z.number().int() }).strict().safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Send { restoreRev } to put that version back." });
      const result = store.restore(botId!, artifact.id, parsed.data.restoreRev);
      if (!result.ok) return json(res, result.status, { error: result.error });
      return json(res, 200, { artifact: result.artifact });
    }
    if (method === "PATCH") {
      const parsed = flagsBody.safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Only favorite and popped can be changed here. Ask the bot for anything else." });
      const result = store.setFlags(artifact.id, parsed.data);
      if (!result.ok) return json(res, result.status, { error: result.error });
      deps.audit?.(auth, "artifact.flags", result.artifact);
      return json(res, 200, { artifact: summarizeArtifact(result.artifact) });
    }
    if (method === "DELETE") {
      // a Page of the registry goes through its own ordered delete (settle,
      // then remove), as the bot's delete_page does; a plain artifact is
      // removed as it was
      const registry = deps.pages;
      const registryPage = registry && registry.list(undefined).find((entry) => entry.id === artifact.id);
      if (registry && registryPage) {
        // the registry always answers settle; drop when it has it
        const settled = registry.settle(registryPage.id, registryPage.ownerId).catch(() => undefined);
        const dropped = registry.drop ? registry.drop(registryPage.id, registryPage.ownerId) : settled.then(() => registry.remove(registryPage.id));
        await dropped.catch(() => registry.remove(registryPage.id));
      } else {
        store.remove(artifact.id);
      }
      deps.audit?.(auth, "artifact.delete", artifact);
      return json(res, 200, { ok: true });
    }
    return json(res, 405, { error: "method not allowed" });
  };
}

const internalBody = z.object({
  tool: z.enum(["save_artifact", "update_artifact", "list_artifacts", "delete_artifact", "list_pages", "delete_page"]),
  args: z.record(z.string(), z.unknown()).default({}),
}).strict();

/** What a bot sees of its artifacts: every setting, never the document. */
function forBot(artifact: Artifact) {
  return {
    id: artifact.id,
    title: artifact.title,
    ...(artifact.source ? { source: artifact.source } : {}),
    ...(artifact.intervalSeconds ? { interval_seconds: artifact.intervalSeconds } : {}),
    favorite: artifact.favorite,
    popped: artifact.popped,
    ...(artifact.bounds ? { bounds: artifact.bounds } : {}),
    refresh: artifact.refresh,
    updated_at: new Date(artifact.updatedAt).toISOString(),
  };
}

export function createArtifactInternalRoutes(deps: {
  artifacts: () => ArtifactStore;
  /** The conversation belongs to this bot (connectorThread in index.ts). */
  ownsThread(botId: string, threadId: string): boolean;
  /** Who is speaking in this conversation: the artifact's owner on a shared server. */
  speaker?(threadId: string): string | undefined;
  /** Place or patch the chat card after save_artifact / update_artifact. */
  chat?: ArtifactChatCardStore;
  /** The page registry, for list_pages and delete_page (page-list-tools.ts). */
  pages?: BotPageRegistry;
  /** Whose pages this conversation reaches: its person; null on a one-person
   * server (every page of the bot is that person's); undefined: nobody. */
  person?(botId: string, threadId: string): string | null | undefined;
}): InternalRouteHandler {
  return async ({ res, path, method, json, capability, readBody }) => {
    if (path !== "/api/internal/artifacts") return PASS;
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    if (!deps.ownsThread(capability.botId, capability.threadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const parsed = internalBody.safeParse(await readBody());
    if (!parsed.success) return json(res, 400, { error: "Send { tool, args }." });
    const { tool, args } = parsed.data;
    const store = deps.artifacts();
    const botId = capability.botId;
    const reach = { botId, person: deps.person ? deps.person(botId, capability.threadId) : deps.speaker?.(capability.threadId) };
    // M-20261210-003: the bot's pages for this conversation's person, never
    // another person's, whichever way they were made; list_artifacts and
    // delete_artifact are the same calls under their old names
    if (tool === "list_pages" || tool === "list_artifacts" || tool === "delete_page" || tool === "delete_artifact") {
      if (tool === "list_pages" || tool === "list_artifacts") return json(res, 200, { pages: botPages(deps.pages, store, reach) });
      const id = typeof args.page_id === "string" ? args.page_id.trim() : typeof args.artifact_id === "string" ? args.artifact_id.trim() : "";
      return await deleteBotPage(deps.pages, store, reach, id) ? json(res, 200, { ok: true }) : json(res, 404, { error: "No page with that id for this bot and this person. list_pages gives their ids." });
    }
    if (tool === "save_artifact") {
      const owner = deps.speaker?.(capability.threadId);
      const result = store.create(botId, capability.threadId, args, owner);
      if (!result.ok) return json(res, result.status, { error: result.error });
      if (deps.chat) placeArtifactChatCard(deps.chat, capability.threadId, result.artifact, true);
      return json(res, 201, { artifact: forBot(result.artifact) });
    }
    const id = typeof args.artifact_id === "string" ? args.artifact_id.trim() : "";
    if (!isArtifactId(id)) return json(res, 400, { error: "page_id: the id of a page that refreshes itself, as list_pages gives it." });
    // Match the bot and person reach used by list_pages and delete_page.
    const current = store.get(id);
    if (current && !botReachesPage({ botId: current.botId, ...(current.ownerPrincipalId ? { ownerId: current.ownerPrincipalId } : {}) }, reach)) {
      return json(res, 404, { error: "No page with that id for this bot and this person." });
    }
    const { artifact_id: _id, ...fields } = args;
    const result = store.update(botId, id, fields);
    if (!result.ok) return json(res, result.status, { error: result.error });
    if (deps.chat) placeArtifactChatCard(deps.chat, capability.threadId, result.artifact, false);
    return json(res, 200, { artifact: forBot(result.artifact) });
  };
}
