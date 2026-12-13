// Durable document-form state kept on the widget payload. Apart from the
// reader that builds the card (shared/widget-document-form.ts calls
// parseWidgetInput in shared/widget.ts) so that reader can use the reader
// without an import going round (scripts/testing/madge-cycles.guard.test.ts).
// Read these types through shared/widget-document-form.ts.

export interface DocumentFormResult {
  state: "created" | "failed";
  /** What the created record is called. */
  label?: string;
  /** Where to open it. */
  url?: string;
  /** The same record as a Sagax record reference, when the connector has one. */
  record?: { product: string; kind: string; id: string };
  error?: string;
}

/** Durable state next to the tree: the person's corrections and the outcome. */
export interface WidgetDocumentForm {
  corrections: Record<string, string>;
  result?: DocumentFormResult;
}
