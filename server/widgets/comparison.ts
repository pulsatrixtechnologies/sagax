import {
  comparisonAction, comparisonColumns, comparisonLabels, comparisonRoot, comparisonText,
  isComparisonWidget, type ComparisonColumn,
} from "../../shared/widget-comparison.ts";
import { WIDGET_LIMITS, type WidgetRoot } from "../../shared/widget.ts";
import type { Message } from "../store.ts";

export interface ComparisonStore {
  messagesFor(threadId: string): readonly Message[];
  appendMessage(threadId: string, message: Record<string, unknown>): { id: string };
  patchMessage(threadId: string, messageId: string, patch: Partial<Message>): Message | null;
}
type CardStore = ComparisonStore;

const NOT_THERE = "That comparison is no longer in this conversation.";

/** The row of a comparison, from what the store holds now. */
export function comparisonRow(store: Pick<ComparisonStore, "messagesFor">, threadId: string, messageId: string): Message | undefined {
  return store.messagesFor(threadId).find((message) => message.id === messageId && isComparisonWidget(message.widget?.root));
}

/** Draws the card with every column running. Returns the row's id. */
export function postComparison(args: {
  store: CardStore;
  threadId: string;
  prompt: string;
  columns: ComparisonColumn[];
  french: boolean;
}): { ok: true; messageId: string } | { ok: false; error: string } {
  const root = comparisonRoot({ prompt: args.prompt.slice(0, WIDGET_LIMITS.caption), columns: args.columns, french: args.french });
  if (!root.ok) return root;
  const message = args.store.appendMessage(args.threadId, {
    role: "bot", kind: "text", text: comparisonText(root.value), widget: { v: 1, root: root.value },
  });
  return { ok: true, messageId: message.id };
}

function withColumns(row: Message, columns: ComparisonColumn[], extra: Record<string, unknown> = {}) {
  const root: WidgetRoot = { ...row.widget!.root, columns, ...extra };
  return { text: comparisonText(root), widget: { ...row.widget!, root } };
}

/** Changes one column of a card that is still open. A column that already left `running` is left alone,
 * so a late answer never undoes a Stop. */
export function settleColumn(
  store: CardStore, threadId: string, messageId: string, columnId: string, change: Partial<ComparisonColumn>,
): Message | null {
  const row = comparisonRow(store, threadId, messageId);
  if (!row) return null;
  const columns = comparisonColumns(row.widget!.root);
  const index = columns.findIndex((column) => column.id === columnId);
  if (index < 0 || columns[index]!.state !== "running") return null;
  columns[index] = { ...columns[index]!, ...change };
  return store.patchMessage(threadId, messageId, withColumns(row, columns));
}

export type ComparisonDecision =
  | { ok: true; message: Message }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** A press on the card: Prefer on one finished column, or Stop on the ones still running. */
export async function decideComparison(args: {
  store: CardStore;
  threadId: string;
  message: Message;
  ref: string;
  sendId?: string;
  /** Stops the conversation of one column's run. */
  stopRun(threadId: string): Promise<void>;
  /** The whole answer of one column's run, read from its own thread; undefined when it is not there to read. */
  wholeAnswer?(threadId: string): string | undefined;
}): Promise<ComparisonDecision> {
  const { store, threadId, ref, sendId } = args;
  const row = comparisonRow(store, threadId, args.message.id);
  if (!row) return { ok: false, status: 404, error: NOT_THERE };
  const widget = row.widget!;
  const labels = comparisonLabels(widget.root.french === true);
  if (widget.settled) {
    if (sendId && sendId === widget.settled.sendId && ref === widget.settled.ref) return { ok: true, message: row };
    return { ok: false, status: 409, error: "This comparison already has a preferred answer." };
  }
  const action = comparisonAction(widget.root, ref);
  if (!action) return { ok: false, status: 400, error: "That button is not on this comparison." };
  const columns = comparisonColumns(widget.root);
  const running = columns.filter((column) => column.state === "running");
  // Marked stopped first, so a run that ends because it was stopped never reads as a failure; then stopped.
  const stoppedColumns = () => columns.map((column) => column.state === "running" ? { ...column, state: "stopped" as const } : column);
  const stopRuns = () => Promise.all(running.map((column) => args.stopRun(column.threadId).catch(() => undefined)));
  if (action.kind === "stop") {
    if (running.length === 0) return { ok: true, message: row };
    const patched = store.patchMessage(threadId, row.id, withColumns(row, stoppedColumns()));
    await stopRuns();
    return patched ? { ok: true, message: patched } : { ok: false, status: 404, error: NOT_THERE };
  }
  const chosen = columns.find((column) => column.id === action.column);
  if (!chosen || chosen.state !== "done" || !chosen.text) {
    return { ok: false, status: 409, error: "Only a finished answer can be preferred." };
  }
  // The others that still run are stopped: the card is settled on this answer.
  const next = running.length ? stoppedColumns() : columns;
  const settled = { ref, label: labels.preferred, tone: "confirm" as const, at: Date.now(), ...(sendId ? { sendId } : {}) };
  // The kept answer is the conversation's answer, whole: a column holds only its share of the card's
  // budget, so an answer that was cut for the side-by-side view is read back from its run's thread.
  // When that thread is gone, was continued, or no longer starts with this column, the cut share is
  // what stays. The card's shortened note goes with it, so the next turn can tell the answer was cut.
  const whole = chosen.truncated ? args.wholeAnswer?.(chosen.threadId) : undefined;
  const recovered = whole && whole.length > chosen.text.length ? whole : undefined;
  const answerText = recovered ?? (chosen.truncated ? `${chosen.text}\n\n${labels.shortened}` : undefined);
  const patched = store.patchMessage(threadId, row.id, {
    ...withColumns(row, next, { preferred: chosen.id }),
    ...(answerText ? { text: answerText } : {}),
    widget: { ...row.widget!, root: { ...row.widget!.root, columns: next, preferred: chosen.id }, settled },
  });
  if (!patched) return { ok: false, status: 404, error: NOT_THERE };
  // the row's plain text is the preferred answer: the conversation continues from it
  await stopRuns();
  return { ok: true, message: patched };
}

/** The answer a run gave, as its own thread holds it: the bot's words since the request, in order
 * (what the waiting call joined, uncut). Undefined when they do not begin as the column's cut text
 * does, so the kept answer is never some other message of that thread. */
export function wholeRunAnswer(messages: readonly Message[], cut: string): string | undefined {
  const said = messages.slice(messages.findLastIndex((message) => message.role === "user") + 1)
    .filter((message) => message.role === "bot" && message.kind === "text" && !message.widget && typeof message.text === "string" && message.text)
    .map((message) => message.text as string);
  const head = cut.slice(0, 200);
  return [said.join("\n"), said.at(-1) ?? ""].find((text) => text.length > cut.length && text.startsWith(head));
}
