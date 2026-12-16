// Auto model in the app (docs/plans/2026-10-08-auto-model.md): the words
// for what Auto picked, in the person's language. The preview of a bot's
// next turn is src/lib/auto-model-preview.ts.
import { t } from "@/lib/i18n";
import type { AutoModelRecord, AutoPayerVia, AutoTaskClass } from "../../shared/auto-model";
import { modeChipLabel, modeName, type ForcedModelMode } from "@/lib/model-mode";

/** The class of a worker's task, as the person reads it. */
export function autoTaskClassLabel(taskClass: AutoTaskClass | undefined): string {
  return t(`model.auto.class.${taskClass ?? "general"}`);
}

function payerPhrase(via: AutoPayerVia | undefined): string {
  switch (via) {
    case "subscription": return t("model.auto.payer.subscription");
    case "owner-key":
    case "speaker-key": return t("model.auto.payer.ownKey");
    case "org-key": return t("model.auto.payer.orgKey");
    default: return t("model.auto.payer.server");
  }
}

/** "Auto · Claude Opus 5.5": the chip's label. */
export function autoChipLabel(record: Pick<AutoModelRecord, "modelLabel" | "mode"> | null | undefined, selection?: { mode?: ForcedModelMode }): string {
  // #4900: "Expert · Claude Opus 5.5" when the person chose a mode, "Expert" until
  // a pick of that mode exists (a pick from before the choice is not its model)
  const mode = selection ? selection.mode : record?.mode;
  if (mode) return modeChipLabel(mode, record?.mode === mode ? record.modelLabel : undefined);
  if (!record || (selection && record.mode)) return t("model.auto.label");
  return t("model.auto.chip", { model: record.modelLabel });
}

/** "Auto: worker Codex · GPT-5.5 Codex (coding)". */
export function autoWorkerLine(record: AutoModelRecord): string {
  return t("model.auto.worker", { engine: record.engineLabel, model: record.modelLabel, class: autoTaskClassLabel(record.taskClass) });
}

/** #8129: a sentence about a pick, with one more when the decision model
 * read what kind of request it was, in place of the keywords. */
export function withDecisionModelNote(record: Pick<AutoModelRecord, "classifiedBy">, sentence: string): string {
  return record.classifiedBy === "decider" ? `${sentence} ${t("model.auto.byDecisionModel")}` : sentence;
}

/** The worker's activity row: its line, and who read the class. */
export function autoWorkerNotice(record: AutoModelRecord): string {
  return withDecisionModelNote(record, autoWorkerLine(record));
}

/** "Photos: Acme Vision on This computer answered this message." */
export function photoModelLine(record: AutoModelRecord): string {
  const params = { model: record.modelLabel, engine: record.engineLabel, from: record.fromEngineLabel ?? "" };
  return record.fromEngineLabel ? t("botModel.photos.line", params) : t("botModel.photos.lineOwn", params);
}

/** The one sentence saying why Auto picked this model, and who read the
 * kind of request when the decision model did. */
export function autoReasonSentence(record: AutoModelRecord): string {
  return withDecisionModelNote(record, reasonSentence(record));
}

function reasonSentence(record: AutoModelRecord): string {
  if (record.reason === "photos") return photoModelLine(record);
  if (record.role === "worker") return autoWorkerLine(record);
  const params = { model: record.modelLabel, engine: record.engineLabel, payer: payerPhrase(record.via), from: record.fromEngineLabel ?? "" };
  if (record.reason === "mode" && record.mode) return t("model.mode.why", { mode: modeName(record.mode), model: record.modelLabel, engine: record.engineLabel });
  // The person's own turn, when its words moved it off the strongest tier
  // (2026-10-29): say what in the message decided it.
  if (record.reason !== "base" && record.reason !== "fast") {
    if (record.tier === "fast" && record.taskClass === "quick") return t("model.auto.why.quickTier", params);
    if (record.tier === "vision" && record.taskClass === "vision") return t("model.auto.why.vision", params);
    if (record.tier === "long" && (record.taskClass === "long-reading" || record.taskClass === "large-context")) return t("model.auto.why.long", params);
  }
  switch (record.reason) {
    case "strongest-own": return t("model.auto.why.strongestOwn", params);
    case "strongest-other": return t("model.auto.why.strongestOther", params);
    case "fast": return t("model.auto.why.fast", params);
    case "tier-fallback": return t("model.auto.why.tierFallback", params);
    default: return t("model.auto.why.base", params);
  }
}
