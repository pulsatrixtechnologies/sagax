// @ts-nocheck
/** autoEnginesFor (#1388). Pure move from server/index.ts. */
import { modelOn } from "../../shared/offered-models.ts";
import { goPlanKey } from "../usage/plan-usage-alerts.ts";
export type Host = Record<string, any>;

/** The rows of one engine Auto may pick by itself for an owner: never a
 * custom id, a model of this computer or a row of a server on this network
 * (D-20261119-027), only models still on for the organization and that
 * owner, and only what the workspace assigns. The turn's engines and the
 * answer published for a conversation on Auto both read this, so a picture
 * is accepted on the rows its turn can take. */
export function autoRows(host: Host, instance: Host, switches: unknown) {
  return instance.models.options.filter((option) => !option.custom && !option.local && !option.localNetwork && modelOn(switches, instance.instanceId, option.id) &&
    (!host.hostedModels || host.hostedModels.allows({ instanceId: instance.instanceId, model: option.id })));
}

/** #4900 / D-20261119-027: what the catalogue never ranks (a model of this
 * computer, a row of a server on this network, a model server's row, a
 * custom id) is never Auto's or a mode's to pick. Those rows stay listed
 * for a hand pick in All models only. Read beside autoRows wherever a
 * turn's own model is looked up (the turn, and the published answer). */
export function autoUnranked(host: Host, instance: Host, switches: unknown) {
  return instance.models.options.filter((option) => modelOn(switches, instance.instanceId, option.id) &&
    (option.custom || option.local || option.localNetwork || !host.autoCatalogLookup(instance.driverKind, option.id)) &&
    (!host.hostedModels || host.hostedModels.allows({ instanceId: instance.instanceId, model: option.id })))
    .map((option) => ({
      id: option.id,
      label: option.label || option.id,
      ...(option.contextWindow ? { contextWindow: option.contextWindow } : {}),
      ...(option.local ? { local: true as const } : {}),
      ...(option.localNetwork ? { localNetwork: true as const } : {}),
      ...(option.loaded ? { loaded: true as const } : {}),
      ...(option.images === true || option.images === false ? { images: option.images } : {}),
      // #5658: the levels the row announced, which the automatic effort is chosen among
      ...(option.effortLevels ? { effortLevels: option.effortLevels } : {}),
    }));
}

// Filter a copy before building the ranked, hand-picked and fast lists.
// Other providers on this same OpenCode login have independent allowances.
function availableInstance(host: Host, payer: string, instance: Host) {
  if (instance.driverKind !== "opencodeGo") return instance;
  const until = host.spentPlans?.get(goPlanKey(payer.toLowerCase(), instance.instanceId));
  if (!until || until <= Date.now()) return instance;
  const options = instance.models.options.filter(option => !option.id.startsWith("opencode-go/"));
  const fallback = instance.models.default?.startsWith("opencode-go/") ? "" : instance.models.default;
  return { ...instance, models: { ...instance.models, default: fallback, options } };
}

export function createAutoEnginesFor(getHost: () => Host): any {
/** `forCallBrain`: the engines whose local rows a call's brain may answer
 * with (server/voice/call-brain.ts). It answers in words only, with no tool,
 * workspace or approval, so the checks for moving a whole turn to another
 * engine do not apply, nor the engine's own sign-in probe (the brain asks the
 * model server itself, and a server that does not answer gives the line
 * back at once); every rule of the organization and the person does. */
function autoEnginesFor(bot: BotRecord, speaker: TurnSpeaker, guestConfined = false, excluded?: AutoModelExcluded[], forCallBrain = false, cachedOnly = false) {
  const host = getHost();
  const { approvalModeFor, engineProbes, isLoginDriver, modelSwitchNeedsAsk, resolveEngineAccess } = host;
  const base = host.registry.get(bot.modelSelection.instanceId);
  const mode = approvalModeFor(bot);
  const engines: AutoEngine[] = [];
  // Solo: which engines are signed in comes from the probe cache; a stale
  // or empty cache refreshes in the background and counts as unknown.
  // Publishing picture support must never start a probe.
  if (!cachedOnly && host.IDENTITY.kind !== "perspicax" && (!host.engineProbes.size || [...engineProbes.values()].some((probe) => Date.now() - probe.at > host.ENGINE_PROBE_TTL_MS))) {
    void host.probeEngines().catch(host.reportBackgroundError);
  }
  const payer = host.autoPayerKey(bot, speaker);
  for (const instance of host.registry.instances()) {
    // Another person's endpoint is never named, including in exclusions.
    if (!host.personalProviderInstances.visible(instance.instanceId, host.IDENTITY.kind === "perspicax" ? payer : "solo")) continue;
    const omit = (reason: AutoExclusionReason) => excluded?.push({ instanceId: instance.instanceId, engineLabel: host.engineDisplayName(instance), reason });
    if (!instance.enabled || host.providerInstancesChanging.has(instance.instanceId)) { omit("offline"); continue; }
    if (host.policyModelRefusal(instance)) { omit("policy"); continue; }
    // 2026-10-30: Auto picks only what the organization's list allows, even
    // when the person's own account could run another engine (that one is
    // picked by name, when the organization lets own accounts through).
    if (!host.consoleEngineAllowed(instance.instanceId)) { omit("adminOff"); continue; }
    // D-20261126-018: a provider the organization hid is no new pick; the
    // bot's own engine stays Auto's, unchanged
    if (instance.instanceId !== base?.instanceId && host.orgEngineHidden(instance.instanceId)) { omit("adminOff"); continue; }
    if (host.orgEngineTurnRefusal(bot, instance, speaker)) {
      const expired = payer && isLoginDriver(instance.driverKind) && host.engineLogins?.expired(payer, instance.driverKind, "primary", instance.instanceId);
      omit(expired ? "reconnect" : "credentials"); continue;
    }
    // A guest's turn on a Cloud home runs only on an engine that confines it.
    if (guestConfined && instance.adapter.capabilities.guestTurns !== "confined") { omit("capabilities"); continue; }
    const own = instance.instanceId === base?.instanceId;
    if (!own) {
      if (!base) { omit("capabilities"); continue; }
      if (!forCallBrain && modelSwitchNeedsAsk(mode, base.driverKind, instance.driverKind)) { omit("approval"); continue; }
      if (!forCallBrain && host.recoveryCapabilityError(
        { driverKind: base.driverKind, capabilities: base.adapter.capabilities },
        { driverKind: instance.driverKind, capabilities: instance.adapter.capabilities })) { omit("capabilities"); continue; }
      if (host.IDENTITY.kind === "perspicax") {
        if (instance.adapter.capabilities.withholdsHostTools !== true) { omit("capabilities"); continue; }
      } else if (!forCallBrain && host.engineProbes.get(instance.instanceId)?.ready !== true) {
        omit("offline"); continue;
      }
    }
    let via: AutoEngine["via"] = "server";
    if (host.IDENTITY.kind === "perspicax") {
      const plan = resolveEngineAccess(host.orgEngineInput(bot, instance, speaker));
      if (!plan.ok) {
        const expired = payer && isLoginDriver(instance.driverKind) && host.engineLogins?.expired(payer, instance.driverKind, "primary", instance.instanceId);
        omit(expired ? "reconnect" : "credentials"); continue;
      }
      via = plan.via;
    }
    // 2026-10-30 (lot 2): only models still on, for the organization and the bot's owner
    const switches = host.modelSwitchesFor(host.effectiveBotOwner(bot));
    for (const option of instance.models.options) {
      if (!modelOn(switches, instance.instanceId, option.id)) excluded?.push({ instanceId: instance.instanceId, engineLabel: host.engineDisplayName(instance), model: option.id, modelLabel: option.label || option.id, reason: "modelOff" });
    }
    const available = availableInstance(host, payer, instance);
    const options = autoRows(host, available, switches);
    // The bot's fast model (#1209): any row this engine lists, a local or
    // custom one included, when hosted models allow it.
    const fastWanted = bot.modelSelection.fast?.instanceId === instance.instanceId
      ? available.models.options.find((option) => option.id === bot.modelSelection.fast?.model && modelOn(switches, instance.instanceId, option.id) &&
        (!host.hostedModels || host.hostedModels.allows({ instanceId: instance.instanceId, model: option.id })))
      : undefined;
    // what the catalogue never ranks stays listed for a hand pick only (autoUnranked)
    const unranked = autoUnranked(host, available, switches);
    engines.push({
      instanceId: instance.instanceId,
      driverKind: instance.driverKind,
      displayName: host.engineDisplayName(instance),
      ...(fastWanted ? { fast: { id: fastWanted.id, label: fastWanted.label || fastWanted.id } } : {}),
      models: { default: available.models.default, options },
      ...(unranked.length ? { unranked } : {}),
      ...(instance.adapter.capabilities.effortLevels ? { effortLevels: instance.adapter.capabilities.effortLevels } : {}),
      ...(instance.adapter.capabilities.images === true ? { images: true } : {}),
      via
    });
  }
  return engines;

}
  return autoEnginesFor;
}
