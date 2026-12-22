// The settings of the model in use, under the composer's model list (the maintainer,
// 2026-10-13, after Cursor's model menu): Fast (only when the model has a
// fast twin) and Effort (only the levels this model takes,
// src/../shared/model-capabilities.ts). The maintainer, 2026-10-14: no Model › (the
// provider lists above already hold the engine's models) and no Context
// line (information, not a choice). #4329 (owner, 2026-11-14, "too many
// options, too many buttons"): the effort is one line, "Thinking effort",
// with the level in use; it opens only the levels this model takes. Under
// it, "Runs with" says what runs the bot with this model, and is drawn only
// when more than one engine can. The models window keeps the segmented
// control (EffortSegments). Rendered by ModelPicker.tsx, which owns what
// each choice does.
import { useState, type ReactNode } from "react";

import type { EffortLevel } from "../../shared/wire";
import { savedChoiceState } from "../../shared/accepted-choices";
import { isUltracodeEffort } from "../../shared/ultracode-effort";
import { cn } from "@/lib/cn";
import { displayedEffort } from "@/lib/effort-pick";
import { effortLabel } from "@/lib/effort-label";
import { SWITCH_OFF, SWITCH_ON } from "@/lib/status-tones";
import { t } from "@/lib/i18n";
import { ChoiceLine, ROW } from "./MenuChoiceLine";
import { RunsWith, runsWithShown, type RunsWithChoice } from "./RunsWith";
import { ContextSize, contextSizeShown, type ContextSizeChoice } from "./ContextSize";
import { SegmentedChoice } from "./SegmentedChoice";

export type { ContextSizeChoice, RunsWithChoice };

export interface ModelMenuSettingsProps {
  /** The model has a fast twin: the switch, on while it runs the twin.
   * `unavailable`: a saved fast model this provider no longer accepts. It stays, off, and is not applied. */
  fast?: { on: boolean; onToggle: () => void; unavailable?: boolean };
  /** Its reasoning levels; absent when the model has no effort control. */
  effort?: {
    title: string;
    levels: readonly EffortLevel[];
    value?: EffortLevel;
    /** What runs when none is sent, when the engine says. */
    modelDefault?: EffortLevel;
    onPick: (level: EffortLevel | undefined) => void;
  };
  /** A row of its own instead of Effort (an engine with model variants). */
  variantRow?: ReactNode;
  /** "Runs with" (src/components/RunsWith.tsx): what runs the bot with
   * its model; the line is drawn only with two or more choices. */
  runsWith?: readonly RunsWithChoice[];
  /** #4417: "Context size" (src/components/ContextSize.tsx): the size the
   * bot's model runs at, where it offers more than one. */
  contextSize?: readonly ContextSizeChoice[];
  disabled?: boolean;
}


/** The word for "no level sent": the model's own default, when known. */
function defaultWord(modelDefault?: EffortLevel): string {
  return modelDefault ? t("model.effort.defaultWith", { level: effortLabel(modelDefault) }) : t("model.defaultTag");
}

/** Resolve the saved choice before marking a level unavailable or selecting Default. */
export function effortMenuView(levels: readonly EffortLevel[], value: EffortLevel | undefined): { applied?: EffortLevel; unavailable?: EffortLevel; defaultCurrent: boolean } {
  const saved = displayedEffort(levels, value);
  const state = savedChoiceState(levels, saved);
  return {
    ...(state.applied ? { applied: state.applied as EffortLevel } : {}),
    ...(state.unavailableId ? { unavailable: state.unavailableId as EffortLevel } : {}),
    defaultCurrent: saved === undefined,
  };
}

/** One sentence, on the control that already lists the choice. */
export function AcceptedChoiceNote({ tone = "panel" }: { tone?: "panel" | "popover" }) {
  const title = tone === "popover" ? "text-popover-ink" : "text-ink";
  const body = tone === "popover" ? "text-popover-ink-secondary" : "text-ink-secondary";
  return (
    <p data-accepted-choices="" className={cn("text-[12px] leading-4", body)}>
      <span className={cn("font-medium", title)}>{t("acceptedChoices.title")}</span>
      {" "}
      {t("acceptedChoices.unavailable")}
    </p>
  );
}

export function ModelMenuSettings({ fast, effort, variantRow, runsWith, contextSize, disabled = false }: ModelMenuSettingsProps) {
  const [open, setOpen] = useState<"effort" | "runsWith" | "contextSize" | null>(null);
  const shownRunsWith = runsWith && runsWithShown(runsWith) ? runsWith : undefined;
  const shownContextSize = contextSize && contextSizeShown(contextSize) ? contextSize : undefined;
  if (!fast && !effort && !variantRow && !shownRunsWith && !shownContextSize) return null;
  const toggle = (line: "effort" | "runsWith" | "contextSize") => setOpen((current) => (current === line ? null : line));
  return (
    <div data-model-settings role="group" aria-label={t("model.settings.aria")} className="border-t border-popover-hairline px-1.5 py-1">
      {fast && (
        <button type="button" role="switch" aria-checked={fast.unavailable ? false : fast.on} data-model-settings-fast
          data-choice-unavailable={fast.unavailable ? "" : undefined} disabled={disabled || Boolean(fast.unavailable)}
          title={fast.unavailable ? t("acceptedChoices.unavailable") : t("model.settings.fastHint")}
          onClick={() => { if (!fast.unavailable) fast.onToggle(); }} className={ROW}>
          <span>{t("model.fastTag")}</span>
          <span aria-hidden="true" className={cn("relative h-5 w-8 shrink-0 rounded-full transition-colors", !fast.unavailable && fast.on ? SWITCH_ON : SWITCH_OFF)}>
            <span className={cn("absolute top-[2px] size-4 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.3)] transition-[left]", !fast.unavailable && fast.on ? "left-[14px]" : "left-[2px]")} />
          </span>
        </button>
      )}
      {(fast?.unavailable || (effort && effortMenuView(effort.levels, effort.value).unavailable)) && <div className="px-2 pb-1"><AcceptedChoiceNote tone="popover" /></div>}
      {variantRow ?? (effort && (() => {
        const view = effortMenuView(effort.levels, effort.value);
        const shown = view.unavailable && !effort.levels.includes(view.unavailable) ? [...effort.levels, view.unavailable] : [...effort.levels];
        return (
        <div data-model-settings-effort>
          <ChoiceLine label={t("model.thinkingEffort")} value={view.unavailable ? effortLabel(view.unavailable) : view.applied ? effortLabel(view.applied) : defaultWord(effort.modelDefault)}
            open={open === "effort"} disabled={disabled} onToggle={() => toggle("effort")}
            choices={[undefined, ...shown].map((level) => ({
              key: level ?? "default",
              label: level === undefined ? defaultWord(effort.modelDefault) : effortLabel(level),
              title: level !== undefined && level === view.unavailable ? t("acceptedChoices.unavailable") : level === undefined ? t("model.effort.defaultTitle") : isUltracodeEffort(level) ? t("model.effort.ultracodeHint") : t("model.effort.levelTitle", { level: effortLabel(level) }),
              ultracode: isUltracodeEffort(level),
              unavailable: level !== undefined && level === view.unavailable,
              current: !view.unavailable && (level === view.applied || (level === undefined && view.defaultCurrent)),
              onPick: () => {
                if (level !== undefined && level === view.unavailable) return;
                effort.onPick(level);
                setOpen(null);
              },
            }))}
            dataName="effort" />
        </div>
        );
      })())}
      {shownContextSize && (
        <ContextSize tone="menu" choices={shownContextSize} disabled={disabled}
          open={open === "contextSize"} onToggle={() => toggle("contextSize")} onPicked={() => setOpen(null)} />
      )}
      {shownRunsWith && (
        <RunsWith tone="menu" choices={shownRunsWith} disabled={disabled}
          open={open === "runsWith"} onToggle={() => toggle("runsWith")} onPicked={() => setOpen(null)} />
      )}
    </div>
  );
}

/** Default, then only the levels this model takes, side by side: the shared
 * segmented control (SegmentedChoice), in balanced lines past four. A radio
 * group: the arrow keys move and pick, Home and End go to either end. */
export function EffortSegments({ title, levels, value, modelDefault, onPick, disabled = false }: {
  title: string;
  levels: readonly EffortLevel[];
  value?: EffortLevel;
  modelDefault?: EffortLevel;
  onPick: (level: EffortLevel | undefined) => void;
  disabled?: boolean;
}) {
  const view = effortMenuView(levels, value);
  const shown = view.unavailable && !levels.includes(view.unavailable) ? [...levels, view.unavailable] : [...levels];
  const choices: Array<EffortLevel | undefined> = [undefined, ...shown];
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {view.unavailable && <AcceptedChoiceNote />}
      <SegmentedChoice<EffortLevel | "default"> data-model-effort-menu="" label={title} disabled={disabled}
        value={view.unavailable ? undefined : view.applied ?? "default"}
        onPick={(key) => { if (view.unavailable && key === view.unavailable) return; onPick(key === "default" ? undefined : key); }}
        options={choices.map((level) => ({
          value: level ?? "default",
          disabled: level !== undefined && level === view.unavailable,
          title: level !== undefined && level === view.unavailable ? t("acceptedChoices.unavailable") : level === undefined ? t("model.effort.defaultTitle") : isUltracodeEffort(level) ? t("model.effort.ultracodeHint") : t("model.effort.levelTitle", { level: effortLabel(level) }),
          data: { "data-model-effort-choice": level ?? "default", ...(level !== undefined && level === view.unavailable ? { "data-choice-unavailable": "" } : {}) },
          label: (
            <span className={isUltracodeEffort(level) ? "ultracode-effort-option" : undefined}>
              {level === undefined ? defaultWord(modelDefault) : effortLabel(level)}
            </span>
          ),
        }))} />
    </div>
  );
}
