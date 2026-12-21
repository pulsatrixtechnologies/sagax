// The desktop watches a lightweight projection of GET /api/bots. Only the
// existing per-bot GET sends content, after a fresh memory access check.
import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { canOnBot, type BotFacts, type Viewer } from "../auth/authz.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { briefDir, refreshOfflineBrief, watchOfflineBriefStores } from "../bots/offline-brief.ts";
import { redactSecretsInText } from "../redact.ts";
import type { BotRecord, Store } from "../store.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface BotOfflineBriefRouteDeps {
  store: Pick<Store, "bot" | "bots" | "onChange">;
  viewer: (auth: RequestAuth) => Viewer | undefined;
  facts: (bot: BotRecord) => BotFacts;
  mayEdit: (auth: RequestAuth, botId: string) => boolean;
  skills?: (botId: string) => readonly string[];
  personal?: boolean;
}

/** The signed-in person owns the bot; the offline return wiring checks this (#8605). */
export type OfflineBotOwner = (auth: RequestAuth, botId: string) => boolean;

type Wake = (id: string) => void;

function waitForBrief(res: ServerResponse, listeners: Set<Wake>, ids: Set<string>) {
  return new Promise<void>((resolve) => {
    const wake = (id: string) => { if (ids.has(id)) finish(); };
    const finish = () => {
      clearTimeout(timer);
      listeners.delete(wake);
      res.off("close", finish);
      resolve();
    };
    const timer = setTimeout(finish, 20_000);
    listeners.add(wake);
    res.once("close", finish);
  });
}

export function createBotOfflineBriefRoutes(deps: BotOfflineBriefRouteDeps): RouteHandler {
  // A local bot refresh must never overwrite a downloaded Personal file.
  const dir = deps.personal ? join(briefDir(), "local") : briefDir();
  const revisions = new Map<string, string>();
  const listeners = new Set<Wake>();
  const boot = randomUUID();
  watchOfflineBriefStores({ ...deps, dir, changed(id, hash) {
    if (hash) revisions.set(id, hash);
    else revisions.delete(id);
    for (const wake of listeners) wake(id);
  } });
  return async ({ res, path, url, method, auth, json }) => {
    if (method !== "GET") return PASS;
    const match = /^\/api\/bots\/([^/]+)\/offline-brief$/.exec(path);
    const index = path === "/api/bots" && url.searchParams.has("offlineBriefs");
    if (!match && !index) return PASS;
    const viewer = deps.viewer(auth);
    if (!viewer) return json(res, 403, { error: "Sign in first." });
    const allowed = (bot: BotRecord) => canOnBot(viewer, "bot.edit", deps.facts(bot)) && deps.mayEdit(auth, bot.id);
    const person = viewer.principalId;
    if (!match) {
      if (deps.personal) return json(res, 404, { error: "No organization." });
      const bots = deps.store.bots.filter(allowed).map(({ id, name }) => ({
        id, name: redactSecretsInText(name), revision: revisions.get(id) ?? boot,
      }));
      const cursor = briefCursor(person, bots);
      if (url.searchParams.get("offlineBriefs") === cursor) {
        await waitForBrief(res, listeners, new Set(bots.map(bot => bot.id)));
        if (!res.destroyed) return json(res, 200, { retry: true });
        return;
      }
      return json(res, 200, { person, cursor, entries: bots });
    }
    const bot = deps.store.bot(decodeURIComponent(match[1]!));
    if (!bot) return json(res, 404, { error: "Unknown bot." });
    if (!allowed(bot)) return json(res, 403, { error: "Bot access required." });
    return json(res, 200, { person, botId: bot.id, ...refreshOfflineBrief(bot, deps.skills?.(bot.id), dir) });
  };
}

function briefCursor(person: string, bots: unknown[]) {
  return createHash("sha256").update(JSON.stringify([person, bots])).digest("hex");
}
