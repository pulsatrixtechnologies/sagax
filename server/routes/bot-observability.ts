import type { RequestAuth } from "../auth/request-auth.ts";
import type { BotRecord, Store } from "../store.ts";
import { DEFAULT_OUTBOUND_POLICY } from "../../shared/outbound.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface BotObservabilityRouteDeps {
  store: Pick<Store, "bot">;
  ownerOrAdminOf: (auth: RequestAuth, bot: BotRecord) => boolean;
  computerOwner: (auth: RequestAuth) => boolean;
}

export function createBotObservabilityRoutes(deps: BotObservabilityRouteDeps): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    const { store, ownerOrAdminOf, computerOwner } = deps;

    // ── a bot's sending policy (upstream #4676: the daily count is gone,
    // nothing ever spent it, so this route reads nothing but the policy) ──
    const outbound = path.match(/^\/api\/bots\/([\w-]+)\/outbound$/);
    if (outbound && method === "GET") {
      const bot = store.bot(outbound[1]);
      if (!bot) {
        json(res, 404, { error: "no such bot" });
        return;
      }
      // #1098: a client session (a member's served app or phone) reads it
      // for a bot it owns or may edit, as it sets the policy (bots.tools).
      if (!ownerOrAdminOf(auth, bot) && !computerOwner(auth)) {
        json(res, 403, { error: "forbidden: only the bot owner or an admin can read its outbound allowance", code: "bot_outbound_owner_only" });
        return;
      }
      json(res, 200, { policy: bot.outbound ?? DEFAULT_OUTBOUND_POLICY });
      return;
    }


    return PASS;
  };
}
