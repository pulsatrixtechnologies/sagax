// Named OpenAI-compatible servers (2026-10-30, server/openai-compat-servers.ts):
// each one an engine of its own, its key write-only.
//
// POST /api/instances/openai-compat-servers           { displayName, url, key?, model? }
// PATCH /api/instances/openai-compat-servers/:id      { displayName?, url?, key? } ("" removes the key)
// PATCH /api/instances/openai-compat-servers/:id      { takeOver: true } on a solo server
// DELETE /api/instances/openai-compat-servers/:id
//
// #2054: on an organization server a member adds, edits and removes their
// own server (ownerPrincipalId). A server with no owner is org-wide: only
// an organization admin changes it. Person isolation: another member's
// server answers 404.
import { localServerAlias } from "../../shared/desktop-local-models.ts";
import type { AppConfig } from "../config.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import {
  addCompatServer,
  canManageCompatServer,
  compatServerOwner,
  editCompatServer,
  editCompatServerSchema,
  newCompatServerSchema,
  removeCompatServer,
} from "../openai-compat-servers.ts";
import { PASS, type RouteHandler } from "./table.ts";

type Instances = NonNullable<AppConfig["instances"]>;
type Keys = NonNullable<AppConfig["openaiCompatServers"]>;

export interface OpenAiCompatServerRouteDeps {
  /** May this caller use the route at all (false on a hosted-models home). */
  allowed(auth: RequestAuth): boolean;
  /** Organization admin, or solo: may change org-wide (unowned) servers. */
  isAdmin(auth: RequestAuth): boolean;
  /** Caller's principal id (lowercased), or null when unsigned. */
  principalId(auth: RequestAuth): string | null;
  /** The provider instances as they would be saved now. */
  instances(): Instances;
  /** The saved keys of the named servers. */
  keys(): AppConfig["openaiCompatServers"];
  /** Saves the keys, then the instance map, and applies the one instance. */
  persist(instanceId: string, instances: Instances, keys: Keys): Promise<void>;
  takeOver?(auth: RequestAuth, url: string, name: string, key: string | undefined, persist: (host: string) => Promise<void>): Promise<unknown>;
  /** A bot, a thread, the default model or a turn uses this engine. */
  inUse(instanceId: string): boolean;
  /** Every provider instance, as GET /api/instances describes them for this caller. */
  describe(auth: RequestAuth): Promise<unknown>;
  /** Runs `work` while no other provider-settings change runs; null when one already is. */
  exclusive<T>(work: () => Promise<T>): Promise<T> | null;
}

const PATH = /^\/api\/instances\/openai-compat-servers(?:\/([\w.-]+))?$/;

/** Refuse a change this caller may not make. Null when they may. */
function refuseManage(
  deps: OpenAiCompatServerRouteDeps,
  auth: RequestAuth,
  instanceId: string | undefined,
): { status: number; body: Record<string, unknown> } | null {
  const admin = deps.isAdmin(auth);
  const principalId = deps.principalId(auth);
  if (instanceId === undefined) {
    if (canManageCompatServer({ admin, principalId, owner: undefined })) return null;
    return { status: 403, body: { error: "Sign in to add a model server.", code: "sign_in_required" } };
  }
  const entry = deps.instances()[instanceId];
  if (!entry) return null; // edit/remove answer 404 themselves
  if (localServerAlias(entry.config)) return { status: 404, body: { error: "unknown server" } };
  const owner = compatServerOwner(deps.keys(), instanceId);
  if (canManageCompatServer({ admin, principalId, owner })) return null;
  if (owner && owner !== principalId) return { status: 404, body: { error: "unknown server" } };
  return {
    status: 403,
    body: {
      error: "Only an organization admin can change a shared model server.",
      code: "admin_only_field",
      field: "openaiCompatServers",
    },
  };
}

export function createOpenAiCompatServerRoutes(deps: OpenAiCompatServerRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const match = PATH.exec(path);
    if (!match || (method !== "POST" && method !== "PATCH" && method !== "DELETE")) return PASS;
    if (method !== "DELETE" && !String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    if (!deps.allowed(auth)) {
      return json(res, 403, { error: "Only an organization admin can change an address the server connects to.", code: "admin_only_field", field: "openaiCompatServers" });
    }
    const targetId = match[1];
    if ((method === "POST") !== (targetId === undefined)) return json(res, 404, { error: "not found" });
    const refused = refuseManage(deps, auth, targetId);
    if (refused) return json(res, refused.status, refused.body);
    const body = method === "DELETE" ? undefined : await readBody(req, 8192);
    const answered = deps.exclusive(async () => {
      const again = refuseManage(deps, auth, targetId);
      if (again) return json(res, again.status, again.body);
      if (method === "PATCH" && targetId && deps.takeOver && body && typeof body === "object"
        && "takeOver" in body && body.takeOver === true && Object.keys(body).length === 1) {
        const instances = deps.instances();
        const keys = deps.keys() ?? {};
        const removed = removeCompatServer(instances, keys, targetId);
        const row = instances[targetId];
        if (!removed || !row) return json(res, 404, { error: "unknown server" });
        const url = (row.config as { url?: string } | undefined)?.url;
        if (!url) return json(res, 400, { error: "Invalid server address" });
        const value = await deps.takeOver(auth, url, row.displayName || targetId, keys[targetId]?.key, async (localEndpoint) => {
          // Retain the instance id only for existing selections. Its credential
          // now comes from the endpoint, even after a key change or restart.
          if (deps.inUse(targetId)) {
            removed.instances[targetId] = { ...row, config: { ...row.config as Record<string, unknown>, localEndpoint } };
          }
          try { await deps.persist(targetId, removed.instances, removed.keys); }
          catch (error) {
            await deps.persist(targetId, instances, keys);
            throw error;
          }
        });
        return value ? json(res, 200, value) : json(res, 400, { error: "Could not move this server." });
      }
      let next: { instanceId: string; instances: Instances; keys: Keys } | null;
      if (method === "POST") {
        const parsed = newCompatServerSchema.safeParse(body);
        if (!parsed.success) return json(res, 400, { error: "Name the server (up to 80 characters) and give its address: https, or http on this machine or a private network." });
        // Admin creates org-wide (no owner). A member stamps themselves.
        const owner = deps.isAdmin(auth) ? null : deps.principalId(auth);
        next = addCompatServer(deps.instances(), deps.keys(), parsed.data, undefined, owner);
      } else if (method === "PATCH") {
        const parsed = editCompatServerSchema.safeParse(body);
        if (!parsed.success) return json(res, 400, { error: "Send a new name, address or key." });
        const edited = editCompatServer(deps.instances(), deps.keys(), targetId!, parsed.data);
        next = edited && { instanceId: targetId!, ...edited };
      } else {
        const removed = removeCompatServer(deps.instances(), deps.keys(), targetId!);
        if (removed && deps.inUse(targetId!)) {
          return json(res, 409, { error: "Choose another model for the bots and default model using this server before removing it." });
        }
        next = removed && { instanceId: targetId!, ...removed };
      }
      if (!next) return json(res, 404, { error: "unknown server" });
      await deps.persist(next.instanceId, next.instances, next.keys);
      return json(res, method === "POST" ? 201 : 200, { instanceId: next.instanceId, instances: await deps.describe(auth) });
    });
    if (!answered) return json(res, 409, { error: "provider settings are already being updated" });
    return answered;
  };
}
