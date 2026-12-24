// Model list sections for the picker window and composer menu (#1383).
import { localModelSubtext } from "@/lib/local-model-label";
import { isDesktopModelId, localModelRows, localRowUnavailable } from "@/lib/local-models";
import { isComputerRowId } from "../../../shared/local-model-engines";
import { modelOn } from "../../../shared/offered-models";
import { needsCli } from "../EngineSetup";
import type { ModelMenuRow, ModelMenuSection } from "../ModelMenu";
import { unavailableGroupReason, type ModelMenuAccount } from "@/lib/model-menu";
import { equivalentOfferedModel } from "../../../shared/payable-model";
import { t } from "@/lib/i18n";
import { orgEngineState, payerOrder } from "@/lib/model-payers";
import type { MyEngine } from "@/lib/perspicax-org";
import { favoriteKey } from "@/lib/model-favorites";
import { catalogModelId, engineRuns, keptForComputerModels, modelUsable, signInRequired } from "@/lib/model-health";
import { effortLabel } from "@/lib/effort-label";
import { formatTokens } from "@/lib/usage";
import { effortForModel, fastBaseOf, fastTwinOf, modelDefaultEffort } from "../../../shared/model-capabilities";
import type { InstanceInfo, ModelSelection, Bot } from "@/state/store";
import type { ModelSwitches } from "../../../shared/offered-models";
import type { ModelOption } from "./helpers";
import { modelLabel } from "./helpers";
import { providerCatalog } from "../../../shared/provider-catalog";
import { canonicalModelId, COMPUTER_PROVIDER_ID, providerOfInstance, providerOfModel, splitEngine, type ProviderRef } from "../../../shared/model-provider";
import { accountWords } from "../../../shared/model-accounts";
import { accountIdentityKey } from "../../../shared/account-identity";
import { autoOptimizeOf } from "../../../shared/model-auto-optimize";
import { isModelServerOption } from "../../../shared/model-server-option";
import type { EngineLimit } from "../../../shared/limit-reset";
import { accountHoldReasonKey, holdForModel, type AccountHoldMark } from "../../../shared/account-hold";

export type MyEnginesState = readonly MyEngine[] | null | undefined;

export interface ModelPickerSectionsInput {
  orgMode: boolean;
  accountModels: Map<string, ReadonlySet<string>>;
  selection: ModelSelection;
  switches: ModelSwitches;
  autoOn: boolean;
  follows: boolean | undefined;
  selectedVariantLabel: string | undefined;
  fallback: { instanceId: string; requested: string; actual: string; actualInstanceId?: string } | undefined;
  instances: readonly InstanceInfo[];
  selectable: InstanceInfo[];
  viewerLocal: boolean;
  /** Pick-only surfaces: a leading row (for example "Keep current model"). */
  keepRow?: ModelMenuRow;
  autoPreview: { modelLabel: string } | null | undefined;
  autoRecord: { modelLabel: string } | null | undefined;
  profile: Bot;
  botModelInstance: InstanceInfo | undefined;
  botModelName: string;
  health: { orgMode: boolean; myEngines: MyEnginesState };
  myEngines: MyEnginesState;
  ranOnName: (ran: { instanceId: string; actual: string; actualInstanceId?: string }) => string;
  /** #2106: starred model row keys, shown as a Favorites section in the flat list. */
  favoriteKeys?: readonly string[];
  /** Accounts refused for this person. Their models stay listed and gray. */
  holds?: readonly AccountHoldMark[];
  limits?: readonly EngineLimit[];
  /** Pick-only: drop a model this caller refuses. Absent: every row stays. */
  acceptModel?: (option: ModelOption) => boolean;
}

export interface ModelPickerSections {
  menuSections: ModelMenuSection[];
  /** The model picked by hand is turned off (whether or not Auto rides it):
   * the menu checks and names no such model. */
  selectedOff: boolean;
  /** The pick in use cannot be kept: the picker repairs it. */
  excluded: boolean;
  /** The bot's own model is turned off and the bot is not on Auto. */
  botModelOff: boolean;
  /** The model the repair starts from: the same engine when it has one. */
  replacement?: ModelSelection;
}

/** The rows above the engines: a keep row, Auto, and the bot's own model. */
function pickerTopRows(input: {
  keepRow: ModelMenuRow | undefined;
  viewerLocal: boolean;
  autoOn: boolean;
  autoPreview: { modelLabel: string } | null | undefined;
  autoRecord: { modelLabel: string } | null | undefined;
  selection: ModelSelection;
  follows: boolean | undefined;
  botModelOff: boolean;
  botOff: boolean;
  profile: Bot;
  botModelInstance: InstanceInfo | undefined;
  botModelName: string;
  health: { orgMode: boolean; myEngines: MyEnginesState };
}): ModelMenuRow[] {
  const {
    keepRow, viewerLocal, autoOn, autoPreview, autoRecord, selection, follows, botModelOff, botOff,
    profile, botModelInstance, botModelName, health,
  } = input;
  // #2106: Auto's detail names the Optimize preference (Intelligence / Balance / Cost).
  const autoShown = autoPreview ?? autoRecord;
  const optimize = autoOptimizeOf(selection.autoOptimize);
  const autoDetail = autoOn
    ? (autoShown ? `${t(`model.auto.optimize.${optimize}`)} · ${autoShown.modelLabel}` : t(`model.auto.optimize.${optimize}`))
    : t("model.auto.rowHint");
  return [
    ...(keepRow ? [keepRow] : []),
    ...(!viewerLocal ? [{
      key: "auto", kind: "auto" as const, label: t("model.auto.label"), current: autoOn,
      detail: autoDetail,
    }] : []),
    // A turned-off model is not offered through the bot either; on Auto the
    // bot's row says Auto rather than the model Auto was started from.
    ...(follows !== undefined && !botModelOff ? [{
      key: "follow", kind: "follow" as const, label: t("model.useBotModel", { name: profile.name }),
      detail: botOff ? t("model.auto.label") : modelLabel(botModelInstance, profile.modelSelection.model),
      keywords: botOff ? undefined : botModelName, current: follows,
      warning: !botOff && botModelInstance && !modelUsable(botModelInstance, profile.modelSelection.model, health) ? t("model.notResponding") : undefined,
    }] : []),
  ];
}

export function buildModelPickerSections(input: ModelPickerSectionsInput): ModelPickerSections {
  const {
    orgMode, accountModels, selection: savedSelection, switches, autoOn, follows, selectedVariantLabel,
    fallback, instances, selectable, viewerLocal, keepRow, autoPreview, autoRecord, profile,
    botModelInstance, botModelName, health, myEngines, ranOnName, favoriteKeys = [], holds, limits = [],
  } = input;
  const selectedInstance = instances.find((instance) => instance.instanceId === savedSelection.instanceId);
  const selection = { ...savedSelection, model: catalogModelId(selectedInstance, savedSelection.model) };
  const blockedAccounts = new Set(limits.filter((limit) => limit.blocked).map((limit) => limit.engine));
  const connectionReason = (instance: InstanceInfo) => signInRequired(instance, health) ? t("model.account.signedOut")
    : !engineRuns(instance, health) ? t("model.notResponding") : undefined;
  const heldReason = (instance: InstanceInfo, option: ModelOption, local: boolean): string | undefined => {
    if (local || isModelServerOption(option) || option.keyPaid) return undefined;
    const hold = holdForModel(holds ?? [], instance.instanceId, option.id);
    return hold ? t(accountHoldReasonKey(hold.kind))
      : blockedAccounts.has(instance.instanceId) ? t("model.auto.exclude.limit") : undefined;
  };

  // An engine's models under two headings. Local: models on this machine
  // (solo) or on the person's own computer (organization server), and a
  // local server's models (`server::model`). Cloud: everything else the
  // engine offers. On an organization server the server's own custom models
  // are never listed, except an OpenAI-compatible server's own list
  // (2026-10-30: Azure AI Foundry, vLLM, a gateway: what its /models
  // answers is that provider's catalog, not a model typed on this machine).
  // Keep a signed-out account's known models so the menu can show why they
  // are unavailable. Custom IDs still need a valid source.
  const catalogOf = (instance: InstanceInfo) => {
    const options = instance.models.options;
    const localRows = localModelRows(options, orgMode);
    const localIds = new Set(localRows.map((option) => option.id));
    const isLocal = (option: ModelOption) => localIds.has(option.id) || Boolean(option.custom && isComputerRowId(option.id));
    // The person's own session lists fewer models than the server's catalog
    // (#1154): a model it cannot run is not offered, except the one already
    // picked, which stays and says so (modelRow's warning).
    const mine = orgMode ? accountModels.get(instance.instanceId) : undefined;
    const runnable = (option: ModelOption) => (!mine || option.custom || mine.has(option.id)
      || (instance.instanceId === selection.instanceId && option.id === selection.model))
      && modelOn(switches, instance.instanceId, option.id);
    const endpointList = instance.driverKind === "openai-compat";
    // #2963: a Perspicax model server's models (pi, `px-org-*` / `px-own-*`)
    // are offered everywhere: the server resolves their key per turn.
    const offered = (orgMode ? options.filter((option) => !option.custom || isDesktopModelId(option.id)
      || isModelServerOption(option)
      // #3085: a pi model a key of the person (or the organization's) pays for
      || option.keyPaid === true
      || (endpointList && !option.local && !option.id.includes("::"))) : options).filter(runnable).filter((option) => input.acceptModel?.(option) !== false);
    const localOptions = offered.filter(isLocal);
    const signInFirst = !orgMode && signInRequired(instance, health);
    const knownCloud = (option: ModelOption) => !signInFirst || !option.custom || isModelServerOption(option) || option.keyPaid;
    const unavailable = (id: string): string | undefined => {
      if (!localIds.has(id)) return undefined;
      const reason = localRowUnavailable(instance.driverKind, id, localRows.find((option) => option.id === id)?.anthropic);
      if (!reason) return undefined;
      return reason === "anthropic" ? t("model.localUnavailable.anthropic") : t("model.localUnavailable.engine", { engine: instance.displayName });
    };
    return {
      cloud: offered.filter((option) => !isLocal(option) && knownCloud(option)),
      // Loaded local models first, as the old local list did.
      local: [...localOptions.filter((option) => option.loaded), ...localOptions.filter((option) => !option.loaded)],
      unavailable,
    };
  };

  // A row reads "name" then, muted, what a pick would run it with: the
  // effort kept on the same engine, the variant of the current model, Fast.
  // #4329: the provider's heading names where the model comes from (a
  // vendor, a server, this computer), so the row does not. In a thread, the bot's own model is the
  // row above the engines ("<bot>'s model"), not a tag here.
  // The effort shown is the one a pick would run (Cursor's "Grok 4.7 High"):
  // the level kept when this model takes it, else the model's own default.
  // A folded row (`twin`) stands for a model and its fast twin and says
  // Fast while the bot runs the twin.
  const modelRow = (instance: InstanceInfo, option: ModelOption, local: boolean, unavailable: string | undefined, twin?: ModelOption): ModelMenuRow => {
    const sameEngine = instance.instanceId === selection.instanceId;
    const onTwin = Boolean(twin && sameEngine && selection.model === twin.id);
    const runs = onTwin && twin ? twin : option;
    const heldLine = unavailable ? undefined : heldReason(instance, runs, local);
    const current = !autoOn && follows !== true && sameEngine && selection.model === runs.id;
    const variant = sameEngine && selection.model === runs.id ? selectedVariantLabel : undefined;
    // The engine ran the last turn on another model than this pick: say so on the row.
    const ranOn = sameEngine && fallback?.requested === runs.id ? fallback : undefined;
    const mine = orgMode ? accountModels.get(instance.instanceId) : undefined;
    const notMine = Boolean(mine && !option.custom && !mine.has(runs.id));
    // #1154: the model the person's turns use instead (the server's same rule).
    const insteadId = notMine && mine ? equivalentOfferedModel(runs.id, [...mine]) : null;
    const instead = insteadId ? instance.models.options.find((o) => o.id === insteadId)?.label ?? insteadId : null;
    const levels = instance.capabilities?.effortLevels;
    const effortLevel = instance.capabilities?.modelVariants ? undefined
      : effortForModel(sameEngine ? selection.effort : undefined, runs, levels) ?? modelDefaultEffort(runs, levels);
    const runsWith = [variant ?? (effortLevel ? effortLabel(effortLevel) : undefined), onTwin ? t("model.fastTag") : undefined].filter(Boolean).join(" ");
    const detail = runsWith || undefined;
    return {
      key: favoriteKey(instance.instanceId, option.id),
      kind: "model",
      instanceId: instance.instanceId,
      modelId: runs.id,
      label: option.label,
      detail,
      subtext: local ? localModelSubtext(option) : undefined,
      description: option.contextWindow ? `${t("model.settings.context")} ${formatTokens(option.contextWindow)}` : undefined,
      title: [option.label, detail, runs.id].filter(Boolean).join(" · "),
      tags: [
        option.id === instance.models.default ? t("model.defaultTag") : undefined,
        option.loaded ? t("model.loadedTag") : undefined,
      ].filter((tag): tag is string => Boolean(tag)),
      current,
      unavailable: unavailable ?? heldLine,
      ...(heldLine ? { accountHeld: true } : {}),
      ...(ranOn ? { warning: t("model.ranOn", { model: ranOnName(ranOn) }) }
        : notMine ? { warning: instead ? t("model.notOnAccountRunsOn", { model: instead }) : t("model.notOnAccount") } : {}),
      keywords: [instance.displayName, twin?.label, twin?.id].filter(Boolean).join(" "),
    };
  };
  // A fast twin rides its model's row (the menu has the Fast switch).
  const rowsOf = (instance: InstanceInfo) => {
    const catalog = catalogOf(instance);
    const options = [...catalog.cloud, ...catalog.local];
    const shown = (option: ModelOption) => !fastBaseOf(options, option.id);
    const twinOf = (option: ModelOption) => {
      const id = fastTwinOf(options, option.id);
      return id ? options.find((candidate) => candidate.id === id) : undefined;
    };
    return {
      cloud: catalog.cloud.filter(shown).map((option) => modelRow(instance, option, false, undefined, twinOf(option))),
      local: catalog.local.filter(shown).map((option) => modelRow(instance, option, true, catalog.unavailable(option.id), twinOf(option))),
    };
  };

  const botOff = !modelOn(switches, profile.modelSelection.instanceId, profile.modelSelection.model);
  const botModelOff = botOff && profile.modelSelection.auto !== true;

  // Auto (the bot's choice; a shared bot's viewer pins their own model, the
  // owner's Auto stays the owner's) and, in a thread, the bot's own model.
  const topRows = pickerTopRows({
    keepRow, viewerLocal, autoOn, autoPreview, autoRecord, selection, follows, botModelOff, botOff,
    profile, botModelInstance, botModelName, health,
  });

  // The menu lists every engine the bot can use: its own first, then the
  // others the server allows. An engine to install or blocked by a policy
  // stays out; on an organization server an engine nothing pays for yet
  // stays out too, unless it is the bot's or it runs models of the person's
  // own computer, kept for those alone [M-20261215-007].
  const menuInstances = [
    ...selectable.filter((instance) => instance.instanceId === selection.instanceId),
    ...selectable.filter((instance) => instance.instanceId !== selection.instanceId),
  ].filter((instance) => {
    if (instance.policy || needsCli(instance)) return false;
    if (!orgMode || instance.instanceId === selection.instanceId) return true;
    const engine = myEngines?.find((candidate) => candidate.instanceId === instance.instanceId);
    return !engine || orgEngineState(engine) === "connected" || keptForComputerModels(instance, health);
  });
  // The bot's own engine when it cannot run (not installed, blocked): the
  // composer's menu still shows the model in use, with its warning.
  const currentEngineHidden = autoOn || follows === true ? [] : selectable.filter((instance) =>
    instance.instanceId === selection.instanceId && !menuInstances.includes(instance) && !engineRuns(instance, health));
  const engines = [...currentEngineHidden, ...menuInstances];

  // #4329 lot 3: the menu is grouped by provider (shared/model-provider.ts,
  // the one grouping), in the provider catalog's order. Each engine's rows
  // land under the provider that gives the model: a vendor's tool and its
  // API key under the vendor, a pi or OpenCode row under the vendor before
  // the slash of its id, a server added by address under its own name, a
  // model of this computer under "This computer" whatever engine runs it.
  // The accounts and engines of one provider are pooled: one model is one
  // row, the others ride on it as its alternatives ("Runs with").
  const catalog = providerCatalog({ instances: engines, place: orgMode ? "organization" : "solo" });
  const order = catalog.providers.map((provider) => provider.id);
  // M-20261119-015: the "Special access" badge is the catalog's verdict
  // (shared/provider-catalog.ts onlyAccount: the one CONNECTED sign-in whose
  // own list offers the model), never the rows shown now: a signed-out
  // account kept for the bot's model, or one not responding, lists no model
  // of the other account as its alone.
  const onlyAccountOf = new Map(catalog.providers.flatMap((provider) => provider.models
    .flatMap((model) => (model.onlyAccount ? [[`${provider.id}\u0000${model.id}`, model.onlyAccount] as const] : []))));
  const computer: ProviderRef = { id: COMPUTER_PROVIDER_ID, label: t("model.computerProvider"), kind: "computer" };
  const localTag = t("model.localGroup");
  interface Pool { ref: ProviderRef; models: Map<string, ModelMenuRow[]>; instances: InstanceInfo[] }
  const pools = new Map<string, Pool>();
  const selectedOption = selectedInstance?.models.options.find(option => option.id === selection.model);
  const selectedOff = !modelOn(switches, selection.instanceId, selection.model);
  // A selection that rides Auto is left alone: the server keeps it (applyModelSwitches).
  const excluded = !autoOn && selection.auto !== true
    && (selectedOff || Boolean(selectedOption && input.acceptModel?.(selectedOption) === false));
  // A thread with its own model starts from the bot's engine when the bot's model is off too.
  const preferred = follows === false && botModelOff
    ? engines.find((instance) => instance.instanceId === profile.modelSelection.instanceId) : selectedInstance;
  let replacementRow: ModelMenuRow | undefined;
  // the vendor's own engines first, so a model reads as its vendor names it
  const byRole = [...engines].sort((a, b) => Number(splitEngine(a.driverKind)) - Number(splitEngine(b.driverKind)));
  for (const instance of byRole) {
    const { cloud, local } = rowsOf(instance);
    const rows = [...cloud, ...local];
    const localKeys = new Set(local.map((row) => row.key));
    const ownCurrent = !autoOn && follows !== true && instance.instanceId === selection.instanceId;
    const runsOf = (row: ModelMenuRow) => row.modelId !== undefined && modelUsable(instance, row.modelId, health);
    // Keep the current account's diagnostic rows. Other accounts contribute
    // only runnable choices, including local models independent of sign-in.
    const signedOut = instance.instanceId === selection.instanceId && signInRequired(instance, health);
    const connection = connectionReason(instance);
    const shown = rows.filter((row) => (row.current && ownCurrent) || runsOf(row)
      || (signedOut && (!row.unavailable || row.accountHeld)));
    if (ownCurrent && !excluded && selectedOption && !shown.some((row) => row.current)) {
      shown.unshift(modelRow(instance, selectedOption, false, undefined));
    }
    for (const row of shown) {
      const responds = runsOf(row);
      const unavailable = row.unavailable ?? (responds ? undefined : connection);
      const marked = { ...row, unavailable,
        ...(unavailable && (row.accountHeld || !row.unavailable) ? { accountHeld: true } : {}),
        ...(row.current && !responds ? { warning: t("model.notResponding") } : {}),
      };
      const option = instance.models.options.find((candidate) => favoriteKey(instance.instanceId, candidate.id) === row.key)
        ?? instance.models.options.find((candidate) => candidate.id === row.modelId)
        ?? { id: row.modelId ?? row.key, label: row.label };
      const isLocal = localKeys.has(row.key);
      const ref = isLocal ? computer : providerOfModel(instance, option);
      const id = isLocal ? option.id : canonicalModelId(instance, option);
      let pool = pools.get(ref.id);
      if (!pool) {
        pool = { ref, models: new Map(), instances: [] };
        pools.set(ref.id, pool);
      }
      if (!pool.instances.includes(instance)) pool.instances.push(instance);
      // the provider's heading already says Local
      const entry: ModelMenuRow = { ...marked, harness: instance.driverKind,
        ...(isLocal ? { tags: marked.tags?.filter((tag) => tag !== localTag && tag.toLowerCase() !== "local") } : {}) };
      // Choose among the rows the person can actually pick, preferring the same engine.
      if (excluded && responds && !unavailable && menuInstances.includes(instance)
        && (!replacementRow || (instance === preferred && replacementRow.instanceId !== instance.instanceId))) {
        replacementRow = entry;
      }
      const same = pool.models.get(id);
      if (same) same.push(entry);
      else pool.models.set(id, [entry]);
    }
  }
  // The row a model is drawn with: the one in use, else the one on the bot's
  // engine, else one on the same kind of engine (a pick keeps what runs the
  // bot), else the vendor's own engine.
  const selectedDriver = selectedInstance?.driverKind;
  const lead = (candidates: readonly ModelMenuRow[]): ModelMenuRow => {
    const usable = candidates.filter((row) => !row.unavailable);
    const choices = usable.length ? usable : candidates;
    return candidates.find((row) => row.current)
      ?? choices.find((row) => row.instanceId === selection.instanceId)
      ?? (selectedDriver ? choices.find((row) => row.harness === selectedDriver) : undefined)
      ?? choices[0]!;
  };
  const rank = (id: string) => {
    const at = order.indexOf(id);
    return at < 0 ? order.length : at;
  };
  // M-20261119-015: each account of a provider lists its own models. While
  // the provider has two or more accounts here, every row says the account it
  // runs on, a model several offer can move to another one (the "Account"
  // line), and a model only one of the sign-in accounts offers wears
  // "Special access" (shared/model-accounts.ts).
  // The accounts are the sign-ins of one tool (several Claude accounts,
  // several ChatGPT plans), never two tools of one sign-in (Codex and the
  // ChatGPT plan), and, beside them, the provider's keys.
  const signInKind = (instance: InstanceInfo) => (instance.access === "api" || instance.access === "custom" ? undefined
    : `${instance.driverKind}:${instance.snapshot.chatgptPlan ? "plan" : "tool"}`);
  const accountsOf = (pool: Pool): { signIns: InstanceInfo[]; all: InstanceInfo[] } => {
    if (pool.ref.kind !== "vendor") return { signIns: [], all: [] };
    const own = pool.instances.filter((instance) => providerOfInstance(instance)?.id === pool.ref.id);
    const kinds = new Map<string, InstanceInfo[]>();
    for (const instance of own) {
      const kind = signInKind(instance);
      if (kind) kinds.set(kind, [...(kinds.get(kind) ?? []), instance]);
    }
    const signIns = [...kinds.values()].filter((group) => group.length > 1).flat();
    return { signIns, all: signIns.length ? [...signIns, ...own.filter((instance) => instance.access === "api")] : [] };
  };
  const withAccounts = (pool: Pool, modelId: string, candidates: readonly ModelMenuRow[], accountId: (id: string) => string): ModelMenuRow[] => {
    const { signIns, all: accounts } = accountsOf(pool);
    if (new Set(signIns.map((instance) => accountId(instance.instanceId))).size < 2) return [...candidates];
    const words = (instance: InstanceInfo) => accountWords({ displayName: instance.displayName, email: instance.snapshot.account?.email }, pool.ref.label)
      ?? (instance.access === "api" ? t("model.simple.apiKey") : t("providers.account.numbered", { number: accounts.indexOf(instance) + 1 }));
    const named = candidates.map((row) => {
      const instance = accounts.find((candidate) => candidate.instanceId === row.instanceId);
      return instance ? { ...row, account: words(instance) } : row;
    });
    const only = onlyAccountOf.get(`${pool.ref.id}\u0000${modelId}`);
    return only ? named.map((row) => row.instanceId === only
      ? { ...row, badge: { label: t("model.specialAccess"), title: t("model.specialAccessHint", { account: row.account ?? "" }) } }
      : row) : named;
  };
  // #5088: the Manual list groups a provider's rows by the account (an
  // engine's sign-in or key) each runs on, with the state of the ones that
  // cannot run: every account of the person, a signed-out one included.
  const accountListOf = (pool: Pool): ModelMenuAccount[] | undefined => {
    const own = engines.filter((instance) => pool.instances.includes(instance)
      || (pool.ref.kind === "vendor" && providerOfInstance(instance)?.id === pool.ref.id));
    const ordered = [...own.filter((instance) => instance.instanceId === selection.instanceId), ...own.filter((instance) => instance.instanceId !== selection.instanceId)];
    const models = [...pool.models.values()].flat();
    const mine = new Map(myEngines?.map((engine) => [engine.instanceId, engine]));
    const groups = new Map<string, InstanceInfo[]>();
    for (const instance of ordered) {
      const vendor = pool.ref.kind === "vendor" && providerOfInstance(instance)?.id === pool.ref.id;
      // On an organization server the snapshot may be the server's own
      // sign-in. Use the viewer's explicit shared sign-in there.
      const key = vendor
        ? accountIdentityKey({ instanceId: instance.instanceId, email: instance.snapshot.account?.email, sharesSignInWith: mine.get(instance.instanceId)?.sharesSignInWith, orgMode })
        : `instance:${instance.instanceId}`;
      const group = groups.get(key);
      if (group) group.push(instance);
      else groups.set(key, [instance]);
    }
    const payer = (instance: InstanceInfo): string => {
      const engine = orgMode ? mine.get(instance.instanceId) : undefined;
      const current = engine && payerOrder(engine).current;
      if (current === "org-key") return t("botPanel.activity.via.orgKey");
      if (current === "key") return t("botPanel.activity.via.speakerKey");
      if (!current && (instance.access === "api" || instance.snapshot.account?.method === "api-key" || instance.snapshot.billing === "metered")) {
        return t("model.simple.apiKey");
      }
      return t("botPanel.activity.via.subscription");
    };
    const accounts = [...groups.values()].map((group, index): ModelMenuAccount => {
      const instance = group[0]!;
      const state = unavailableGroupReason(group.map((entry) => {
        const rows = models.filter((row) => row.instanceId === entry.instanceId);
        return rows.length ? unavailableGroupReason(rows.map((row) => row.unavailable)) : connectionReason(entry);
      }));
      const name = accountWords({ displayName: instance.displayName, email: instance.snapshot.account?.email }, pool.ref.label)
        ?? group.map((entry) => entry.snapshot.account?.email?.trim()).find(Boolean)
        ?? (instance.access === "api" ? t("model.simple.apiKey") : groups.size > 1 ? t("providers.account.numbered", { number: index + 1 }) : instance.displayName);
      const payers = group.length > 1 ? group.map(payer) : [];
      const distinct = [...new Set(payers)];
      const label = distinct.length > 1 ? `${name} · ${distinct.join(" / ")}` : name;
      const routes = group.length > 1
        ? new Map(group.map((entry, i) => [entry.instanceId, distinct.length > 1 ? payers[i]! : ""]))
        : undefined;
      return { instanceId: instance.instanceId, label, routes, ...(state ? { state } : {}) };
    });
    return accounts.length > 1 || accounts.some((account) => account.state || account.routes) ? accounts : undefined;
  };
  const providerSections: ModelMenuSection[] = [...pools.values()]
    .sort((a, b) => rank(a.ref.id) - rank(b.ref.id))
    .map((pool) => {
      const accounts = accountListOf(pool);
      const ids = new Map(accounts?.flatMap((account) => [...(account.routes?.keys() ?? [])]
        .map((instanceId) => [instanceId, account.instanceId] as const)));
      const accountId = (id: string) => ids.get(id) ?? id;
      return {
        key: pool.ref.id,
        label: pool.ref.label,
        // every account behind it waits for a sign-in: the person's own
        // verdict, the one Providers says (M-20261129-085); this computer's
        // models need none [M-20261215-007]
        note: pool.ref.kind !== "computer" && pool.instances.every((instance) => signInRequired(instance, health)) ? t("model.signInRequired") : undefined,
        ...(accounts ? { accounts } : {}),
        rows: [...pool.models.entries()].map(([modelId, pooled]) => {
          const candidates = withAccounts(pool, modelId, pooled, accountId);
          const shownRow = lead(candidates);
          const others = candidates.filter((row) => row !== shownRow);
          if (others.length === 0) return shownRow;
          // The same model on each account, the one a pick takes first.
          const onAccounts = new Map<string, ModelMenuRow>();
          for (const row of [shownRow, ...others]) {
            if (!row.account || !row.instanceId) continue;
            const id = accountId(row.instanceId);
            const previous = onAccounts.get(id);
            if (!previous || (!previous.current && previous.unavailable && !row.unavailable)) onAccounts.set(id, row);
          }
          return {
            ...shownRow,
            alternatives: others,
            ...(onAccounts.size > 1 && shownRow.account !== undefined ? { accountRows: [...onAccounts.values()] } : {}),
            keywords: [shownRow.keywords, ...others.map((row) => row.keywords)].filter(Boolean).join(" "),
          };
        }),
      };
    })
    .filter((section) => section.rows.length > 0);

  // #2106: Favorites sit under Auto in the same list. A model starred on
  // an engine now pooled under another row still shows, as starred.
  const shownRows = providerSections.flatMap((section) => section.rows);
  const pooledRows = shownRows.flatMap((row) => row.alternatives ?? []);
  const favoriteRows = favoriteKeys.flatMap((key) => [...shownRows, ...pooledRows].filter((row) => row.key === key).slice(0, 1));
  const menuSections: ModelMenuSection[] = [
    { key: "top", rows: topRows },
    ...(favoriteRows.length > 0 ? [{ key: "favorites", label: t("model.favorites"), rows: favoriteRows }] : []),
    ...providerSections,
  ];

  const replacement = replacementRow?.instanceId && replacementRow.modelId
    ? { instanceId: replacementRow.instanceId, model: replacementRow.modelId } : undefined;
  return { menuSections, selectedOff, excluded, botModelOff, replacement };
}
