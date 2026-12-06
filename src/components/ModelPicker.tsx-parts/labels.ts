// Chip and tooltip labels for ModelPicker (#1383).
import type { InstanceInfo, ModelSelection } from "@/state/store";
import { autoChipLabel, autoReasonSentence } from "@/lib/auto-model";
import type { AutoModelRecord } from "../../../shared/auto-model";
import { effortLabel } from "@/lib/effort-label";
import { t } from "@/lib/i18n";
import { modelLabel, modelProvider } from "./helpers";
import { autoOptimizeOf } from "../../../shared/model-auto-optimize";
import { foldSearch } from "@/lib/model-menu";
import { modeName, modeOfSelection } from "@/lib/model-mode";

export function modelPickerSummary(opts: {
  autoOn: boolean;
  autoRecord: AutoModelRecord | null | undefined;
  active: InstanceInfo | undefined;
  selection: ModelSelection;
  selectedVariantLabel: string | undefined;
  advanced: boolean;
}): string {
  const { autoOn, autoRecord, active, selection, selectedVariantLabel, advanced } = opts;
  if (autoOn) return autoRecord && autoRecord.mode === selection.mode ? autoReasonSentence(autoRecord) : autoChipLabel(null, selection);
  if (!active) return selection.model;
  return `${active.displayName} · ${modelLabel(active, selection.model)}${
    modelProvider(active, selection.model) ? ` · ${modelProvider(active, selection.model)}` : ""
  }${selectedVariantLabel ? ` · ${selectedVariantLabel}` : advanced && selection.effort ? ` · ${t("model.effort.summary", { level: effortLabel(selection.effort) })}` : ""}`;
}

/** The chat bar's model words. Without `providerLabel` and `accountLabel`,
 * the chip's own text: the model alone (M-20261204-023). With them, the line
 * that leads its tooltip and Custom's row tooltip: provider, model, account. */
export function modelPickerComposerLabel(opts: {
  autoOn: boolean;
  autoRecord: AutoModelRecord | null | undefined;
  active: InstanceInfo | undefined;
  selection: ModelSelection;
  selectedVariantLabel: string | undefined;
  /** #4329: the provider of the model in use (Claude, OpenAI, a server, this computer). */
  providerLabel?: string;
  /** M-20261119-015: the account it runs on, while the provider has several
   * (the tooltip and the menu only, M-20261204-023). */
  accountLabel?: string;
  /** #4900: the chat bar shows the mode's name ("Expert"), never a model. */
  modes?: boolean;
}): string {
  const { autoOn, active, selection, selectedVariantLabel, providerLabel, accountLabel, modes } = opts;
  if (autoOn && modes) return modeName(modeOfSelection(selection) ?? "auto");
  // #2106: "Auto Balance" / "Claude Fable 5.1 High" in the chat bar.
  if (autoOn) return `Auto ${t(`model.auto.optimize.${autoOptimizeOf(selection.autoOptimize)}`)}`;
  const model = [
    modelLabel(active, selection.model),
    selectedVariantLabel,
    !selectedVariantLabel && selection.effort ? effortLabel(selection.effort) : "",
  ].filter(Boolean).join(" ");
  // #4329: the chip names the provider, never the tool that runs it
  // ("OpenAI · GPT-5.6 High"); a model whose name already starts with its
  // provider reads alone ("Claude Fable 5.1 High").
  const named = providerLabel && !foldSearch(model).startsWith(foldSearch(providerLabel)) ? providerLabel : "";
  return [named, model, accountLabel].filter(Boolean).join(" · ");
}

export function modelPickerFollowLine(opts: {
  follows: boolean | undefined;
  profileName: string;
  fallbackLine: string;
}): string {
  const { follows, profileName, fallbackLine } = opts;
  return (follows === true ? `\n${t("model.followsBot", { name: profileName })}` : follows === false ? `\n${t("model.ownModel")}` : "") + fallbackLine;
}

export function modelPickerEffectLine(opts: {
  effectAuto: boolean;
  orgMode: boolean;
  personalSettings: boolean | undefined;
  allowedEngines: unknown;
  effectName: string;
  provider: string;
}): string {
  const { effectAuto, orgMode, personalSettings, allowedEngines, effectName, provider } = opts;
  if (effectAuto) return t("model.effect.auto");
  if (orgMode || personalSettings === true || allowedEngines !== undefined) {
    return t("model.effect.model.pending", { model: effectName, provider });
  }
  return t("model.effect.model", { model: effectName, provider, payer: t("model.effect.payer.me") });
}
