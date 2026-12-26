// The comparison card: each column in its real state, measures only when measured, Prefer only on a
// finished answer of an open card, the answers beside each other when the card is wide and stacked when not.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { comparisonLabels, comparisonRoot, type ComparisonColumn } from "../../../shared/widget-comparison";
import { widgetActions } from "../../../shared/widget";
import { WidgetComparison } from "./WidgetComparison";
import { WidgetFormProvider, type WidgetForm } from "./WidgetControls";

const columns: ComparisonColumn[] = [
  { id: "run1", engine: "Alpha", model: "alpha-large", state: "done", text: "First answer", durationMs: 6_900, costUsd: 0.0142, threadId: "t1" },
  { id: "run2", engine: "Beta", model: "beta-fast", state: "failed", reason: "not signed in", threadId: "t2" },
  { id: "run3", engine: "Gamma", model: "gamma-mini", state: "running", threadId: "t3" },
];

function render(list: ComparisonColumn[], extra: Record<string, unknown> = {}, settled?: { label: string }, answer?: string) {
  const built = comparisonRoot({ prompt: "Summarise", columns: list, french: false });
  if (!built.ok) throw new Error(built.error);
  const root = { ...built.value, ...extra };
  const form = {
    uid: "u", values: {}, setValue: () => {}, locked: Boolean(settled), errorId: "e", fields: new Map(),
    actions: new Map(widgetActions(root).map((entry) => [entry.ref, entry])), press: () => {}, imagesAllowed: false,
    allowImages: () => {}, labelled: new Set<string>(), compact: false, name: "",
  } as unknown as WidgetForm;
  return renderToStaticMarkup(createElement(WidgetFormProvider, { value: form },
    createElement(WidgetComparison, { root, messageId: "m1", surface: "s", ...(answer ? { answer } : {}), ...(settled ? { settled: { ref: "x", tone: "confirm", at: 1, ...settled } } : {}) } as never)));
}

describe("WidgetComparison", () => {
  it("shows each column in its own state: finished, failed with its reason, still running", () => {
    const html = render(columns);
    expect(html).toContain('data-comparison-column="run1" data-state="done"');
    expect(html).toContain('data-comparison-column="run2" data-state="failed"');
    expect(html).toContain('data-comparison-column="run3" data-state="running"');
    expect(html).toContain("Failed: not signed in");
    expect(html).toContain("Running…");
    expect(html).toContain("First answer");
    expect(html.match(/<article [^>]*data-comparison-column=[^>]*class="[^"]* inset-ring inset-ring-ink/g)).toHaveLength(columns.length);
  });

  it("shows the duration and cost that were measured, and nothing for what was not", () => {
    const html = render(columns);
    expect(html).toContain("6.9 s");
    expect(html).toContain("$0.01");
    // the failed and running columns have neither
    expect(html.match(/data-comparison-measure/g)).toHaveLength(2);
  });

  it("puts Prefer on a finished answer and Stop beside the results while a run is going", () => {
    const html = render(columns);
    expect(html.match(/>Prefer</g)).toHaveLength(1);
    expect(html).toContain(">Stop<");
    const finished = render(columns.map((column) => ({ ...column, state: "done" as const, text: "x" })));
    expect(finished.match(/>Prefer</g)).toHaveLength(3);
    expect(finished).not.toContain(">Stop<");
  });

  it("lays the answers side by side on a wide card and stacked on a narrow one", () => {
    const html = render(columns);
    expect(html).toContain("grid-cols-1");
    expect(html).toContain("@[36rem]:grid-cols-2");
    expect(html).toContain("@[56rem]:grid-cols-3");
  });

  it("keeps the preferred answer open and folds the others, still readable", () => {
    const done = columns.map((column) => ({ ...column, state: "done" as const, text: `Text of ${column.id}` }));
    const html = render(done, { preferred: "run2" }, { label: "Preferred answer" });
    expect(html).toContain('data-comparison-column="run2" data-state="done" data-preferred="true"');
    expect(html.match(/<details/g)).toHaveLength(2);
    expect(html).toContain("Text of run1");
    expect(html).toContain("Preferred answer");
    expect(html).not.toContain(">Prefer<");
  });
  it("shows the kept answer whole once it is preferred, and the cut share with its note before", () => {
    const cut: ComparisonColumn[] = [
      { id: "run1", engine: "Alpha", model: "alpha-large", state: "done", text: "The beginning", truncated: true, threadId: "t1" },
      { id: "run2", engine: "Beta", model: "beta-fast", state: "done", text: "Short", threadId: "t2" },
    ];
    const open = render(cut);
    expect(open).toContain("The beginning");
    expect(open).not.toContain("and the end");
    expect(open).toContain("shortened");
    // the note on the card is the sentence a cut answer keeps for the next turn
    expect(open).toContain(comparisonLabels(false).shortened);
    const kept = render(cut, { preferred: "run1" }, { label: "Preferred answer" }, "The beginning and the end");
    expect(kept).toContain("The beginning and the end");
    expect(kept).not.toContain("shortened");
  });
});
