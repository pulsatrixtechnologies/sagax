// A person's own folder of an engine, as a turn's access names it, and the
// one case where a turn runs from it without that person's account.
//
// [D-20261210-021] On an organization server, a model of the person's own
// computer (`host::model`, runsOnNoAccount [M-20261210-005]) runs even when
// their sign-in to the engine it is listed under has expired. The reconnect
// card stays for that engine's online models.
//
// What such a turn needs from the engine's per-person setup: a folder of the
// person's own, the one their sign-in uses. The engine keeps its sessions and
// files there (Claude's projects, Codex's rollouts, Grok's config.toml with
// the computer's model block), so the conversation resumes; without one the
// driver falls back on the instance's own folder, which is the server's
// login. It needs no credential: the model's key rides the turn to the
// computer (Claude: applyClaudeInject sets the base URL and both keys; Codex:
// codexLocalProviderArgs names the computer's provider, and only the official
// provider checks the ChatGPT login; Grok and Kimi: the engine's own sign-in
// is skipped for such a pick, skipSubscriptionAuthForLocalInject). None of
// the four engines a sign-in can expire on (subscriptionDriver) refuses to
// start without its account for such a pick, so no engine keeps the card.
import { runsOnNoAccount } from "../../shared/account-hold.ts";
import type { EngineCredentialPlan, MaterializeDeps, SubscriptionDriver, TurnAccess } from "./engine-credentials.ts";

/** Where a driver reads a person's own folder of the engine. */
export function engineFolderOf(driver: string, dir: string): { claudeConfigDir: string } | { codexHome: string } | { engineHome: string } {
  return driver === "claudeAgent" ? { claudeConfigDir: dir } : driver === "codex" ? { codexHome: dir } : { engineHome: dir };
}

/** An expired sign-in never holds a model of a computer. Every other
 * refusal (the organization's lists, a disabled person, another person's
 * account, no credentials at all) stands. */
export function localRowRefusalLifted(cause: string | undefined, model: string | null | undefined): boolean {
  return cause === "sign_in_expired" && runsOnNoAccount(model);
}

/** The access of a turn on a model of a computer whose payer's sign-in to
 * the engine expired: that payer's own folder of the engine, no credential,
 * and an identity of its own, so a process of their account is not reused.
 * Never another person's folder, the server's own or a hosted account.
 * Null when the plan is anything else. */
export function localRowAccess(
  plan: EngineCredentialPlan,
  instance: { instanceId: string; driver: string },
  model: string | null | undefined,
  loginDir: MaterializeDeps["loginDir"],
): TurnAccess | null {
  if (plan.ok || !localRowRefusalLifted(plan.cause, model) || !plan.payerPrincipalId) return null;
  const payer = plan.payerPrincipalId;
  // an expired sign-in is only ever judged on a sign-in engine (resolveEngineAccess)
  const folder = loginDir(payer, instance.driver as SubscriptionDriver, instance.instanceId);
  return { via: "server", identity: `local:${payer}`, ...engineFolderOf(instance.driver, folder) };
}
