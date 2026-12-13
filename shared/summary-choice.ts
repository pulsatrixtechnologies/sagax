import { readSummaryModel, type SummaryChoice } from "./mode-models.ts";

/** [M-20261211-005] One summary model, chosen on the existing provider list.
 * Local models come first. Titles and follow-up suggestions reuse that
 * choice once it is set. Until then they stay on the bot's own model.
 * After a long idle gap the summary uses that model, unless the bot's
 * model is an explicit choice. A second picker is refused. */

/** The stored choice: one type with the setting main already keeps
 * (SummaryChoice, shared/mode-models.ts), so there is one shape to save. */
export type SummaryModel = SummaryChoice;

export interface SummaryListRow {
  instanceId: string;
  model: string;
  local: boolean;
  /** "providers" is the one list. Anything else is a second picker and is refused. */
  list?: string;
}

export function orderSummaryList<T extends { local: boolean }>(rows: readonly T[]): T[] {
  return [...rows.filter((row) => row.local), ...rows.filter((row) => !row.local)];
}

/** The server's marks on one viewer row, for the summary choice.
 * `canWrite: false`: none of this engine's models may write a summary.
 * `summaryModels`: only these of its models may. It is sent when that is
 * not all of them, so one refused model does not hide its neighbours. */
export interface SummaryMarks {
  enabled?: boolean;
  canWrite?: boolean;
  summaryModels?: readonly string[];
}

/** Whether this model of a marked row may write a summary. Every row and
 * mark the app shows asks this, so the app offers what the server's list
 * holds, model by model. */
export function rowModelWrites(row: SummaryMarks, model: string): boolean {
  if (row.enabled === false || row.canWrite === false) return false;
  return !Array.isArray(row.summaryModels) || row.summaryModels.includes(model);
}

/** The marks the server puts on one viewer row, from its writer list. */
export function summaryMarksOf(
  instance: { instanceId: string; models?: { options?: ReadonlyArray<{ id?: string }> } },
  writers: readonly SummaryModel[],
): { canWrite: boolean; summaryModels?: string[] } {
  const mine = writers.filter((row) => row.instanceId === instance.instanceId).map((row) => row.model);
  const every = (instance.models?.options ?? []).every((option) => typeof option?.id === "string" && mine.includes(option.id));
  return mine.length > 0 && !every ? { canWrite: true, summaryModels: mine } : { canWrite: mine.length > 0 };
}

/** Models on this catalog that can write a summary. An engine marked
 * `canWrite: false` is left out, and so is a model its row's marks leave
 * out. The offered list and the save check both use this, so a model that
 * is shown is a model that can be saved. */
export function summaryCatalogWriters<T extends SummaryMarks & { instanceId: string; models?: { options?: ReadonlyArray<{ id?: string }> } }>(
  catalog: readonly T[],
): SummaryModel[] {
  const seen = new Set<string>();
  const out: SummaryModel[] = [];
  for (const instance of catalog) {
    if (instance.enabled === false || instance.canWrite === false) continue;
    for (const option of instance.models?.options ?? []) {
      if (typeof option?.id !== "string" || !option.id) continue;
      if (!rowModelWrites(instance, option.id)) continue;
      const key = `${instance.instanceId}/${option.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ instanceId: instance.instanceId, model: option.id });
    }
  }
  return out;
}

/** One list, local models first. A repeated model keeps its first row. */
export function visibleSummaryRows<T extends SummaryListRow>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of orderSummaryList(rows)) {
    const key = `${row.instanceId}/${row.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/** A choice off the one list is refused. A second picker is not a list. */
export function summaryChoiceOnList(
  rows: readonly SummaryListRow[],
  choice: SummaryModel | null,
): { choice: SummaryModel | null; refused: null | "off-list" | "second-picker" } {
  if (rows.some((row) => row.list !== undefined && row.list !== "providers")) {
    return { choice: null, refused: "second-picker" };
  }
  if (!choice) return { choice: null, refused: null };
  const hit = rows.find((row) => row.instanceId === choice.instanceId && row.model === choice.model);
  if (!hit) return { choice: null, refused: "off-list" };
  return { choice: { instanceId: hit.instanceId, model: hit.model }, refused: null };
}

/** The one provider list: local models first, and whether the choice is on it. */
export function providerSummaryChoice<T extends SummaryListRow>(
  rows: readonly T[],
  choice: SummaryModel | null,
): { rows: T[]; choice: SummaryModel | null; refused: null | "off-list" | "second-picker" } {
  const listed = visibleSummaryRows(rows);
  return { rows: listed, ...summaryChoiceOnList(listed, choice) };
}

/** The stored setting, or null. A bad shape is null, never a guess. The one
 * reader of that setting (readSummaryModel), under the name this file used. */
export const cleanSummaryModel: (raw: unknown) => SummaryModel | null = readSummaryModel;

/** Titles and follow-up suggestions. The bot's own model until a summary
 * model is chosen. */
export function smallTaskModel(summary: SummaryModel | null, bot: SummaryModel): SummaryModel & { source: "bot" | "summary" } {
  if (summary) return { instanceId: summary.instanceId, model: summary.model, source: "summary" };
  return { instanceId: bot.instanceId, model: bot.model, source: "bot" };
}

/** Who writes follow-up suggestions. The bot's reply keeps them until a
 * summary model is chosen. Off stays off. */
export function followUpCarrier(summary: SummaryModel | null, enabled: boolean): "bot" | "summary" | "off" {
  if (!enabled) return "off";
  return summary ? "summary" : "bot";
}

/** True while the main reply should still carry the suggestions. */
export function followUpOnBotPrompt(summary: SummaryModel | null, enabled: boolean): boolean {
  return followUpCarrier(summary, enabled) === "bot";
}

export interface CompactionPlan {
  /** Who writes. Null on an idle fold that stays deterministic. */
  writer: (SummaryModel & { source: "bot" | "summary" }) | null;
  /** One clause for the existing compaction line, or null when nothing switches. */
  note: string | null;
}

/** After a long idle gap the summary uses the model chosen for summaries.
 * An explicit choice on the bot wins: no switch, and the line does not
 * claim one. With no summary model the idle fold stays deterministic.
 * A session that is only too large is not a long pause. */
export function compactionWriter(input: {
  idle: boolean;
  summary: SummaryModel | null;
  bot: SummaryModel & { explicit: boolean };
}): CompactionPlan {
  const own = { instanceId: input.bot.instanceId, model: input.bot.model, source: "bot" as const };
  if (input.idle) {
    if (input.bot.explicit || !input.summary) return { writer: null, note: null };
    return {
      writer: { instanceId: input.summary.instanceId, model: input.summary.model, source: "summary" },
      note: "After a long pause, the summary uses the model chosen for summaries.",
    };
  }
  if (input.summary) return { writer: { instanceId: input.summary.instanceId, model: input.summary.model, source: "summary" }, note: null };
  return { writer: own, note: null };
}

/** Say the idle switch once, on the existing line. A second copy is refused. */
export function compactionLine(base: string, note: string | null): string {
  const text = base.trim();
  if (!note) return text;
  if (text.includes(note)) return text;
  const sentence = note.endsWith(".") ? note : `${note}.`;
  return `${text} ${sentence}`;
}
