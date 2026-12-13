// A preferred answer that cannot be read back whole stays the column's cut share, with the same
// shortened note the card shows, so the next turn can tell the answer was cut.
import { describe, expect, it, vi } from "vitest";

import { comparisonLabels, type ComparisonColumn } from "../../shared/widget-comparison.ts";
import { widgetActions } from "../../shared/widget.ts";
import type { Message } from "../store.ts";
import { decideComparison, postComparison, settleColumn, wholeRunAnswer, type ComparisonStore } from "./comparison.ts";

const NOTE = comparisonLabels(false).shortened;
const NOTE_FR = comparisonLabels(true).shortened;

function memory() {
  const rows: Array<Record<string, unknown> & { id: string }> = [];
  const store = {
    messagesFor: () => rows,
    appendMessage: (_thread: string, message: Record<string, unknown>) => {
      const row = { id: "m1", ...message };
      rows.push(row);
      return row;
    },
    patchMessage: (_thread: string, id: string, patch: Record<string, unknown>) => {
      const row = rows.find((item) => item.id === id);
      if (!row) return null;
      Object.assign(row, patch);
      return row;
    },
  } as unknown as ComparisonStore;
  return { rows, store };
}

function columnsOf(row: Record<string, unknown>): ComparisonColumn[] {
  return (row.widget as { root: { columns: ComparisonColumn[] } }).root.columns;
}

async function prefer(args: {
  french?: boolean;
  truncated?: boolean;
  text?: string;
  wholeAnswer?: (threadId: string) => string | undefined;
}) {
  const { rows, store } = memory();
  const columns = [
    { id: "run1", engine: "Alpha", model: "alpha", state: "running" as const, threadId: "t-a" },
    { id: "run2", engine: "Beta", model: "beta", state: "running" as const, threadId: "t-b" },
  ];
  const posted = postComparison({ store, threadId: "t-1", prompt: "p", columns, french: args.french === true });
  if (!posted.ok) throw new Error(posted.error);
  const text = args.text ?? "The beginning of the answer";
  settleColumn(store, "t-1", "m1", "run1", { state: "done", text, ...(args.truncated ? { truncated: true } : {}) });
  settleColumn(store, "t-1", "m1", "run2", { state: "done", text: "Short." });
  const root = (rows[0]!.widget as { root: Parameters<typeof widgetActions>[0] }).root;
  const decision = await decideComparison({
    store, threadId: "t-1", message: rows[0] as never, ref: widgetActions(root)[0]!.ref,
    stopRun: vi.fn(async () => undefined), wholeAnswer: args.wholeAnswer ?? (() => undefined),
  });
  return { decision, row: rows[0]! };
}

describe("a preferred answer that stayed cut", () => {
  it("reads the run's whole text when the thread still holds that answer", async () => {
    const whole = "The beginning of the answer, and the rest of it.";
    const { decision, row } = await prefer({
      truncated: true,
      wholeAnswer: (threadId) => (threadId === "t-a" ? whole : undefined),
    });
    expect(decision.ok).toBe(true);
    expect(row.text).toBe(whole);
    expect(row.text).not.toContain(NOTE);
    expect(columnsOf(row)[0]).toMatchObject({ text: "The beginning of the answer", truncated: true });
  });

  it("marks the cut share when the run's thread is gone, was continued, or no longer starts the same way", async () => {
    const cut = "The beginning of the answer";
    const gone = await prefer({ truncated: true });
    expect(gone.decision.ok).toBe(true);
    expect(gone.row.text).toBe(`${cut}\n\n${NOTE}`);
    expect(columnsOf(gone.row)[0]).toMatchObject({ text: cut, truncated: true });

    const french = await prefer({ truncated: true, french: true });
    expect(french.row.text).toBe(`${cut}\n\n${NOTE_FR}`);

    // a person's message after the run, or stored text that does not begin with the column: not this answer
    const longer = `${cut} and the rest of it, which is longer.`;
    const continued = [
      { id: "u1", role: "user", kind: "text", text: "the request" },
      { id: "b1", role: "bot", kind: "text", text: longer },
      { id: "u2", role: "user", kind: "text", text: "thanks" },
    ] as Message[];
    const other = `${"B".repeat(200)}${"z".repeat(40)}`;
    const head = "A".repeat(200);
    expect(wholeRunAnswer([{ id: "u1", role: "user", kind: "text", text: "ask" }, { id: "b1", role: "bot", kind: "text", text: longer }] as Message[], cut)).toBe(longer);
    expect(wholeRunAnswer(continued, cut)).toBeUndefined();
    expect(wholeRunAnswer([{ id: "u1", role: "user", kind: "text", text: "x" }, { id: "b9", role: "bot", kind: "text", text: other }] as Message[], head)).toBeUndefined();
    expect(wholeRunAnswer([], cut)).toBeUndefined();
    const kept = await prefer({
      truncated: true,
      text: cut,
      wholeAnswer: (threadId) => (threadId === "t-a" ? wholeRunAnswer(continued, cut) : undefined),
    });
    expect(kept.row.text).toBe(`${cut}\n\n${NOTE}`);
  });

  it("leaves a whole answer unmarked when the column was not cut", async () => {
    const { row } = await prefer({ text: "Answer A" });
    expect(row.text).toBe("Answer A");
    expect(String(row.text)).not.toContain(NOTE);
  });
});
