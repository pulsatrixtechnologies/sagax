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
//
// [M-20261215-007] The same four run a model of the person's own computer
// when the person has no account on them at all: never signed in, or the
// organization's key not given to them. The model picker keeps such an
// engine for those models by the same rule (shared/local-model-engines.ts).
import { engineFolderOf } from "./engine-folder.ts";
export { engineFolderOf } from "./engine-folder.ts";
import { runsOnNoAccount } from "../../shared/account-hold.ts";
import { desktopRowRunsWithoutAccount } from "../../shared/local-model-engines.ts";
import type { EngineCredentialInput, EngineCredentialPlan, MaterializeDeps, SubscriptionDriver, TurnAccess } from "./engine-credentials.ts";

/** The engine a lift is judged on: its driver, its owner when it is a
 * person's own, and whether the organization's list allows it. */
export type LiftedEngine = Pick<EngineCredentialInput["instance"], "driver" | "personalOwner" | "accountOwner"> & Pick<EngineCredentialInput, "orgEngineAllowed">;

/** The refusals that only say the payer has no account of their own on the
 * engine: none at all, or the organization's key not given to them. */
const NO_ACCOUNT_CAUSES = new Set(["no_credentials", "server_engine_not_allowed"]);

const same = (left: string | undefined, right: string | undefined) => (left?.trim().toLowerCase() ?? "") === (right?.trim().toLowerCase() ?? "");

/** An expired sign-in never holds a model of a computer, and no account at
 * all never holds a model of the person's own computer on an engine that
 * runs it on none [M-20261215-007]. Every other refusal (a disabled person,
 * another person's own server or added account, an organization account
 * that waits) stands; the organization's list of engines is its own check
 * (orgEngineTurnRefusal). */
export function localRowRefusalLifted(
  cause: string | undefined,
  model: string | null | undefined,
  engine?: LiftedEngine,
  payer?: string,
): boolean {
  if (cause === "sign_in_expired") return runsOnNoAccount(model);
  if (!engine || !NO_ACCOUNT_CAUSES.has(cause ?? "") || !desktopRowRunsWithoutAccount(engine.driver, model)) return false;
  // outside the organization's list: never lifted here
  if (engine.orgEngineAllowed === false) return false;
  const ownedBy = engine.personalOwner ?? engine.accountOwner;
  return !ownedBy || same(ownedBy, payer);
}

/** The access of a turn on a model of a computer whose payer's sign-in to
 * the engine expired: that payer's own folder of the engine, no credential,
 * and an identity of its own, so a process of their account is not reused.
 * Never another person's folder, the server's own or a hosted account.
 * Null when the plan is anything else. */
export function localRowAccess(
  plan: EngineCredentialPlan,
  instance: LiftedEngine & { instanceId: string },
  model: string | null | undefined,
  loginDir: MaterializeDeps["loginDir"],
): TurnAccess | null {
  if (plan.ok || !localRowRefusalLifted(plan.cause, model, instance, plan.payerPrincipalId) || !plan.payerPrincipalId) return null;
  const payer = plan.payerPrincipalId;
  // an expired sign-in is only ever judged on a sign-in engine (resolveEngineAccess),
  // and no account is lifted on one only (desktopRowRunsWithoutAccount)
  const folder = loginDir(payer, instance.driver as SubscriptionDriver, instance.instanceId);
  return { via: "server", identity: `local:${payer}`, ...engineFolderOf(instance.driver, folder) };
}
