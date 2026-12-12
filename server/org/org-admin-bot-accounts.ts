// The organization's accounts for bots in the Perspicax console
// (D-20261207-039: Models and providers > Organization; lot S1 of the plan
// "Compte d'organisation autorisé à des bots nommés"):
//
//   GET  /api/org/admin/bot-accounts                       admin
//   GET  /api/org/admin/bot-accounts/sign-ins              admin
//   POST /api/org/admin/bot-accounts                       admin, { label, driver, instanceId }
//   POST /api/org/admin/bot-accounts/{id}/test             admin
//   POST /api/org/admin/bot-accounts/{id}/remove           admin
//   POST /api/org/admin/bot-accounts/{id}/bots             admin, { botId }
//   POST /api/org/admin/bot-accounts/{id}/bots/{bot}/remove admin
//
// Naming an account names one of the console person's own sign-ins on this
// server (D-20261207-045: an account they added in Sagax, distinct from their
// personal one; no token is typed, copied or stored). It acts on the whole
// organization, so it is an administrator's; no other ceiling, card or
// switch (D-20261117-122). Naming a bot applies at once and its owner is told,
// with how to take the bot off it (D-20261207-044); taking a bot off, or
// removing the account, tells them too. Every write is one admin activity
// row. The rule a turn reads is server/org/org-bot-accounts.ts.
import { orgBotAccountDriver, type OrgBotAccountDriver } from "../../shared/org-bot-account.ts";
import { addBotToAccount, cleanAccountLabel, nameAccount, removeBotFromAccounts, type OrgBotAccount } from "./org-bot-accounts.ts";
import { badRequest, fail, objectBody, ok, onlyKeys, type ConsoleAnswer, type ConsoleContext, type ConsoleRoute } from "./org-admin-console.ts";
import type { AdminPerson } from "./org-admin-routes.ts";

/** Whether the account can serve now. `limited`: its engine refused it at
 * its usage limit, back at `until`. */
export type BotAccountState = "connected" | "signed_out" | "expired" | "holder_disabled" | "limited";

/** One sign-in of the console person on this server that can be named. */
export interface NameableSignIn {
  driver: OrgBotAccountDriver;
  /** The engine instance the sign-in belongs to (an added account has its own). */
  instanceId: string;
  /** The engine's display name. */
  engine: string;
  /** The account's address when the engine reports it, else the engine's name. */
  label: string;
  /** Added beside the provider's first account (a distinct account). */
  added: boolean;
  state: "connected" | "expired";
}

export interface BotAccountBot {
  id: string;
  name: string;
  ownerPrincipalId: string;
}

export type BotAccountNotice =
  | { kind: "bot_added"; account: OrgBotAccount; bot: BotAccountBot; adminPrincipalId: string }
  | { kind: "bot_removed"; account: OrgBotAccount; bot: BotAccountBot; adminPrincipalId: string }
  | { kind: "account_removed"; account: OrgBotAccount; bot: BotAccountBot; adminPrincipalId: string };

export interface BotAccountsDeps {
  accounts(): OrgBotAccount[];
  save(next: readonly OrgBotAccount[]): void;
  person(principalId: string): AdminPerson;
  /** The sign-ins this person keeps on this server for the engines an
   * organization can name (shared/org-bot-account.ts). */
  signIns(principalId: string): NameableSignIn[];
  state(account: OrgBotAccount): { state: BotAccountState; until?: number };
  bot(botId: string): BotAccountBot | null;
  engineName(driver: OrgBotAccountDriver): string;
  /** The bot's owner hears what an administrator did, once (never the
   * administrator about their own bot). */
  tell(notice: BotAccountNotice): void;
  now(): number;
}

const accountNotFound = (): ConsoleAnswer => fail(404, "account_not_found", "No such account.");

export function botAccountsRoutes(deps: BotAccountsDeps): ConsoleRoute[] {
  const row = (account: OrgBotAccount) => {
    const { state, until } = deps.state(account);
    return {
      id: account.id,
      label: account.label,
      provider: account.driver,
      engine: deps.engineName(account.driver),
      holder: deps.person(account.holderPrincipalId),
      instanceId: account.instanceId,
      state,
      ...(until !== undefined ? { until } : {}),
      createdAt: account.createdAt,
      bots: account.botIds.flatMap((botId) => {
        const bot = deps.bot(botId);
        return bot ? [{ id: bot.id, name: bot.name, owner: deps.person(bot.ownerPrincipalId) }] : [];
      }),
    };
  };
  const rows = () => deps.accounts().map(row);
  const accountOf = (ctx: ConsoleContext): OrgBotAccount | null => deps.accounts().find((account) => account.id === ctx.params.id) ?? null;
  const tellEach = (notices: BotAccountNotice[]) => {
    for (const notice of notices) {
      if (notice.bot.ownerPrincipalId === notice.adminPrincipalId) continue;
      try {
        deps.tell(notice);
      } catch (error) {
        console.warn(`[bot-accounts] could not tell the owner of ${notice.bot.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
  const target = (account: OrgBotAccount) => ({ kind: "engine", id: account.id, name: account.label });
  return [
    {
      method: "GET",
      path: "bot-accounts",
      min: "admin",
      handle() {
        return ok({ accounts: rows() });
      },
    },
    {
      method: "GET",
      path: "bot-accounts/sign-ins",
      min: "admin",
      handle(ctx) {
        const named = deps.accounts().filter((account) => account.holderPrincipalId === ctx.viewer.principalId);
        const signIns = deps.signIns(ctx.viewer.principalId).filter((signIn) => !named.some((account) => account.driver === signIn.driver && account.instanceId === signIn.instanceId));
        return ok({ signIns });
      },
    },
    {
      method: "POST",
      path: "bot-accounts",
      min: "admin",
      handle(ctx) {
        const body = objectBody(ctx.body);
        if (!body || onlyKeys(body, ["label", "driver", "instanceId"])) return badRequest("Send { \"label\", \"driver\", \"instanceId\" }.");
        const label = cleanAccountLabel(body.label);
        if (!label) return badRequest("Give the account a name of at most 80 characters.");
        if (typeof body.driver !== "string" || !orgBotAccountDriver(body.driver)) return fail(400, "driver_not_supported", "This engine has no sign-in an organization can name for bots.");
        if (typeof body.instanceId !== "string") return badRequest("Choose one of your sign-ins on this server.");
        const driver = body.driver;
        const instanceId = body.instanceId;
        // the console person's own sign-in, present on this server
        const signIn = deps.signIns(ctx.viewer.principalId).find((entry) => entry.driver === driver && entry.instanceId === instanceId);
        if (!signIn) return fail(400, "sign_in_not_found", "Sign in to this account in Sagax first, in Settings > Account > Connected accounts, then name it here.");
        const named = nameAccount(deps.accounts(), { label, driver, instanceId, holderPrincipalId: ctx.viewer.principalId, createdBy: ctx.viewer.principalId, at: deps.now() });
        if (!named.ok) return fail(named.status, named.code, named.message);
        deps.save(named.accounts);
        ctx.record({ category: "engine", action: "bot_accounts.name", target: target(named.account), after: { label, provider: driver } });
        return ok({ account: row(named.account), accounts: rows() }, 201);
      },
    },
    {
      method: "POST",
      path: "bot-accounts/{id}/test",
      min: "admin",
      handle(ctx) {
        const account = accountOf(ctx);
        if (!account) return accountNotFound();
        return ok({ ...deps.state(account), account: row(account) });
      },
    },
    {
      method: "POST",
      path: "bot-accounts/{id}/remove",
      min: "admin",
      handle(ctx) {
        const account = accountOf(ctx);
        if (!account) return accountNotFound();
        deps.save(deps.accounts().filter((candidate) => candidate.id !== account.id));
        ctx.record({ category: "engine", action: "bot_accounts.remove", target: target(account), before: { bots: account.botIds.length } });
        tellEach(account.botIds.flatMap((botId) => {
          const bot = deps.bot(botId);
          return bot ? [{ kind: "account_removed" as const, account, bot, adminPrincipalId: ctx.viewer.principalId }] : [];
        }));
        return ok({ ok: true, accounts: rows() });
      },
    },
    {
      method: "POST",
      path: "bot-accounts/{id}/bots",
      min: "admin",
      handle(ctx) {
        const body = objectBody(ctx.body);
        if (!body || onlyKeys(body, ["botId"]) || typeof body.botId !== "string") return badRequest("Send { \"botId\" }.");
        const account = accountOf(ctx);
        if (!account) return accountNotFound();
        const bot = deps.bot(body.botId);
        if (!bot) return fail(404, "bot_not_found", "No such bot.");
        if (account.botIds.includes(bot.id)) return ok({ account: row(account), accounts: rows() });
        const added = addBotToAccount(deps.accounts(), account.id, bot.id);
        if (!added.ok) return fail(added.status, added.code, added.message);
        deps.save(added.accounts);
        ctx.record({ category: "bot", action: "bot_accounts.bot_add", target: { kind: "bot", id: bot.id, name: bot.name }, after: { account: added.account.id, label: added.account.label, ...(added.movedFrom ? { movedFrom: added.movedFrom.id } : {}) } });
        tellEach([{ kind: "bot_added", account: added.account, bot, adminPrincipalId: ctx.viewer.principalId }]);
        return ok({ account: row(added.account), accounts: rows(), ...(added.movedFrom ? { movedFrom: added.movedFrom.id } : {}) });
      },
    },
    {
      method: "POST",
      path: "bot-accounts/{id}/bots/{bot}/remove",
      min: "admin",
      handle(ctx) {
        const account = accountOf(ctx);
        if (!account) return accountNotFound();
        const removed = removeBotFromAccounts(deps.accounts(), ctx.params.bot!, account.id);
        if (!removed.left.length) return ok({ account: row(account), accounts: rows() });
        deps.save(removed.accounts);
        const bot = deps.bot(ctx.params.bot!);
        ctx.record({ category: "bot", action: "bot_accounts.bot_remove", target: { kind: "bot", id: ctx.params.bot!, ...(bot ? { name: bot.name } : {}) }, before: { account: account.id, label: account.label } });
        if (bot) tellEach([{ kind: "bot_removed", account, bot, adminPrincipalId: ctx.viewer.principalId }]);
        const after = removed.accounts.find((candidate) => candidate.id === account.id)!;
        return ok({ account: row(after), accounts: rows() });
      },
    },
  ];
}
