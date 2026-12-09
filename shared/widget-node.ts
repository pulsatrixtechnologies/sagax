// The canonical widget node shape (#6963), apart from the reader that builds
// it (shared/widget.ts): shared/widget-suggestions.ts reads it while that
// reader reads the suggestions the reader itself imports, so the shape sits
// below both and no import goes round. Read it through shared/widget.ts.

/** One canonical node. `id` is assigned by the reader ("n1", "n2", ... in
 * document order) and is how a press names its button. Props are per type;
 * see the spec. */
export interface WidgetNode {
  type: string;
  id: string;
  children?: WidgetNode[];
  [prop: string]: unknown;
}

/** A canonical root: type "Card" or "ListView". */
export type WidgetRoot = WidgetNode;