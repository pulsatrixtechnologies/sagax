// @ts-nocheck
/** The organization's accounts for bots on this server (D-20261207-039),
 * wired to the host: what a turn of a bot reads (orgEngineInput), the
 * console routes and the bot owner's route, the notices to a bot's owner
 * (D-20261207-044) and to the account's holder when a routine waits for it
 * (D-20261207-043), and the reconnect that resumes those routines. The rule
 * and the record: server/org/org-bot-accounts.ts. */
import { separateAccountInstance } from "../../shared/added-account.ts";
import { ORG_BOT_ACCOUNT_DRIVERS } from "../../shared/org-bot-account.ts";
import { activeEngineRefusal } from "../engines/engine-refusals.ts";
import { botAccountsRoutes } from "../org/org-admin-bot-accounts.ts";
import { orgBotAccountStore } from "../org/org-bot-account-store.ts";
import { botsPaidByHolder, forgetBots } from "../org/org-bot-accounts.ts";
import { createBotOrgAccountsRoutes } from "../routes/bot-org-accounts.ts";
export type Host = Record<string, any>;

const storeOf = (host: Host) => orgBotAccountStore(host.DATA_DIR);

/** What orgEngineInput adds for one bot: the accounts it is named on and
 * the engine it runs on, or nothing (most bots, and every solo server). */
export function orgBotAccountsInput(host: Host, bot: { id: string; modelSelection?: { instanceId?: string } }): { orgBotAccounts?: { grants: unknown[]; homeDriver?: string } } {
  if (host.IDENTITY.kind !== "perspicax") return {};
  const grants = storeOf(host).grantsFor(bot.id);
  if (!grants.length) return {};
  const homeDriver = host.registry.get(bot.modelSelection?.instanceId)?.driverKind;
  return { orgBotAccounts: { grants, ...(homeDriver ? { homeDriver } : {}) } };
}

/** The bots a person's sign-ins pay routines for: their reconnect resumes
 * the runs of those bots waiting on it, as it resumes their own. */
export function orgBotAccountHolderBots(dataDir: string, principalId: string): string[] {
  return botsPaidByHolder(orgBotAccountStore(dataDir).list(), principalId);
}

const ORG_REFUSAL_SLOT = "primary";

function engineNameOf(host: Host, driver: string): string {
  const instance = host.registry.instances().find((entry) => entry.driverKind === driver);
  return instance ? host.engineDisplayName(instance) : host.driverDisplayName(driver);
}

/** The first account's engine instance of a driver (its folder is the
 * person's first sign-in), else the driver's name. */
function firstInstanceOf(host: Host, driver: string): string {
  return host.registry.instances().find((entry) => entry.driverKind === driver && !separateAccountInstance(entry.instanceId) && host.registry.access?.(entry.instanceId) !== "api")?.instanceId ?? driver;
}

/** Whether an account can serve now, and until when it is at its limit. */
function accountState(host: Host, account): { state: string; until?: number } {
  const holder = host.principals.byId(account.holderPrincipalId);
  if (!holder || holder.disabledAt !== undefined) return { state: "holder_disabled" };
  const logins = host.engineLogins;
  if (!logins?.signedIn(account.holderPrincipalId, account.driver, ORG_REFUSAL_SLOT, account.instanceId)) return { state: "signed_out" };
  if (logins.expired(account.holderPrincipalId, account.driver, ORG_REFUSAL_SLOT, account.instanceId)) return { state: "expired" };
  const now = Date.now();
  const label = host.refusalAccount("org-account", undefined, ORG_REFUSAL_SLOT);
  for (const instance of host.registry.instances()) {
    if (instance.driverKind !== account.driver) continue;
    const refusal = activeEngineRefusal(instance.instanceId, label, now);
    if (refusal && refusal.cause !== "signed_out") return { state: "limited", ...(refusal.resetsAt ? { until: refusal.resetsAt } : {}) };
  }
  return { state: "connected" };
}

/** The sign-ins a person keeps here that an organization can name. */
function signInsOf(host: Host, principalId: string) {
  const logins = host.engineLogins;
  if (!logins) return [];
  const out = [];
  for (const driver of ORG_BOT_ACCOUNT_DRIVERS) {
    for (const added of logins.accountInstances(principalId, driver)) {
      if (!logins.signedIn(principalId, driver, ORG_REFUSAL_SLOT, added)) continue;
      const instanceId = added ?? firstInstanceOf(host, driver);
      const instance = host.registry.get(instanceId);
      const engine = instance ? host.engineDisplayName(instance) : host.driverDisplayName(driver);
      const email = driver === "grokAgent" ? logins.grokAccountIdentity?.(principalId, ORG_REFUSAL_SLOT, added)?.email : undefined;
      out.push({
        driver, instanceId, engine,
        label: host.accountNames?.get(principalId, instanceId) || email || engine,
        added: Boolean(added),
        state: logins.expired(principalId, driver, ORG_REFUSAL_SLOT, added) ? "expired" : "connected",
      });
    }
  }
  return out;
}

function botOf(host: Host, botId: string) {
  const bot = host.store.bot(botId);
  return bot ? { id: bot.id, name: bot.name, ownerPrincipalId: host.effectiveBotOwner(bot) } : null;
}

/** An administrator named another sign-in, or took a bot off: held runs of those bots ask again. */
export function resumeOrgAccountHolds(host: Host, accounts: { botIds?: string[] }[]): void {
  const bots = [...new Set(accounts.flatMap((account) => account.botIds ?? []))];
  if (bots.length) host.routines?.resumeEngineReconnectWaits(bots);
}

function saveAccounts(host: Host, next) {
  const before = storeOf(host).list();
  const cleaned = forgetBots(next, (botId) => Boolean(host.store.bot(botId)));
  storeOf(host).save(cleaned);
  resumeOrgAccountHolds(host, [...before, ...cleaned]);
}

function adminName(host: Host, principalId: string): string {
  const admin = host.principals.byId(principalId);
  return (admin && host.personDisplayName(admin)) || "An admin";
}

/** D-20261207-044: the bot's owner hears it once, with how to take the bot off. */
function tellOwner(host: Host, notice) {
  const { account, bot } = notice;
  const who = adminName(host, notice.adminPrincipalId);
  const engine = engineNameOf(host, account.driver);
  const words = notice.kind === "bot_added"
    ? { title: `${bot.name}'s routines now run on the organization's account`, body: `${who} named ${account.label} (${engine}) for ${bot.name}'s routines. They no longer use your own account. To take ${bot.name} off it, ask ${bot.name} to leave the organization account.` }
    : notice.kind === "bot_removed"
      ? { title: `${bot.name}'s routines are back on your own account`, body: `${who} took ${bot.name} off the organization's ${account.label} account (${engine}). Its routines run on your own account again.` }
      : { title: `${bot.name}'s routines are back on your own account`, body: `${who} removed the organization's ${account.label} account (${engine}). ${bot.name}'s routines run on your own account again.` };
  host.notify({ kind: "admin-action", botId: bot.id, botName: bot.name, threadId: host.store.bot(bot.id)?.threadId ?? "", ...words, audience: [bot.ownerPrincipalId] });
}

/** The console's routes, and the bot owner's route on this server's table. */
export function orgBotAccountConsoleRoutes(getHost: () => Host) {
  const host = getHost();
  host.ROUTES.push(createBotOrgAccountsRoutes({
    organization: () => host.IDENTITY.kind === "perspicax",
    bot: (id) => host.store.bot(id),
    mayManage: (auth, botId) => {
      const record = host.store.bot(botId);
      return Boolean(record) && host.ownerOrAdminOf(auth, record);
    },
    accounts: () => storeOf(host).list(),
    save: (next) => saveAccounts(host, next),
    engineName: (driver) => engineNameOf(host, driver),
    audit: (auth, _req, detail) => host.orgAudit({
      category: "bot", action: "bot.org_account_leave", target: { kind: "bot", id: detail.bot.id, ...(detail.bot.name ? { name: detail.bot.name } : {}) },
      before: { accounts: detail.left.map((account) => account.label) }, actor: host.orgAuditActor(auth),
    }),
  }));
  return botAccountsRoutes({
    accounts: () => storeOf(host).list(),
    save: (next) => saveAccounts(host, next),
    person: (principalId) => host.adminPerson(principalId),
    signIns: (principalId) => signInsOf(host, principalId),
    state: (account) => accountState(host, account),
    bot: (botId) => botOf(host, botId),
    engineName: (driver) => engineNameOf(host, driver),
    tell: (notice) => tellOwner(host, notice),
    now: () => Date.now(),
  });
}

// ── D-20261207-043: the holder hears when routines wait on their account ──

const told = new Map<string, string>();

/** Called by the routine engine probe: a routine of `bot` waits on its
 * account (refused, or held at its limit), or runs on it. The holder (or,
 * once they are out, every administrator) is told once per account and
 * cause; it is said again after the account served. */
export function noteOrgBotAccountProbe(host: Host, bot, plan, instanceId: string, refusalLabel: string) {
  if (host.IDENTITY.kind !== "perspicax" || !plan.orgBotAccount) return;
  const account = storeOf(host).list().find((entry) => entry.id === plan.orgBotAccount);
  if (!account) return;
  const refusal = plan.ok ? activeEngineRefusal(instanceId, refusalLabel, Date.now()) : undefined;
  const state = plan.ok ? (refusal && refusal.cause !== "signed_out" ? "limited" : refusal ? "signed_out" : "connected") : accountState(host, account).state;
  if (state === "connected") {
    told.delete(account.id);
    return;
  }
  if (told.get(account.id) === state) return;
  told.set(account.id, state);
  const engine = engineNameOf(host, account.driver);
  const holderOut = state === "holder_disabled";
  const audience = holderOut
    ? host.principals.list().filter((person) => person.disabledAt === undefined && host.personIsOrgAdmin(person.id)).map((person) => person.id)
    : [account.holderPrincipalId];
  if (!audience.length) return;
  const until = refusal?.resetsAt ? ` until ${new Date(refusal.resetsAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
  const body = state === "limited"
    ? `The organization's ${account.label} account (${engine}) reached its usage limit${until}. ${bot.name}'s routines wait for the reset; they never run on their owner's own account.`
    : holderOut
      ? `The person whose sign-in is the organization's ${account.label} account (${engine}) is no longer active. ${bot.name}'s routines wait; name another account for it in the Perspicax console.`
      : `The organization's ${account.label} account (${engine}) is signed out on this server. ${bot.name}'s routines wait for it; sign in to it again in Settings > Account > Connected accounts.`;
  // about the account, not the bot: no bot id, so a holder who does not see
  // the bot (its notifications are its owner's) still hears it
  host.notify({ kind: "notice", botId: "", botName: "", threadId: "", title: `${bot.name}'s routines wait for ${account.label}`, body, audience });
}

/** The name the organization gave an account, for a routine's line. */
export function orgBotAccountLabel(host: Host, accountId: string): string {
  return storeOf(host).list().find((entry) => entry.id === accountId)?.label ?? "The organization's account";
}

/** A turn on the account was refused for its sign-in: renew it in the
 * holder's folder, else mark it expired, so the next runs wait at their
 * start instead of failing (the person's own sign-in does the same). */
export function orgBotAccountSignInRefused(host: Host, accountId: string): void {
  const account = storeOf(host).list().find((entry) => entry.id === accountId);
  if (!account) return;
  void host.signInRecheck?.refused(account.holderPrincipalId, account.driver, ORG_REFUSAL_SLOT, account.instanceId).catch(() => false);
}
