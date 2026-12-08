// Organization accounts for bots (D-20261207-039): a sign-in an
// administrator already made on this server, named by the organization in
// the Perspicax console (D-20261207-045), that pays the routines of the
// bots it names (D-20261207-042), from the moment an administrator names a
// bot (D-20261207-044: no acceptance card; the bot's owner is told and can
// take their bot off it).
//
// This file is the rule and the record, both pure:
//
//   - `orgBotAccountStep` is the one rule resolveEngineAccess
//     (server/engines/engine-credentials.ts) asks before the payer's own
//     forms. It applies to a named bot's unattended turns (origin
//     `owner-routine`: a routine, a webhook, the bot's own wake,
//     D-20261207-054) and to every hop that work starts (origin `peer`
//     with `routine` and the accounts carried on the speaker,
//     D-20261207-053). When that work has an account of the turn's engine
//     provider, that account serves; when it cannot (signed out, expired,
//     its holder disabled, or the hop's engine is another provider), the
//     turn waits: never a personal subscription or key (D-20261207-043,
//     D-20261207-039). A routine of a bot whose own engine has an account
//     never runs on another engine its owner pays for either (a
//     usage-limit backup, Auto's pick): it waits too. A bot whose own
//     engine is another provider keeps today's payer for its own turns. A
//     person's chat turn, and a hop that does not carry an account, keep
//     today's order.
//   - The record holds ids only: the account's label, its engine, whose
//     sign-in it is (principal id) and which of that person's account
//     folders (an engine instance id), and the bots it pays for. No token is
//     copied or stored: the turn runs from the holder's own folder, where the
//     engine renews it (the precedent of the organization's Grok account,
//     #5200).
//
// Storage: server/org/org-bot-account-store.ts. Console routes:
// server/org/org-admin-bot-accounts.ts. The bot owner's route:
// server/routes/bot-org-accounts.ts.
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { isPrincipalId } from "../auth/principals.ts";
import { ORG_BOT_ACCOUNT_DRIVERS, orgBotAccountDriver, type OrgBotAccountDriver } from "../../shared/org-bot-account.ts";

export const MAX_ACCOUNT_LABEL = 80;
const ACCOUNT_ID = /^oba_[\w-]{1,64}$/;
const BOT_ID = /^[\w-]{1,128}$/;
const INSTANCE_ID = /^[\w.:-]{1,128}$/;

/** One account an organization named for bots. */
export interface OrgBotAccount {
  id: string;
  /** The organization's name for it (never an address the console shows as an id). */
  label: string;
  driver: OrgBotAccountDriver;
  /** Whose sign-in on this server it is. */
  holderPrincipalId: string;
  /** Which of the holder's account folders: the engine instance the sign-in
   * belongs to (`claude`, or an added account `claude-<uuid>`). */
  instanceId: string;
  /** The bots whose routines it pays. */
  botIds: string[];
  createdAt: number;
  /** The administrator who named it. */
  createdBy: string;
}

/** What a turn of one bot reads: the accounts that bot is named on, one per engine. */
export interface OrgBotAccountGrant {
  accountId: string;
  driver: string;
  holderPrincipalId: string;
  instanceId: string;
}

export interface OrgBotAccountsOfBot {
  grants: readonly OrgBotAccountGrant[];
  /** The driver of the engine the bot (or the routine's own pick) runs on. */
  homeDriver?: string;
}

/** The part of a turn's credential input the rule reads
 * (engine-credentials.ts EngineCredentialInput). */
export interface OrgBotAccountStepInput {
  identity: "solo" | "perspicax";
  /** `routineOrgAccounts`: the accounts a hop carries from the routine that started it (D-20261207-053). */
  speaker: { origin: string; routine?: true; routineOrgAccounts?: OrgBotAccountsOfBot };
  owner: { principalId: string; disabled?: boolean };
  instance: { driver: string; keyOnly?: boolean };
  person?: (principalId: string) => { disabled?: boolean } | undefined;
  subscriptionSignedIn: (principalId: string, driver: string, instanceId: string) => boolean;
  subscriptionExpired?: (principalId: string, driver: string, instanceId: string) => boolean;
  orgBotAccounts?: OrgBotAccountsOfBot;
}

export type OrgBotAccountStep =
  | { kind: "none" }
  | { kind: "serve"; grant: OrgBotAccountGrant }
  | { kind: "wait"; grant: OrgBotAccountGrant };

const NONE: OrgBotAccountStep = { kind: "none" };
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The account can serve a turn now: its holder is active and their sign-in
 * there is present and was not refused since. A usage limit is not read
 * here: the engine's own refusal record holds it (engine-refusals.ts), and
 * the routine waits for the reset as any routine does (#3223). */
export function orgBotAccountReady(input: OrgBotAccountStepInput, grant: OrgBotAccountGrant): boolean {
  const holder = grant.holderPrincipalId;
  const facts = same(holder, input.owner.principalId) ? input.owner : input.person?.(holder);
  if (!facts || facts.disabled) return false;
  if (!input.subscriptionSignedIn(holder, grant.driver, grant.instanceId)) return false;
  return input.subscriptionExpired?.(holder, grant.driver, grant.instanceId) !== true;
}

/** The accounts this turn follows: the bot's own on an unattended turn, the
 * ones the routine carried on a hop. A chat turn and a hop with nothing
 * carried follow none. */
export function accountsFollowed(input: { speaker: OrgBotAccountStepInput["speaker"]; orgBotAccounts?: OrgBotAccountsOfBot }): OrgBotAccountsOfBot | undefined {
  const speaker = input.speaker;
  if (speaker.origin === "peer") return speaker.routine && speaker.routineOrgAccounts?.grants.length ? speaker.routineOrgAccounts : undefined;
  if (speaker.origin !== "owner-routine") return undefined;
  return input.orgBotAccounts?.grants.length ? input.orgBotAccounts : undefined;
}

/** The grant a materialized org-account turn runs from. A hop reads the
 * accounts it carried, not the callee's own (D-20261207-053). */
export function grantOfTurn(input: { speaker: OrgBotAccountStepInput["speaker"]; orgBotAccounts?: OrgBotAccountsOfBot }, accountId: string): OrgBotAccountGrant | undefined {
  return accountsFollowed(input)?.grants.find((entry) => entry.accountId === accountId);
}

/** The one rule: see the header. */
export function orgBotAccountStep(input: OrgBotAccountStepInput): OrgBotAccountStep {
  const accounts = input.identity === "perspicax" ? accountsFollowed(input) : undefined;
  if (!accounts) return NONE;
  // a key-only engine of the same tool never runs on a sign-in
  const grant = input.instance.keyOnly ? undefined : accounts.grants.find((candidate) => candidate.driver === input.instance.driver);
  if (grant) return orgBotAccountReady(input, grant) ? { kind: "serve", grant } : { kind: "wait", grant };
  // the bot's own engine is paid by an account: no other engine of its
  // owner's takes the routine over
  const held = accounts.grants.find((candidate) => candidate.driver === accounts.homeDriver);
  if (held) return { kind: "wait", grant: held };
  // a hop follows the routine's account even on another provider: it waits
  // there, and no personal account is drained (D-20261207-039, D-20261207-053)
  return input.speaker.origin === "peer" ? { kind: "wait", grant: accounts.grants[0]! } : NONE;
}

/** What the engine reads for one turn on the account (engine-credentials.ts
 * TurnAccess): the holder's own login folder, as a subscription of that
 * engine, so the driver signs in from it as from any person's; the identity
 * names the account, so a warm process of anyone else's is never reused. */
export function orgBotAccountAccess(grant: OrgBotAccountGrant, driver: string, dir: string): { via: "subscription"; identity: string; claudeConfigDir?: string; codexHome?: string; engineHome?: string } {
  const where = driver === "claudeAgent" ? { claudeConfigDir: dir } : driver === "codex" ? { codexHome: dir } : { engineHome: dir };
  return { via: "subscription", identity: `org-account:${grant.accountId}`, ...where };
}

// ── the record ──────────────────────────────────────────────────────────

const accountSchema = z.object({
  id: z.string().regex(ACCOUNT_ID),
  label: z.string().min(1).max(MAX_ACCOUNT_LABEL),
  driver: z.enum(ORG_BOT_ACCOUNT_DRIVERS),
  holderPrincipalId: z.string().refine(isPrincipalId),
  instanceId: z.string().regex(INSTANCE_ID),
  botIds: z.array(z.string().regex(BOT_ID)),
  createdAt: z.number().int().nonnegative(),
  createdBy: z.string().max(200),
});

/** The accounts of a stored file; an entry that does not parse is dropped. */
export function parseOrgBotAccounts(value: unknown): OrgBotAccount[] {
  const entries = (value && typeof value === "object" && Array.isArray((value as { accounts?: unknown }).accounts))
    ? (value as { accounts: unknown[] }).accounts : [];
  const out: OrgBotAccount[] = [];
  for (const entry of entries) {
    const parsed = accountSchema.safeParse(entry);
    if (parsed.success && !out.some((known) => known.id === parsed.data.id)) out.push({ ...parsed.data, botIds: [...new Set(parsed.data.botIds)] });
  }
  return out;
}

/** The accounts one bot is named on, one per engine (the first wins). */
export function grantsOfBot(accounts: readonly OrgBotAccount[], botId: string): OrgBotAccountGrant[] {
  const out: OrgBotAccountGrant[] = [];
  for (const account of accounts) {
    if (!account.botIds.includes(botId) || out.some((grant) => grant.driver === account.driver)) continue;
    out.push({ accountId: account.id, driver: account.driver, holderPrincipalId: account.holderPrincipalId, instanceId: account.instanceId });
  }
  return out;
}

/** The bots whose routines a person's sign-ins pay for (their reconnect resumes them). */
export function botsPaidByHolder(accounts: readonly OrgBotAccount[], principalId: string): string[] {
  return [...new Set(accounts.filter((account) => same(account.holderPrincipalId, principalId)).flatMap((account) => account.botIds))];
}

/** A label as the organization typed it: one line, trimmed, at most 80 characters. */
export function cleanAccountLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const label = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return label && label.length <= MAX_ACCOUNT_LABEL ? label : null;
}

export type AccountChange =
  | { ok: true; accounts: OrgBotAccount[]; account: OrgBotAccount; movedFrom?: OrgBotAccount }
  | { ok: false; status: 400 | 404 | 409; code: string; message: string };

/** Names one sign-in: refused when it is already named. No count ceiling (D-20261117-122). */
export function nameAccount(accounts: readonly OrgBotAccount[], input: { label: string; driver: string; holderPrincipalId: string; instanceId: string; createdBy: string; at: number; id?: string }): AccountChange {
  if (!orgBotAccountDriver(input.driver)) return { ok: false, status: 400, code: "driver_not_supported", message: "This engine has no sign-in an organization can name for bots." };
  if (!isPrincipalId(input.holderPrincipalId) || !INSTANCE_ID.test(input.instanceId)) return { ok: false, status: 400, code: "bad_request", message: "Choose one of your sign-ins on this server." };
  if (accounts.some((account) => same(account.holderPrincipalId, input.holderPrincipalId) && account.driver === input.driver && account.instanceId === input.instanceId)) {
    return { ok: false, status: 409, code: "already_named", message: "This sign-in is already named for bots." };
  }
  const account: OrgBotAccount = {
    id: input.id ?? `oba_${randomUUID()}`, label: input.label, driver: input.driver, holderPrincipalId: input.holderPrincipalId,
    instanceId: input.instanceId, botIds: [], createdAt: input.at, createdBy: input.createdBy,
  };
  return { ok: true, accounts: [...accounts, account], account };
}

/** Names a bot on an account. A bot has one account per engine: naming it
 * on another of the same engine moves it (`movedFrom`). */
export function addBotToAccount(accounts: readonly OrgBotAccount[], accountId: string, botId: string): AccountChange {
  const account = accounts.find((candidate) => candidate.id === accountId);
  if (!account) return { ok: false, status: 404, code: "account_not_found", message: "No such account." };
  if (!BOT_ID.test(botId)) return { ok: false, status: 400, code: "bad_request", message: "Send { \"botId\" }." };
  const movedFrom = accounts.find((candidate) => candidate.id !== accountId && candidate.driver === account.driver && candidate.botIds.includes(botId));
  const next = accounts.map((candidate) => candidate.id === accountId
    ? { ...candidate, botIds: candidate.botIds.includes(botId) ? candidate.botIds : [...candidate.botIds, botId] }
    : candidate.driver === account.driver ? { ...candidate, botIds: candidate.botIds.filter((id) => id !== botId) } : candidate);
  return { ok: true, accounts: next, account: next.find((candidate) => candidate.id === accountId)!, ...(movedFrom ? { movedFrom } : {}) };
}

/** Takes a bot off one account, or off every account (`accountId` null). */
export function removeBotFromAccounts(accounts: readonly OrgBotAccount[], botId: string, accountId: string | null): { accounts: OrgBotAccount[]; left: OrgBotAccount[] } {
  const left = accounts.filter((account) => (accountId === null || account.id === accountId) && account.botIds.includes(botId));
  if (!left.length) return { accounts: [...accounts], left };
  const next = accounts.map((account) => left.some((gone) => gone.id === account.id) ? { ...account, botIds: account.botIds.filter((id) => id !== botId) } : account);
  return { accounts: next, left };
}

/** Takes away a bot that no longer exists from every account. */
export function forgetBots(accounts: readonly OrgBotAccount[], exists: (botId: string) => boolean): OrgBotAccount[] {
  return accounts.map((account) => account.botIds.every(exists) ? account : { ...account, botIds: account.botIds.filter(exists) });
}
