import { parseWidgetInput, widgetActions, type WidgetRoot } from "./widget.ts";

// The comparison card: one request run on several engines or models, each answer in
// its own column with the model, cost and duration the server measured. The card is a
// Card widget with a `presentation`, like the code proposal, so an older client still
// reads the plain text the row carries.

export const COMPARISON_PRESENTATION = "comparison";
export const COMPARISON_PREFER_ACTION = "prefer_answer";
export const COMPARISON_STOP_ACTION = "stop_comparison";
export const COMPARISON_MIN_COLUMNS = 2;
/** Two or three answers side by side (D-20261209-005). */
export const COMPARISON_MAX_COLUMNS = 3;
/** What the answers of one card may hold together; the widget as a whole stays under WIDGET_LIMITS.bytes. */
export const COMPARISON_TEXT_BUDGET = 22_000;

export type ComparisonState = "running" | "done" | "failed" | "stopped";

export interface ComparisonColumn {
  id: string;
  /** The engine's display name. */
  engine: string;
  model: string;
  state: ComparisonState;
  /** The answer, cut to the card's share of the budget: what the side-by-side view shows. The whole answer stays in the run's own thread. */
  text?: string;
  truncated?: boolean;
  /** Why it failed, in the engine's words. */
  reason?: string;
  /** Measured by the server when the run settled; absent while it runs. */
  durationMs?: number;
  /** Declared by the engine; absent when it declared none. */
  costUsd?: number;
  /** The conversation that holds the whole run. */
  threadId: string;
}

export function isComparisonWidget(root: unknown): root is WidgetRoot & { type: "Card"; presentation: typeof COMPARISON_PRESENTATION } {
  if (!root || typeof root !== "object") return false;
  const { type, presentation } = root as Record<string, unknown>;
  return type === "Card" && presentation === COMPARISON_PRESENTATION;
}

const STATES: ReadonlySet<string> = new Set<ComparisonState>(["running", "done", "failed", "stopped"]);

/** The columns a card holds, with anything malformed left out. */
export function comparisonColumns(root: unknown): ComparisonColumn[] {
  const raw = (root as { columns?: unknown } | null)?.columns;
  if (!Array.isArray(raw)) return [];
  const out: ComparisonColumn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    if (typeof c.id !== "string" || typeof c.engine !== "string" || typeof c.model !== "string" ||
        typeof c.state !== "string" || !STATES.has(c.state) || typeof c.threadId !== "string") continue;
    out.push({
      id: c.id, engine: c.engine, model: c.model, state: c.state as ComparisonState, threadId: c.threadId,
      ...(typeof c.text === "string" ? { text: c.text } : {}),
      ...(c.truncated === true ? { truncated: true } : {}),
      ...(typeof c.reason === "string" ? { reason: c.reason } : {}),
      ...(typeof c.durationMs === "number" && Number.isFinite(c.durationMs) && c.durationMs >= 0 ? { durationMs: c.durationMs } : {}),
      ...(typeof c.costUsd === "number" && Number.isFinite(c.costUsd) && c.costUsd >= 0 ? { costUsd: c.costUsd } : {}),
    });
  }
  return out;
}

export function comparisonPreferred(root: unknown): string | undefined {
  const id = (root as { preferred?: unknown } | null)?.preferred;
  return typeof id === "string" ? id : undefined;
}

export interface ComparisonLabels {
  prefer: string;
  stop: string;
  title: string;
  /** The row's plain text while no answer is preferred. */
  heading: string;
  preferred: string;
  /** The card's shortened note (widget.comparison.truncated), in the card's language. */
  shortened: string;
}

export function comparisonLabels(french: boolean): ComparisonLabels {
  return french
    ? {
      prefer: "Préférer", stop: "Arrêter", title: "Comparaison des réponses", heading: "Comparaison des réponses", preferred: "Réponse préférée",
      shortened: "Réponse abrégée ici. Le texte complet est dans sa propre conversation.",
    }
    : {
      prefer: "Prefer", stop: "Stop", title: "Answer comparison", heading: "Answer comparison", preferred: "Preferred answer",
      shortened: "Answer shortened here. The whole text is in its own conversation.",
    };
}

/** The tree whose buttons carry the card's actions: one Prefer per column, then Stop. The same
 * tree is kept for the card's whole life, so a button's reference never moves. */
export function comparisonRoot(input: {
  prompt: string;
  columns: ComparisonColumn[];
  french: boolean;
}): { ok: true; value: WidgetRoot } | { ok: false; error: string } {
  const labels = comparisonLabels(input.french);
  const parsed = parseWidgetInput({
    type: "Card",
    title: labels.title,
    children: [
      ...input.columns.map((column, index) => ({
        type: "Button", label: `${labels.prefer} ${index + 1}: ${column.model}`.slice(0, 80), onClickAction: { type: COMPARISON_PREFER_ACTION, payload: { index, column: column.id } },
      })),
      { type: "Button", label: labels.stop, onClickAction: { type: COMPARISON_STOP_ACTION } },
    ],
  });
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    value: { ...parsed.value, presentation: COMPARISON_PRESENTATION, prompt: input.prompt, french: input.french, columns: input.columns },
  };
}

/** The action a button reference stands for in this card. */
export function comparisonAction(root: WidgetRoot, ref: string): { kind: "prefer"; column: string } | { kind: "stop" } | undefined {
  const entry = widgetActions(root).find((candidate) => candidate.ref === ref);
  const action = entry?.action;
  if (!action) return undefined;
  if (action.type === COMPARISON_STOP_ACTION) return { kind: "stop" };
  const column = action.type === COMPARISON_PREFER_ACTION ? (action.payload as { column?: unknown } | undefined)?.column : undefined;
  return typeof column === "string" ? { kind: "prefer", column } : undefined;
}

/** The plain text of the row: the preferred answer once there is one (the conversation goes on from
 * it), else every answer with its state, so a client with no card still reads the comparison. */
export function comparisonText(root: WidgetRoot): string {
  const labels = comparisonLabels(root.french === true);
  const columns = comparisonColumns(root);
  const preferred = columns.find((column) => column.id === comparisonPreferred(root));
  if (preferred?.text) return preferred.text;
  const lines = columns.map((column) => {
    const measures = [
      column.durationMs !== undefined ? `${(column.durationMs / 1000).toFixed(1)} s` : "",
      column.costUsd !== undefined ? `$${column.costUsd.toFixed(4)}` : "",
    ].filter(Boolean).join(", ");
    const head = `${column.engine} (${column.model}${measures ? `, ${measures}` : ""}) [${column.state}]`;
    return `${head}\n${column.text ?? column.reason ?? ""}`.trimEnd();
  });
  return [labels.heading, ...lines].join("\n\n");
}

/** One column's share of the answer budget. */
export function comparisonTextShare(columnCount: number): number {
  return Math.floor(COMPARISON_TEXT_BUDGET / Math.max(1, columnCount));
}
