// Settings > Models > Active models (2026-10-30, "Providers, models and
// voice", lot 2): one switch per model, grouped by provider. Two levels:
// what the organization turned off in Perspicax (greyed here, with the
// reason, changed there only) and what the person turns off for their own
// bots, Auto and voice (shared/offered-models.ts, GET/PUT /api/me/models).
// A model nobody turned off is on, a new one included. Ids stay out of
// sight: each row names the model, "Copy the identifier" is not needed here
// (the provider's row on Providers has it).
//
// #4329 lot 4: the folds are the providers of the shared catalog
// (shared/provider-catalog.ts), with the names and the order of the
// Providers list and the model menu, never one fold per engine. A model
// sits once under the provider that gives it, and its one switch writes the
// stored key of every engine that runs it. A server added by address (pi's
// model servers included) is a provider fold of its own name.
import { useEffect, useMemo, useState } from "react";
import { Search, Server } from "lucide-react";

import { api, type InstanceInfo } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useOfferedInstances } from "@/lib/offered-instances";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { canEditConfig } from "@/lib/viewer";
import type { HarnessPlace } from "../../../shared/harness-matrix";
import { isComputerModel, providerOfInstance } from "../../../shared/model-provider";
import { modelKeys, modelOffer, modelOfferAcross, switchedModelKeys, type ModelSwitches } from "../../../shared/offered-models";
import { cleanSummaryModel, providerSummaryChoice, rowModelWrites, summaryCatalogWriters, summaryChoiceOnList, type SummaryListRow, type SummaryMarks, type SummaryModel } from "../../../shared/summary-choice";
import { providerCatalog, type CatalogEngine, type CatalogProviderKind } from "../../../shared/provider-catalog";
import { toolTestKey } from "../../../shared/model-tool-test";
import { ModelToolTest, type useToolTests } from "./ModelToolTest";
import { engineReady } from "../EngineLibrary";
import { ShowMoreFold } from "../ShowMoreFold";
import { InstanceProviderMark } from "../ProviderIcons";
import { FIELD, FoldRow, HelpTip, SettingsGroup, SettingsIconTile, Switch } from "../SettingsPrimitives";

export interface SummaryRow extends SummaryListRow {
  label: string;
}

/** Every model on the one provider list that can write a summary. Local models lead. */
export function summaryRowsOf(instances: readonly (SummaryMarks & { instanceId: string; models?: { options?: ReadonlyArray<{ id: string; label?: string; local?: boolean }> } })[]): SummaryRow[] {
  const writers = new Set(summaryCatalogWriters(instances).map((row) => `${row.instanceId}/${row.model}`));
  const rows: SummaryRow[] = [];
  for (const instance of instances) {
    for (const option of instance.models?.options ?? []) {
      if (!writers.has(`${instance.instanceId}/${option.id}`)) continue;
      rows.push({
        instanceId: instance.instanceId,
        model: option.id,
        label: option.label || option.id,
        local: isComputerModel(option),
        list: "providers",
      });
    }
  }
  return providerSummaryChoice(rows, null).rows;
}

/** Pressing the chosen model again clears it. */
export function summaryToggle(current: SummaryModel | null, next: SummaryModel): SummaryModel | null {
  if (current && current.instanceId === next.instanceId && current.model === next.model) return null;
  return next;
}

export { providerSummaryChoice };

/** The rows a group lists: an engine's own models, never a model of this
 * computer grafted on it (those are Providers > This computer). */
export function switchableModels(instance: Pick<InstanceInfo, "models">): Array<{ id: string; label: string }> {
  return (instance.models?.options ?? []).filter((option) => !option.local && !option.id.includes("::")).map((option) => ({ id: option.id, label: option.label || option.id }));
}

/** On / total for a group's count. */
export function onCount(instanceId: string, models: ReadonlyArray<{ id: string }>, switches: ModelSwitches): number {
  return models.filter((model) => modelOffer(switches, instanceId, model.id) === "on").length;
}

/** The person's list after one switch: one key, or every key of a model. */
export function toggledList(mine: readonly string[], key: string | readonly string[], on: boolean): string[] {
  return switchedModelKeys(mine, typeof key === "string" ? [key] : key, on);
}

export interface ActiveModel {
  /** Canonical id (shared/model-provider.ts). */
  id: string;
  label: string;
  /** The engines that run it now, and their stored keys. `canWrite` is the
   * viewer row's summary eligibility for this model (rowModelWrites). Absent
   * on an older server: eligible. */
  engines: Array<CatalogEngine & { canWrite?: boolean }>;
  keys: string[];
}

/** The first engine on this model that may write a summary. A chat-only
 * engine is skipped. None qualify: the mark stays hidden. */
export function summaryMarkTarget<T extends { instanceId: string; model: string; canWrite?: boolean }>(engines: readonly T[]): T | null {
  return engines.find((engine) => engine.canWrite !== false) ?? null;
}

export interface ActiveProvider {
  /** The catalog's provider id, never shown. */
  id: string;
  label: string;
  kind: CatalogProviderKind;
  /** The engine whose mark the row shows, when the provider has one of its own. */
  markInstanceId?: string;
  models: ActiveModel[];
}

/**
 * The folds of Active models: the catalog's providers in its order, each
 * with the models an engine can run now (an engine that is not ready
 * lists none here), this computer's models left to Providers > This
 * computer. Every instance still goes into the catalog, so a provider's
 * place matches the Providers list.
 */
export function activeModelProviders(instances: readonly (InstanceInfo & SummaryMarks)[], place: HarnessPlace, ready: (instance: InstanceInfo) => boolean = engineReady, includeComputer = false): ActiveProvider[] {
  const catalog = providerCatalog({
    place,
    instances: instances.map((instance) => ({
      ...instance,
      models: { ...instance.models, options: (instance.models?.options ?? []).filter(option =>
        isComputerModel(option) ? includeComputer && instance.snapshot.state === "available" : ready(instance) && !option.id.includes("::")) },
    })),
  });
  return catalog.providers.filter((provider) => (includeComputer || provider.kind !== "computer") && provider.models.length > 0).map((provider) => ({
    id: provider.id,
    label: provider.label,
    kind: provider.kind,
    markInstanceId: instances.find((instance) => providerOfInstance(instance)?.id === provider.id)?.instanceId,
    models: provider.models.map((model) => ({
      id: model.id,
      label: model.label,
      engines: model.engines.map((engine) => {
        const source = instances.find((instance) => instance.instanceId === engine.instanceId);
        return typeof source?.canWrite === "boolean" ? { ...engine, canWrite: rowModelWrites(source, engine.model) } : engine;
      }),
      keys: modelKeys(model.engines),
    })),
  }));
}

const SEARCH_FROM = 12;
/** The rows a provider's list shows folded; the rest sit under "Show N more". A search lists every match. */
export const MODELS_SHOWN = 3;

const SUMMARY_MARK = "shrink-0 rounded-full border border-hairline/40 px-2 py-0.5 text-[12px] text-ink-secondary hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:border-accent/60 aria-pressed:bg-control aria-pressed:text-ink";

function SummaryMark({ name, target, pressed, disabled, onChoose }: {
  name: string;
  target: SummaryModel;
  pressed: boolean;
  disabled: boolean;
  onChoose: (next: SummaryModel | null) => void;
}) {
  return (
    <button type="button" data-summary-choice={target.model} aria-pressed={pressed} disabled={disabled}
      aria-label={t("summaryChoice.row", { name })}
      onClick={() => onChoose(pressed ? null : target)}
      className={SUMMARY_MARK}>
      {pressed ? t("summaryChoice.current") : t("summaryChoice.mark")}
    </button>
  );
}

function SummaryEngineMark({ name, engines, summary, disabled }: {
  name: string;
  engines: ReadonlyArray<{ instanceId: string; model: string; canWrite?: boolean }>;
  summary?: SummaryControl;
  disabled: boolean;
}) {
  if (!summary || summary.refused === "second-picker") return null;
  const writer = summaryMarkTarget(engines);
  if (!writer) return null;
  return (
    <SummaryMark
      name={name}
      target={{ instanceId: writer.instanceId, model: writer.model }}
      pressed={summary.choice?.instanceId === writer.instanceId && summary.choice?.model === writer.model}
      disabled={disabled}
      onChoose={summary.onChoose}
    />
  );
}

/** The one heading for the summary choice, on the list that already holds the models. */
export function SummaryChoiceHeading({ refused }: { refused?: "off-list" | "second-picker" | null }) {
  return (
    <div data-summary-choice-heading="" className="flex flex-col gap-0.5 px-3.5 py-1.5">
      <p className="text-[13px] text-ink">{t("summaryChoice.label")}</p>
      <p className="text-[12px] leading-4 text-ink-secondary">{t("summaryChoice.smallTasks")}</p>
      <p className="text-[12px] leading-4 text-ink-secondary">{t("summaryChoice.help")}</p>
      {refused === "off-list" && <p data-summary-refused="off-list" className="text-[12px] leading-4 text-ink-secondary">{t("summaryChoice.offList")}</p>}
      {refused === "second-picker" && <p data-summary-refused="second-picker" className="text-[12px] leading-4 text-ink-secondary">{t("summaryChoice.secondPicker")}</p>}
    </div>
  );
}

/** Local models lead the same list. A summary mark only: their on/off switch stays where it already is. */
export function SummaryLeading({ rows, choice, onChoose, disabled }: {
  rows: readonly SummaryRow[];
  choice: SummaryModel | null;
  onChoose: (next: SummaryModel | null) => void;
  disabled: boolean;
}) {
  if (!rows.length) return null;
  return (
    <div data-summary-leading="" className="flex flex-col gap-1 px-3.5 py-1">
      {rows.map((row) => {
        const target = { instanceId: row.instanceId, model: row.model };
        const pressed = choice?.instanceId === row.instanceId && choice.model === row.model;
        return (
          <div key={`${row.instanceId}/${row.model}`} className="flex min-h-[36px] items-center justify-between gap-3">
            <span className="min-w-0 truncate text-[13px] text-ink">{row.label}</span>
            <SummaryMark name={row.label} target={target} pressed={pressed} disabled={disabled} onChoose={onChoose} />
          </div>
        );
      })}
    </div>
  );
}

export interface SummaryControl {
  choice: SummaryModel | null;
  onChoose: (next: SummaryModel | null) => void;
  /** Set on the one list that should say the heading. A fold does not repeat it. */
  heading?: boolean;
  leading?: readonly SummaryRow[];
  refused?: "off-list" | "second-picker" | null;
}

/** One provider's models, one switch each, folded under its count. Active
 * models draws one per provider; a provider's page draws its own in place
 * (#4376: "confusing to go between two different pages"), the same rows on
 * the same state (useModelSwitches). `inPage`: the fold's line is the count
 * itself, under the page's Models heading. */
export function ProviderModels({ provider, instance, switches, mayEdit, onToggle, busy, toolTests, assigned, inPage = false, summary }: {
  provider: ActiveProvider;
  /** The provider's own engine, for its mark. */
  instance?: InstanceInfo;
  switches: ModelSwitches;
  mayEdit: boolean;
  onToggle: (keys: readonly string[], on: boolean) => void;
  busy: boolean;
  toolTests?: ReturnType<typeof useToolTests>;
  assigned?: (model: ActiveModel) => string[];
  inPage?: boolean;
  /** The summary mark on this same list. Absent: the switches alone, as before. */
  summary?: SummaryControl;
}) {
  const { models } = provider;
  const [query, setQuery] = useState("");
  const shown = query.trim() ? models.filter((model) => `${model.label} ${model.id}`.toLowerCase().includes(query.trim().toLowerCase())) : models;
  const searching = query.trim() !== "";
  const on = models.filter((model) => modelOfferAcross(switches, model.engines) === "on").length;
  const count = t("modelSwitches.count", { on, total: models.length });
  return (
    <FoldRow
      cardId={inPage ? `providers.page.models.${provider.id}` : `models.provider.${provider.id}`}
      label={inPage ? count : provider.label}
      {...(inPage ? {} : { icon: <SettingsIconTile>{instance ? <InstanceProviderMark instance={instance} size={16} /> : <Server size={14} />}</SettingsIconTile>, description: count })}
      // on a provider's page the line already says the count: no pill saying it again
      count={inPage ? undefined : on}
      toggleLabel={t("modelSwitches.toggle", { name: provider.label })}
    >
      <div className="flex flex-col gap-1" data-model-switches={provider.id}>
        {summary?.heading && <SummaryChoiceHeading refused={summary.refused} />}
        {summary?.leading && summary.refused !== "second-picker" && (
          <SummaryLeading rows={summary.leading} choice={summary.choice} onChoose={summary.onChoose} disabled={!mayEdit || busy} />
        )}
        {models.length >= SEARCH_FROM && (
          <label className="relative mb-1 block">
            <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-secondary" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("modelSwitches.search")} aria-label={t("modelSwitches.search")} className={cn(FIELD, "pl-8")} />
          </label>
        )}
        <ShowMoreFold items={shown} shown={searching ? shown.length : MODELS_SHOWN} toggleAttr="data-model-switches-fold" render={(model) => {
          const offer = modelOfferAcross(switches, model.engines);
          const offered = (
            <Switch
              checked={offer === "on"}
              disabled={!mayEdit || busy || offer === "adminOff"}
              aria-label={t("modelSwitches.switch", { name: model.label })}
              onClick={() => onToggle(model.keys, offer !== "on")}
            />
          );
          // The summary mark sits beside the switch on every row, a row with a tool test included.
          const control = summary ? (
            <span className="flex shrink-0 items-center gap-2">
              <SummaryEngineMark name={model.label} engines={model.engines} summary={summary} disabled={!mayEdit || busy} />
              {offered}
            </span>
          ) : offered;
          if (toolTests && offer !== "adminOff" && model.engines.length) {
            const result = toolTests.tests[toolTestKey(provider.id, model.id)];
            return <div key={model.id} data-model-switch={model.id} data-model-offer={offer}>
              <ModelToolTest label={model.label} result={result} names={result ? assigned?.(model) ?? [] : []}
                start={() => void toolTests.start(provider.id, model.id, model.engines.map(engine => engine.instanceId))}>{control}</ModelToolTest>
            </div>;
          }
          return (
            <div key={model.id} data-model-switch={model.id} data-model-offer={offer} className="flex min-h-[36px] items-center justify-between gap-3">
              <span className="min-w-0">
                <span className={cn("block truncate text-[13px]", offer === "adminOff" ? "text-ink-secondary" : "text-ink")}>{model.label}</span>
                {offer === "adminOff" && <span className="block text-[12px] leading-4 text-ink-secondary">{t("modelSwitches.adminOff")}</span>}
              </span>
              {control}
            </div>
          );
        }} />
      </div>
    </FoldRow>
  );
}

/** The person's model switches, read and written once for Active models and
 * a provider's page (GET/PUT /api/me/models): a switch on one shows on the
 * other, the store's config holding the answer. */
export function useModelSwitches() {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const org = usePerspicaxOrg();
  const [mine, setMine] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configMine = state.config?.myDisabledModels;
  useEffect(() => { setMine(configMine ? [...configMine] : null); }, [configMine]);
  const switches = useMemo<ModelSwitches>(() => ({ org: state.config?.disabledModels ?? null, mine: mine ?? configMine ?? null }), [state.config?.disabledModels, mine, configMine]);
  // the person's own on an organization server; the installation's on a solo one
  const mayEdit = org !== null || canEditConfig(state.config);
  const toggle = (keys: readonly string[], on: boolean) => {
    const next = toggledList(switches.mine ?? [], keys, on);
    setMine(next);
    setBusy(true);
    setError(null);
    api<{ mine: string[] }>("/api/me/models", { method: "PUT", body: JSON.stringify({ disabledModels: next }) })
      .then((answer) => {
        setMine(answer.mine);
        if (state.config) dispatch({ type: "configStatus", config: { ...state.config, myDisabledModels: answer.mine } });
      })
      .catch((failure: Error) => { setError(failure.message); setMine(configMine ? [...configMine] : null); })
      .finally(() => setBusy(false));
  };
  return { switches, toggle, busy, error, mayEdit, place: (org !== null ? "organization" : "solo") as HarnessPlace };
}

/** The summary model, on the same list. A choice off the list is refused and not stored. */
export function useSummaryChoice(rows: readonly SummaryListRow[]) {
  const [stored, setStored] = useState<SummaryModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<{ summaryModel?: unknown }>("/api/me/models")
      .then((answer) => { if (live) setStored(cleanSummaryModel(answer.summaryModel)); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  const judged = rows.length ? providerSummaryChoice(rows, stored) : { choice: stored, refused: null as null };
  const choose = (next: SummaryModel | null) => {
    const clean = next ? cleanSummaryModel(next) : null;
    if (summaryChoiceOnList(rows, clean).refused) return;
    const previous = stored;
    setStored(clean);
    setBusy(true);
    setError(null);
    api<{ summaryModel?: unknown }>("/api/me/models", { method: "PUT", body: JSON.stringify({ summaryModel: clean }) })
      .then((answer) => setStored(cleanSummaryModel(answer.summaryModel)))
      .catch((failure: Error) => { setStored(previous); setError(failure.message); })
      .finally(() => setBusy(false));
  };
  return { choice: judged.choice, refused: judged.refused, choose, busy, error };
}

export function ModelSwitchesSettings() {
  const org = usePerspicaxOrg();
  const instances = useOfferedInstances("settings");
  const { switches, toggle, busy, error, mayEdit, place } = useModelSwitches();
  const providers = useMemo(() => activeModelProviders(instances, place), [instances, place]);
  const rows = useMemo(() => summaryRowsOf(instances), [instances]);
  const locals = useMemo(() => rows.filter((row) => row.local), [rows]);
  const summary = useSummaryChoice(rows);
  if (!providers.length && !locals.length) return null;
  const mark = { choice: summary.choice, onChoose: summary.choose, refused: summary.refused };
  return (
    <div data-settings-card="models.switches" data-model-switches-page="">
      <SettingsGroup
        title={t("modelSwitches.title")}
        groupId="model-switches"
        accessory={<HelpTip label={t("settings.moreAbout", { title: t("modelSwitches.title") })}>{t("modelSwitches.help")}</HelpTip>}
      >
        {org !== null && <p className="px-3.5 py-1.5 text-[12px] leading-relaxed text-ink-secondary" data-model-switches-org="">{t("modelSwitches.orgBand")}</p>}
        <SummaryChoiceHeading refused={summary.refused} />
        {summary.refused !== "second-picker" && (
          <SummaryLeading rows={locals} choice={summary.choice} onChoose={summary.choose} disabled={!mayEdit || summary.busy} />
        )}
        {providers.map((provider) => (
          <ProviderModels key={provider.id} provider={provider} instance={instances.find((instance) => instance.instanceId === provider.markInstanceId)}
            switches={switches} mayEdit={mayEdit} onToggle={toggle} busy={busy} summary={mark} />
        ))}
        {(error || summary.error) && <p role="alert" className="px-3.5 py-1.5 text-[12px] text-danger">{error || summary.error}</p>}
      </SettingsGroup>
    </div>
  );
}
