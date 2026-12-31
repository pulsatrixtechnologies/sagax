import type { ExtrasContext } from "./published-page-extras.ts";
import type { PublishedPageRouteDeps } from "./published-page-types.ts";
import { PASS } from "./table.ts";

export async function handlePageSync(deps: PublishedPageRouteDeps, ctx: ExtrasContext, path: string): Promise<typeof PASS | void> {
  const { req, res, method, auth, json, readBody } = ctx;
  const syncRoute = /^\/api\/pages\/sync(?:\/([A-Za-z0-9_-]+)(\/resolve)?)?$/.exec(path);
  const sync = deps.sync;
  if (!syncRoute || !sync) return PASS;
  const owner = deps.owner(auth)?.trim().toLowerCase();
  if (!owner && deps.pages.organizationServer()) return json(res, 403, { code: "person_only", error: "Sign in to manage pages." });
  const person = owner || "local";
  const [, id, resolve] = syncRoute;
  const status = async () => json(res, 200, await sync.screen(person));
  const invalid = () => json(res, 400, { code: "bad_request", error: "Invalid sync settings." });
  if (!id && method === "GET") return status();
  if (id === "retry" && !resolve && method === "POST") {
    return await sync.retry(person) ? status() : json(res, 429, { code: "retry_busy", error: "Try again in a few seconds." });
  }
  if (id && !resolve && method === "POST" && id === "all") {
    sync.settings.selectAll(person, sync.owned(person).map(page => page.id));
    return status();
  }
  if (id && !sync.owned(person).some(page => page.id === id)) return json(res, 404, { code: "not_found", error: "This page does not exist." });
  const body = await readBody(req) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
  if (!id && method === "PUT") {
    if (body.repository !== null && typeof body.repository !== "string") return invalid();
    const result = sync.settings.setRepository(person, body.repository);
    return result.ok ? status() : json(res, result.status, result);
  }
  if (id && !resolve && method === "PATCH") {
    if (!("synced" in body || "includeRecords" in body)) return invalid();
    const result = sync.settings.setPageChoice(person, id, body);
    return result.ok ? status() : json(res, result.status, result);
  }
  if (id && resolve && method === "POST") {
    if (typeof body.revision !== "string" || typeof body.path !== "string" || (body.side !== "local" && body.side !== "remote")) return invalid();
    const ok = await sync.run(person, { pageId: id, revision: body.revision, path: body.path, side: body.side });
    return ok ? status() : json(res, 409, { code: "sync_failed", error: "Refresh the page sync status." });
  }
  return invalid();
}
