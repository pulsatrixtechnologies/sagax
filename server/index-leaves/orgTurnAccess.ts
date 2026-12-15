// @ts-nocheck
/** orgTurnAccess (#1388). Pure move from server/index.ts. */
import { materializeEngineAccess, turnPayer } from "../engines/engine-credentials.ts";
import { soloPiTurnAccess } from "../pi-own-model-servers-access.ts";
import { localRowAccess } from "../engines/engine-folder-access.ts";
import { claudeAccessUsable } from "../engines/claude-subscription-refresh.ts";
import { codexOAuthFrom, renewWithCli } from "../cloud-agents/subscription-access.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
export type Host = Record<string, any>;

/** The account a bot signs in with on an organization server, for a turn
 * and for a one-shot call of the same bot alike (#3519): one resolution,
 * never a copy. `ranOn` is what a turn records for the account it ran on
 * (turnAccessByThread). Throws EngineAccessLost when nothing may serve. */
async function resolveBotEngineAccess(host: Host, bot: BotRecord, instance: { instanceId: string; driverKind: string }, speaker: TurnSpeaker, model: string | null | undefined, threadId?: string) {
  const { resolveEngineAccess } = host;
  if (host.IDENTITY.kind !== "perspicax") return { access: undefined, ranOn: undefined };
  // #1422: a local pi model (the model this turn runs, never the bot's own
  // when they differ) has no key to fetch; it still runs in a pi home of its
  // person's own, never the server's shared one (piLocalTurnAccess).
  // #2024: so does a Perspicax model server's, whose key comes with it.
  // withPiModelServers is async: awaited here, or a one-shot reads a pending
  // value as its access and runs on this server's own sign-in (D-20261210-017)
  if (host.piLocalModel({ instanceId: instance.instanceId, model })) return { access: await host.withPiModelServers(host.piLocalTurnAccess(bot, speaker), instance, bot, speaker), ranOn: undefined };
  const input = host.orgEngineInput(bot, instance, speaker);
  const policy = await host.credentialPolicyFor?.(threadId, turnPayer(input).principalId, bot.id);
  const governedInput = policy ? { ...input, policy } : input;
  const governed = host.resolveGovernedEngineAccess
    ? host.resolveGovernedEngineAccess(governedInput)
    : { plan: resolveEngineAccess(governedInput), decision: null };
  if (governed.decision) host.auditCredentialDecision?.(threadId, bot.id, governed.decision, speaker);
  // the turn's own sign-in on this engine (a second Grok account runs in its own folder)
  const deps = engineAccessDeps(host, host.turnSlotFor(bot, instance));
  // [D-20261210-021] a turn on a model of a computer whose payer's sign-in
  // expired, or [M-20261215-007] who has no account on the engine, runs from
  // that payer's own folder of the engine, on no account.
  // A one-shot (no thread) keeps its refusal: Claude's runs its own model.
  const local = threadId ? localRowAccess(governed.plan, { ...input.instance, orgEngineAllowed: input.orgEngineAllowed }, model, deps.loginDir) : null;
  if (local) return { access: local, ranOn: undefined };
  const outcome = await materializeEngineAccess(governedInput, governed.plan, deps);
  if (!outcome.ok) throw new host.EngineAccessLost(outcome.plan ? host.orgRefusalOf(outcome.plan, speaker) : { reason: outcome.reason }, outcome.detail);
  const { plan } = outcome;
  const provider = plan.provider;
  const payerSub = plan.payerPrincipalId ? (plan.payer === "owner" ? input.owner.sub : input.person?.(plan.payerPrincipalId)?.sub) : undefined;
  if (threadId && plan.credential?.ok) host.noteCredentialServed?.(bot.id, threadId, plan.credential);
  return {
    access: await host.withPiModelServers(outcome.access, instance, bot, speaker),
    ranOn: {
      // D-20261207-039: a turn on an organization account for bots runs from
      // a sign-in folder (access.via subscription) and is recorded as org-account
      via: plan.via === "org-account" ? "org-account" : outcome.access.via,
      ...(plan.orgBotAccount ? { orgBotAccount: plan.orgBotAccount } : {}),
      payer: plan.payer,
      ...(plan.payerPrincipalId ? { payerPrincipalId: plan.payerPrincipalId } : {}),
      ...(plan.routine ? { routine: true as const } : {}),
      ...(payerSub ? { payerSub } : {}),
      ...(provider ? { provider } : {}),
      ...(plan.credential ? { form: plan.credential.form, ...(plan.credential.fallback ? { fallback: plan.credential.fallback } : {}) } : {}),
    }
  };
}

/** Where a plan's key and sign-in come from on this server: one source for
 * a turn and for the models a person's own key lists (#4416). */
export function engineAccessDeps(host: Host, slot: LoginSlot = "primary") {
  return {
    dataDir: host.DATA_DIR,
    resolveKey: (sub, provider) => {
      const person = host.principals.list().find((entry) => entry.subject?.sub === sub && entry.subject.iss === (host.IDENTITY.kind === "perspicax" ? host.IDENTITY.issuer : ""));
      const owner = host.providerAccountOwner(person?.id);
      return owner ? host.providerAccounts.resolve(owner, provider) : Promise.resolve({ ok: false as const, error: "link" as const });
    },
    invalidate: (sub, provider) => host.perspicaxDirectory?.invalidate(sub, provider),
    loginDir: (principalId, driver, instanceId) => host.principalLoginDir(principalId, driver, slot, instanceId),
    // #4410: pi / OpenCode on the payer's Claude sign-in: its short token,
    // renewed by the one flight every Claude turn of theirs shares, read in memory only
    claudeSignIn: (principalId) => claudeSignInToken(host, principalId),
    // #4410 / #5525: pi on the payer's Grok sign-in: access token renewed
    // through the Grok CLI's own path, read in memory only
    grokSignIn: (principalId) => grokSignInToken(host, principalId),
    // #5524: pi / OpenCode on the payer's Codex sign-in (pi needs refresh + expires)
    codexSignIn: (principalId) => codexSignInToken(host, principalId),
  };
}

/** #4410: the payer's Claude sign-in (their first account folder, the one
 * resolveEngineAccess judged) as a pi turn takes it, or null. */
export async function claudeSignInToken(host: Host, principalId: string): Promise<{ accessToken: string } | null> {
  const logins = host.engineLogins;
  if (!logins) return null;
  const loginDir = logins.loginDir(principalId, "claudeAgent", "primary");
  const cli = host.subscriptionCli("claude-code");
  if (cli) {
    const fresh = await host.ensureClaudeSubscriptionFresh({ loginDir, cli: cli.cli, environment: cli.environment });
    if (!fresh.ok) return null;
  }
  const access = await host.readSubscriptionAccess("claude-code", loginDir);
  if (!claudeAccessUsable(access, Date.now())) return null;
  return { accessToken: access.accessToken };
}

/** #4410 / #5525: the payer's Grok sign-in as a pi turn takes it (XAI_API_KEY),
 * or null. Uses the same live path voice and the org link already share. */
export async function grokSignInToken(host: Host, principalId: string): Promise<{ accessToken: string } | null> {
  const access = await host.grokLiveAccessOf?.(principalId);
  if (!access || access.ok !== true || !access.accessToken) return null;
  return { accessToken: access.accessToken };
}

/** #5524: the payer's Codex sign-in as pi / OpenCode take it, or null.
 * Includes refresh + expires for pi's auth.json oauth (ephemeral home only). */
export async function codexSignInToken(host: Host, principalId: string): Promise<{ accessToken: string; refreshToken?: string; expiresAt?: number; accountId?: string } | null> {
  const logins = host.engineLogins;
  if (!logins) return null;
  const loginDir = logins.loginDir(principalId, "codex", "primary");
  const cli = host.subscriptionCli("codex");
  if (cli) {
    await renewWithCli({ engine: "codex", cli: cli.cli, loginDir, environment: cli.environment }).catch(() => {});
  }
  const access = await host.readSubscriptionAccess("codex", loginDir);
  if (!claudeAccessUsable(access, Date.now())) return null;
  // Full oauth for pi auth.json (refresh stays in the ephemeral home only)
  let authText: string | null = null;
  try { authText = readFileSync(join(loginDir, "auth.json"), "utf8"); } catch { /* missing */ }
  const oauth = codexOAuthFrom(authText);
  if (oauth) {
    return {
      accessToken: oauth.accessToken,
      refreshToken: oauth.refreshToken,
      expiresAt: oauth.expiresAt,
      ...(oauth.accountId ? { accountId: oauth.accountId } : {}),
    };
  }
  return { accessToken: access.accessToken, ...(access.accountId ? { accountId: access.accountId } : {}) };
}

export function createOrgTurnAccess(getHost: () => Host): any {
async function orgTurnAccess(threadId: string, bot: BotRecord, instance: { instanceId: string; driverKind: string }, speaker: TurnSpeaker, model: string | null | undefined) {
  const host = getHost();
  if (host.IDENTITY.kind !== "perspicax") return undefined;
  const { access, ranOn } = await resolveBotEngineAccess(host, bot, instance, speaker, model, threadId);
  // a turn on no account (a local model) records none, never the last turn's
  if (ranOn) host.turnAccessByThread.set(threadId, ranOn);
  else host.turnAccessByThread.delete(threadId);
  return access;

}
  return orgTurnAccess;
}

/** #3519: the account a one-shot call of a bot (skill review, memory
 * upkeep, summaries, titles, the permission review) signs in with: the one
 * its owner's turn with that bot runs on, resolved by the same function.
 * `turn`: signed in as a turn of that person in that conversation on that
 * model is, instead of the owner's (the summary of a phone call: its
 * caller, its conversation and the model it ran on,
 * server/voice/phone-call-summary.ts). It records nothing as the
 * conversation's turn. */
export function createBotOneShotAccess(getHost: () => Host): any {
async function botOneShotAccess(bot: BotRecord, instance: { instanceId: string; driverKind: string }, turn?: { speaker: TurnSpeaker; model: string | null | undefined; threadId: string }) {
  const host = getHost();
  if (host.IDENTITY.kind !== "perspicax") return { access: soloPiTurnAccess(instance), ranOn: undefined };
  const speaker = turn?.speaker ?? { origin: "person" as const, principalId: host.effectiveBotOwner(bot) };
  return resolveBotEngineAccess(host, bot, instance, speaker, turn ? turn.model : bot.modelSelection?.model, turn?.threadId);
}
  return botOneShotAccess;
}
