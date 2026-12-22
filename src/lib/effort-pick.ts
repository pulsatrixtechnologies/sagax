// The effort, one rule for the app's two places that draw it (M-20261216-012,
// lot L4a): the composer's mode menu levels and the settings' segmented row.
// A pure extraction, no visible change: the same rows, the same clicks.

import { reasoningRow, type ReasoningRow } from "../../shared/mode-menu";
import type { EffortLevel } from "../../shared/wire";

/** Persistent is opt-in per model. Other unavailable favourites stay visible. */
export function displayedEffort(levels: readonly EffortLevel[], saved?: EffortLevel): EffortLevel | undefined {
  return saved === "persistent" && !levels.includes(saved) ? undefined : saved;
}

export interface EffortPickInput {
  /** The mode in use; null for the settings panel (a model picked by hand). */
  mode: string | null;
  /** The levels the model in use takes, ascending; empty when it takes none. */
  levels: readonly EffortLevel[];
  /** The level the person chose, when the model takes it. */
  value?: EffortLevel;
  /** The level the model runs at when none is sent. */
  modelDefault?: EffortLevel;
  /** The level the mode imposes now (Fast, Expert, Heavy), when known. */
  imposed?: EffortLevel;
}

/** The row the effort draws: the shared rule (reasoningRow), then the Auto
 * reading of D-20261126-017: under Auto the person's choice always holds, so
 * the "no level" choice is not drawn: the levels alone. */
export function effortRow(input: EffortPickInput): ReasoningRow {
  const row = reasoningRow(input);
  return input.mode === "auto" ? { ...row, choices: row.choices.filter((choice) => choice !== null) } : row;
}

/** What a click on the row's choice sends: undefined is "no level sent",
 * anything else the level itself. Under Auto (D-20261126-017) the level
 * clicked is the level sent, the recommended one included, and a click on the
 * checked one sends none again; off the modes the model's own level is
 * "no level sent". `on`: the choice is the checked one. An unavailable saved
 * level is caught before the click reaches this (the row disables it). */
export function effortSend(
  input: Pick<EffortPickInput, "mode" | "modelDefault">,
  choice: EffortLevel | null,
  on: boolean,
): EffortLevel | undefined {
  if (input.mode === "auto") return on ? undefined : choice ?? undefined;
  return choice === null || choice === input.modelDefault ? undefined : choice;
}