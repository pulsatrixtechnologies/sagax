// A bot's organization accounts, for its owner (D-20261207-044): an
// administrator named the bot on an account of the organization for its
// routines (server/org/org-admin-bot-accounts.ts), it applied at once, and
// the owner can see it and take their bot off it, without an admin.
//
//   GET   /api/bots/:id/org-accounts            -> { accounts: [{ id, label, provider, engine }] }
//   PATCH /api/bots/:id/org-accounts { leave }  -> same, after
//         leave: an account id, or "all"
//
// Who: the bot's owner or an admin (`mayManage`). Taking the bot off an
// account is one admin activity row. Member scope: request-auth.ts
// CLIENT_ALLOW lists the path; the handler decides.
import type { IncomingMessage } from "node:http";
import { z } from "zod";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { OrgBotAccountDriver } from "../../shared/org-bot-account.ts";
import { removeBotFromAccounts, type OrgBotAccount } from "../org/org-bot-accounts.ts";
import { PASS, type RouteHandler } from "./table.ts";

const PATH = /^\/api\/bots\/([\w-]+)\/org-accounts$/;

const body = z.object({ leave: z.string().trim().min(1).max(80).regex(/^(?:all|oba_[\w-]+)$/) }).strict();

export interface BotOrgAccountsRouteDeps {
  /** Organization server only. */
  organization(): boolean;
  bot(id: string): { id: string; name?: string } | null | undefined;
  /** The bot's owner or an admin. */
  mayManage(auth: RequestAuth, botId: string): boolean;
  accounts(): OrgBotAccount[];
  save(next: readonly OrgBotAccount[]): void;
  engineName(driver: OrgBotAccountDriver): string;
  audit(auth: RequestAuth, req: IncomingMessage, detail: { bot: { id: string; name?: string }; left: Array<{ id: string; label: string }> }): void;
}

export function createBotOrgAccountsRoutes(deps: BotOrgAccountsRouteDeps): RouteHandler {
  const listFor = (botId: string) => deps.accounts()
    .filter((account) => account.botIds.includes(botId))
    .map((account) => ({ id: account.id, label: account.label, provider: account.driver, engine: deps.engineName(account.driver) }));
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const match = PATH.exec(path);
    if (!match) return PASS;
    res.setHeader("cache-control", "no-store");
    if (method !== "GET" && method !== "PATCH") return json(res, 405, { error: "GET or PATCH" });
    if (!deps.organization()) return json(res, 404, { error: "organization accounts for bots are an organization server setting" });
    if (auth.kind === "loopback" && auth.trust === "service") return json(res, 403, { error: "forbidden" });
    const bot = deps.bot(match[1]!);
    if (!bot) return json(res, 404, { error: "no such bot" });
    if (!deps.mayManage(auth, bot.id)) return json(res, 403, { error: "forbidden: only the bot's owner or an admin", code: "bot_org_accounts_owner_only" });
    if (method === "GET") return json(res, 200, { accounts: listFor(bot.id) });
    const parsed = body.safeParse(await readBody(req));
    if (!parsed.success) return json(res, 400, { error: "send { leave: an account id or \"all\" }" });
    const removed = removeBotFromAccounts(deps.accounts(), bot.id, parsed.data.leave === "all" ? null : parsed.data.leave);
    if (removed.left.length) {
      deps.save(removed.accounts);
      deps.audit(auth, req, { bot: { id: bot.id, ...(bot.name ? { name: bot.name } : {}) }, left: removed.left.map((account) => ({ id: account.id, label: account.label })) });
    }
    return json(res, 200, { accounts: listFor(bot.id) });
  };
}
