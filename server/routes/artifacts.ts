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
// The bot is always the capability's, never the body's. In a confined turn (a
// run an email or a phone message woke), what a page refreshes itself with and
// a page's deletion wait for the person's yes on a card
// (server/approvals/confined-writes.ts); the page's document does not.
import { z } from "zod";

import { placeArtifactChatCard, type ArtifactChatCardStore } from "../artifacts/artifact-chat-card.ts";
import type { ArtifactStore } from "../artifacts/artifacts.ts";
import type { ConfinedWrites } from "../approvals/confined-writes.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { ArtifactStill } from "../artifacts/artifact-thumbnail.ts";
import { isArtifactId, parseArtifactFields, sortArtifacts, summarizeArtifact, type Artifact } from "../../shared/artifacts.ts";
import type { InternalRouteHandler } from "./internal-route.ts";
import { previewLook, type PreviewLook } from "./published-page-preview-look.ts";
import { botPages, botReachesPage, deleteBotPage, type BotPageRegistry, type PageReach } from "./page-list-tools.ts";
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
      // answered and audited once the page is really gone: a delete that
      // had to settle a writing session first is awaited, one that was
      // stopped answers why, and one that failed throws like any failed write
      const removed = await store.remove(artifact.id);
      if (typeof removed === "object") return json(res, removed.status, { error: removed.error });
      if (!removed) return json(res, 404, { error: "no such artifact" });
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
  /** What a confined turn sets a page to refresh itself with, and the page it deletes, wait for the person's yes. */
  confinedWrites?: Pick<ConfinedWrites, "carries" | "waits" | "ask">;
}): InternalRouteHandler {
  type Answer = { status: number; body: Record<string, unknown> };
  type Reach = PageReach;
  const reaches = (artifact: Artifact, reach: Reach) => botReachesPage({ botId: artifact.botId, ...(artifact.ownerPrincipalId ? { ownerId: artifact.ownerPrincipalId } : {}) }, reach);
  const removes = async (reach: Reach, id: string): Promise<Answer> => {
    const removed = await deleteBotPage(deps.pages, deps.artifacts(), reach, id);
    if (typeof removed === "object") return { status: removed.status, body: { error: removed.error } };
    return removed ? { status: 200, body: { ok: true } } : { status: 404, body: { error: "No page with that id for this bot and this person. list_pages gives their ids." } };
  };
  const saves = (botId: string, threadId: string, args: Record<string, unknown>, owner: string | undefined): Answer => {
    const result = deps.artifacts().create(botId, threadId, args, owner);
    if (!result.ok) return { status: result.status, body: { error: result.error } };
    if (deps.chat) placeArtifactChatCard(deps.chat, threadId, result.artifact, true);
    return { status: 201, body: { artifact: forBot(result.artifact) } };
  };
  const updates = (reach: Reach, threadId: string, id: string, fields: Record<string, unknown>): Answer => {
    // Match the bot and person reach used by list_pages and delete_page.
    const current = deps.artifacts().get(id);
    if (current && !reaches(current, reach)) return { status: 404, body: { error: "No page with that id for this bot and this person." } };
    const result = deps.artifacts().update(reach.botId, id, fields);
    if (!result.ok) return { status: result.status, body: { error: result.error } };
    if (deps.chat) placeArtifactChatCard(deps.chat, threadId, result.artifact, false);
    return { status: 200, body: { artifact: forBot(result.artifact) } };
  };
  const carried = async (answer: Answer | Promise<Answer>) => {
    const { status, body } = await answer;
    return status < 400 ? { ok: true as const } : { ok: false as const, status, error: String(body.error ?? "Nothing was changed.") };
  };
  // null in what is kept: a one-person server; absent: nobody
  const reachOf = (payload: Record<string, unknown>): Reach => ({ botId: String(payload.botId), person: "person" in payload ? payload.person as string | null : undefined });
  deps.confinedWrites?.carries("page-delete", { yes: (payload) => carried(removes(reachOf(payload), String(payload.id))) });
  deps.confinedWrites?.carries("page-source", {
    yes: (payload) => {
      const args = payload.args as Record<string, unknown>;
      const threadId = String(payload.threadId);
      return carried(payload.id === undefined ? saves(String(payload.botId), threadId, args, typeof payload.owner === "string" ? payload.owner : undefined) : updates(reachOf(payload), threadId, String(payload.id), args));
    },
  });
  /** One line for what a page refreshes itself with: its tool or its command, and how often. */
  const runsAgain = (source: unknown, intervalSeconds: unknown) => [source ? JSON.stringify(source) : "", typeof intervalSeconds === "number" ? `${intervalSeconds} s` : ""].filter(Boolean).join(" · ");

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
    const from = { botId, threadId: capability.threadId };
    const waits = deps.confinedWrites?.waits(capability.threadId) === true;
    const kept = { botId, threadId: capability.threadId, ...(reach.person !== undefined ? { person: reach.person } : {}) };
    // M-20261210-003: the bot's pages for this conversation's person, never
    // another person's, whichever way they were made; list_artifacts and
    // delete_artifact are the same calls under their old names
    if (tool === "list_pages" || tool === "list_artifacts" || tool === "delete_page" || tool === "delete_artifact") {
      if (tool === "list_pages" || tool === "list_artifacts") return json(res, 200, { pages: botPages(deps.pages, store, reach) });
      const id = typeof args.page_id === "string" ? args.page_id.trim() : typeof args.artifact_id === "string" ? args.artifact_id.trim() : "";
      const page = waits ? botPages(deps.pages, store, reach).find((one) => one.id === id) : undefined;
      if (page) {
        const asked = deps.confinedWrites!.ask(from, { kind: "page-delete", payload: { ...kept, id }, text: String(page.title ?? id), input: { page_id: id, title: page.title }, exact: { id } });
        if (asked) return json(res, asked.status, asked.body);
      }
      const removed = await removes(reach, id);
      return json(res, removed.status, removed.body);
    }
    // what the page refreshes itself with, set here: the rest of the call waits with it. What no yes could save (an
    // interval with nothing to run, a field that does not read) is refused below as in any turn.
    const fields = waits ? parseArtifactFields(args, tool === "save_artifact") : null;
    const again = fields?.ok && (fields.value.source || fields.value.intervalSeconds) ? fields.value : null;
    if (tool === "save_artifact") {
      const owner = deps.speaker?.(capability.threadId);
      if (again?.source) {
        const asked = deps.confinedWrites!.ask(from, {
          kind: "page-source", payload: { ...kept, args, ...(owner ? { owner } : {}) }, text: `${again.title}: ${runsAgain(again.source, again.intervalSeconds)}`,
          input: { title: again.title, ...(again.source ? { source: again.source } : {}), ...(again.intervalSeconds ? { interval_seconds: again.intervalSeconds } : {}) }, exact: { tool, args },
        });
        if (asked) return json(res, asked.status, asked.body);
      }
      const saved = saves(botId, capability.threadId, args, owner);
      return json(res, saved.status, saved.body);
    }
    const id = typeof args.artifact_id === "string" ? args.artifact_id.trim() : "";
    if (!isArtifactId(id)) return json(res, 400, { error: "page_id: the id of a page that refreshes itself, as list_pages gives it." });
    const { artifact_id: _id, ...changes } = args;
    const current = again ? store.get(id) : null;
    const runs = again && current && again.source !== null ? again.source ?? current.source : undefined;
    if (again && current && runs && current.botId === botId && reaches(current, reach)) {
      const asked = deps.confinedWrites!.ask(from, {
        kind: "page-source", payload: { ...kept, id, args: changes }, text: `${again.title ?? current.title}: ${runsAgain(runs, again.intervalSeconds ?? current.intervalSeconds)}`,
        input: { page_id: id, title: again.title ?? current.title, ...(again.source && { source: again.source }), ...(again.intervalSeconds && { interval_seconds: again.intervalSeconds }) },
        effective: { ...(!again.source && { source: runs }), ...(!again.intervalSeconds && { interval_seconds: current.intervalSeconds }) },
        exact: { tool, id, args: changes },
      });
      if (asked) return json(res, asked.status, asked.body);
    }
    const updated = updates(reach, capability.threadId, id, changes);
    return json(res, updated.status, updated.body);
  };
}
