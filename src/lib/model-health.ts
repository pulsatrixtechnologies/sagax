// Which models can run a turn right now (2026-10-14: "check in the
// background that the model is set up and works, pick one that works, hide
// the ones that do not").
//
// No new probe: the answer comes from what the server already checks and
// keeps, `/api/instances` (the engine installed and started, its sign-in or
// saved API key; the startup probes that #460 runs two at a time), and on
// an organization server from the person's engines (`/api/me/engines`: what
// pays for their turns). Nothing here sends a billed request. The store
// refreshes that list on focus and on Check again; `refreshModelHealth`
// asks for it at most once per HEALTH_TTL_MS so a form that opens and
// closes never adds a burst of probes.
//
// A model is usable when its engine is installed and not blocked by a
// policy, something pays for its turns (signed in, a valid key, or on an
// organization server a connected engine), and, for a local model, the
// engine can run it. A signed-out engine keeps its local models.
import { codexCatalogModelId } from "../../shared/codex-model-id";
import { desktopRowRunsWithoutAccount, isComputerRowId } from "../../shared/local-model-engines";
import { isModelServerOption } from "../../shared/model-server-option";
import { needsSignIn } from "@/lib/engine-sign-in";
import { orgEngineState } from "@/lib/model-payers";
import type { MyEngine } from "@/lib/perspicax-org";
import { localModelRows, localRowUnavailable } from "@/lib/local-models";
import type { InstanceInfo, ModelSelection } from "@/state/store";

type Option = InstanceInfo["models"]["options"][number];

export interface HealthContext {
  /** An organization server: the person's own engines decide what pays. */
  orgMode: boolean;
  /** The person's engines (organization server); null while loading. */
  myEngines?: readonly MyEngine[] | null;
}

/** The engine answers: installed, not blocked by a policy, its model list read. */
function engineAnswers(instance: InstanceInfo): boolean {
  if (instance.policy || instance.snapshot.state !== "available") return false;
  // #5935: last /models read failed (a local server that stopped answering):
  // the picker marks or leaves out its models until it answers again.
  // #6256: a kept last good read stays selectable; the status names the failure.
  return instance.models.issue !== "unreachable" || instance.models.kept === "last";
}

/** The engine runs turns: installed, allowed, and (organization) paid for.
 * Signed in or not is per model (a local model needs no sign-in). */
export function engineRuns(instance: InstanceInfo, context: HealthContext): boolean {
  if (!engineAnswers(instance)) return false;
  if (!context.orgMode) return true;
  const engine = context.myEngines?.find((candidate) => candidate.instanceId === instance.instanceId);
  // engines not loaded yet, or an engine the person's list does not carry:
  // the server's own answer stands
  return !engine || orgEngineState(engine) === "connected";
}

/** The engine's own answer: installed, and its sign-in is missing (the one
 * rule of lib/engine-sign-in.ts). A solo server's sign-in is the person's; on
 * an organization server ask `signInRequired`, never this alone. */
export const engineSignedOut: (instance: InstanceInfo | undefined) => boolean = needsSignIn;

/** M-20261129-085: "Sign-in required" has one source. On an organization
 * server it is the person's own access to the engine (GET /api/me/engines,
 * what Settings > Providers says): connected as soon as one of their
 * accounts, their key or the organization's key given to them pays, whatever
 * the server's own sign-in says (it serves no turn there). Their engines
 * not loaded yet, or an engine their list does not carry: no claim. */
export function signInRequired(instance: InstanceInfo | undefined, context: HealthContext): boolean {
  if (!instance) return false;
  if (!context.orgMode) return engineSignedOut(instance);
  const engine = context.myEngines?.find((candidate) => candidate.instanceId === instance.instanceId);
  return engine !== undefined && orgEngineState(engine) === "signInRequired";
}

/** [M-20261215-007] On an organization server, a model of the person's own
 * computer that this engine runs whatever their account on it: not
 * connected, or the organization's key not given to them. The one rule the
 * model menu keeps such an engine by (shared/local-model-engines.ts). */
export function runsWithoutAccount(instance: InstanceInfo, option: Pick<Option, "id" | "anthropic">, context: HealthContext): boolean {
  return context.orgMode && desktopRowRunsWithoutAccount(instance.driverKind, option.id)
    && localRowUnavailable(instance.driverKind, option.id, option.anthropic) === null;
}

/** [M-20261215-007] The engine carries at least one model of the person's
 * own computer it runs on no account of theirs: the menu keeps it for those
 * models alone, its own cloud models still need the person's account. */
export function keptForComputerModels(instance: InstanceInfo, context: HealthContext): boolean {
  return instance.models.options.some((option) => runsWithoutAccount(instance, option, context));
}

function isLocalOption(option: Option, orgMode: boolean, localIds: ReadonlySet<string>): boolean {
  return localIds.has(option.id) || Boolean(option.custom && isComputerRowId(option.id) && !orgMode);
}

/** Resolve a saved Codex id against the catalog, including catalogs that still send the qualified row. */
export function catalogModelId(instance: InstanceInfo | undefined, modelId: string): string {
  if (instance?.driverKind !== "codex") return modelId;
  const canonical = codexCatalogModelId(modelId);
  return canonical !== modelId && instance.models.options.some((option) => option.id === canonical) ? canonical : modelId;
}

/** Whether this model of this engine can run a turn now. */
export function modelUsable(instance: InstanceInfo, modelId: string, context: HealthContext): boolean {
  const id = catalogModelId(instance, modelId);
  const option = instance.models.options.find((candidate) => candidate.id === id);
  // [M-20261215-007] a model of the person's own computer needs no account
  // of theirs on the engine that runs it
  if (option && runsWithoutAccount(instance, option, context)) return engineAnswers(instance);
  if (!engineRuns(instance, context)) return false;
  if (!option) return false;
  const localRows = localModelRows(instance.models.options, context.orgMode);
  const localIds = new Set(localRows.map((row) => row.id));
  // #2963: a Perspicax model server's model (pi) runs with that server's
  // key, resolved per turn: no sign-in, never a model typed on this machine
  if (isModelServerOption(option)) return true;
  // #3085: a pi model the payer's key (or the organization's) pays for
  if (option.keyPaid === true) return true;
  // an organization server never offers its own custom models
  if (context.orgMode && option.custom && !localIds.has(option.id) && instance.access !== "api") return false;
  if (isLocalOption(option, context.orgMode, localIds)) {
    return !localIds.has(option.id) || localRowUnavailable(instance.driverKind, option.id, option.anthropic) === null;
  }
  // a cloud model needs a sign-in or a key (an organization's connected
  // engine pays with the person's or the organization's credentials)
  return !signInRequired(instance, context);
}

const automaticLocal = (instance: InstanceInfo, modelId: string): boolean => {
  const option = instance.models.options.find((candidate) => candidate.id === modelId);
  return option?.local === true || option?.localNetwork === true;
};

/** #6256: the model automatic selection would run. The catalog's reported
 * default, never a local row. Empty when this engine has nothing to auto-pick. */
export function automaticModelId(instance: InstanceInfo, context: HealthContext): string {
  const usable = (modelId: string) => modelId.trim() !== ""
    && !automaticLocal(instance, modelId)
    && modelUsable(instance, modelId, context);
  if (usable(instance.models.default)) return instance.models.default;
  return instance.models.options.find((option) => usable(option.id))?.id ?? "";
}

/** Every usable model, engines in the server's order, each engine's
 * default first. */
export function usableModels(instances: readonly InstanceInfo[], context: HealthContext): Array<{ instance: InstanceInfo; modelId: string }> {
  return instances.flatMap((instance) => {
    const ids = instance.models.options.map((option) => option.id);
    const ordered = [instance.models.default, ...ids.filter((id) => id !== instance.models.default)];
    return ordered.filter((id) => modelUsable(instance, id, context)).map((modelId) => ({ instance, modelId }));
  });
}

export type StartingModel =
  | { kind: "default"; selection: ModelSelection }
  | { kind: "auto"; selection: ModelSelection }
  | { kind: "first"; selection: ModelSelection }
  | { kind: "none"; selection: ModelSelection };

/**
 * The model a new bot starts on: the configured default when it works,
 * else Auto when at least one model works (and Auto is offered), else the
 * first model that works. None working keeps the default and says so.
 */
export function startingModel(configured: ModelSelection, instances: readonly InstanceInfo[], context: HealthContext & { autoOffered?: boolean }): StartingModel {
  const own = instances.find((instance) => instance.instanceId === configured.instanceId);
  if (own && modelUsable(own, configured.model, context)) return { kind: "default", selection: configured };
  // Automatic selection uses each catalog's reported default and skips local rows (#6256).
  const automatic = instances.flatMap((instance) => {
    const modelId = automaticModelId(instance, context);
    return modelId ? [{ instance, modelId }] : [];
  });
  if (automatic.length === 0) return { kind: "none", selection: configured };
  const first = automatic[0]!;
  const base = { instanceId: first.instance.instanceId, model: first.modelId };
  if (context.autoOffered !== false) return { kind: "auto", selection: { ...base, auto: true } };
  return { kind: "first", selection: base };
}

/** How long the engines' state counts as fresh for a background check. */
export const HEALTH_TTL_MS = 60_000;
let lastHealthCheck = 0;

/** Asks the store for the engines' state again unless it was asked within
 * HEALTH_TTL_MS. The store shares one request among callers. */
export function refreshModelHealth(refresh: () => Promise<void>, now: number = Date.now()): Promise<void> | null {
  if (now - lastHealthCheck < HEALTH_TTL_MS) return null;
  lastHealthCheck = now;
  return refresh().catch(() => {});
}

/** Tests only: forget the last check. */
export function resetModelHealthClock(): void {
  lastHealthCheck = 0;
}
