// Composer modes (#4900), in the person's words: the names, the one-line
// blurbs and the line a side tooltip shows ("Quick responses · Grok 4.7").
// The rules and the choosing are server/models/model-mode.ts; the shared
// shapes are shared/model-mode.ts.
import { accountHoldReasonKey } from "../../shared/account-hold";
import { t } from "@/lib/i18n";
import { effortLabel } from "@/lib/effort-label";
import { resetTime } from "@/lib/limit-resets";
import type { EffortLevel, ModelSelection } from "../../shared/model-selection";
import {
  FORCED_MODEL_MODES, MODEL_MODES, modeOfSelection,
  type ForcedModelMode, type ModeResolution, type ModelMode,
} from "../../shared/model-mode";

export { FORCED_MODEL_MODES, MODEL_MODES, modeOfSelection, selectionForMode, type ModelMode, type ForcedModelMode } from "../../shared/model-mode";

export function modeName(mode: ModelMode): string {
  switch (mode) {
    case "auto": return t("model.mode.auto.name");
    case "fast": return t("model.mode.fast.name");
    case "expert": return t("model.mode.expert.name");
    case "heavy": return t("model.mode.heavy.name");
  }
}

/** What the mode does, in a few words. */
export function modeBlurb(mode: ModelMode): string {
  switch (mode) {
    case "auto": return t("model.mode.auto.blurb");
    case "fast": return t("model.mode.fast.blurb");
    case "expert": return t("model.mode.expert.blurb");
    case "heavy": return t("model.mode.heavy.blurb");
  }
}

/** The models behind a mode, as one line: one name, or the team's distinct
 * names (Heavy with several providers). Null for Auto, which reads each
 * request, and for a mode with nothing usable. With every account at its
 * usage limit (M-20261126-101) no model is named, for Auto too: the line
 * says none can be used now, and when the first one is back. */
export function modeModelsLine(mode: ModelMode, resolution: ModeResolution | undefined, now = Date.now()): string | null {
  if (resolution?.limited) return limitedLine(resolution.limited.until, now);
  if (mode === "auto" || !resolution?.pick) return null;
  const names = resolution.team?.length ? resolution.team.map((agent) => agent.modelLabel) : [resolution.pick.modelLabel];
  return [...new Set(names)].join(", ");
}

/** Every account at its usage limit (M-20261126-101): none can be used now, and when the first one is back. The
 * menu's tooltips and Settings > Models say it the same way. */
export function limitedLine(until: number | null, now = Date.now()): string {
  return until !== null && until > now ? `${t("model.cascade.none")} · ${t("limits.resets", { time: resetTime(until, now) })}` : t("model.cascade.none");
}

/** The side tooltip's line: what it does, then which model backs it. */
export function modeTooltip(mode: ModelMode, resolution: ModeResolution | undefined, now = Date.now()): string {
  if (resolution?.held) return t(accountHoldReasonKey(resolution.held.kind));
  const models = modeModelsLine(mode, resolution, now);
  return models ? t("model.mode.tip", { what: modeBlurb(mode), models }) : modeBlurb(mode);
}

/** The chat bar's modes (owner 2026-11-25, M-20261125-073, M-20261125-075;
 * 2026-11-26, D-20261126-005): Build is no mode of Sagax any more, so these
 * are every mode there is (shared/model-mode.ts). */
export const CHAT_BAR_MODES: readonly ModelMode[] = MODEL_MODES;

/** The modes the person is offered: Auto always, the others only with a model
 * they can use (a choice that cannot work is not shown). Before the server
 * has answered every mode shows. A mode whose every account is at its usage
 * limit stays (M-20261126-101): it works again at the reset its tooltip says. */
export function offeredModes(resolutions: Record<ModelMode, ModeResolution> | undefined): ModelMode[] {
  return CHAT_BAR_MODES.filter((mode) => mode === "auto" || !resolutions || Boolean(resolutions[mode]?.pick || resolutions[mode]?.limited || resolutions[mode]?.held));
}

/** The mode a selection reads as in the chat bar: one still set on Build
 * (kept by an older server) reads, and runs, as Auto (D-20261126-005). Null
 * for a model the person pinned. */
export function shownMode(selection: Pick<ModelSelection, "auto" | "mode"> | undefined): ModelMode | null {
  return modeOfSelection(selection);
}

/** The chip under the message box (M-20261125-074): the mode, then the
 * reasoning level in use ("Expert · High"). Auto reads alone until the person
 * chooses a level (D-20261124-022); a level not known yet is never guessed. */
export function chatBarChipLabel(mode: ModelMode, level: EffortLevel | undefined): string {
  return level ? t("model.mode.chipLevel", { mode: modeName(mode), level: effortLabel(level) }) : modeName(mode);
}

/** "Expert · Grok 4.7" on a surface that has room for the model. */
export function modeChipLabel(mode: ModelMode, modelLabel: string | undefined): string {
  return modelLabel ? t("model.mode.chip", { mode: modeName(mode), model: modelLabel }) : modeName(mode);
}

export function isForcedMode(mode: ModelMode | null): mode is ForcedModelMode {
  return mode !== null && (FORCED_MODEL_MODES as readonly string[]).includes(mode);
}
