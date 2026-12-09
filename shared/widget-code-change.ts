import { WIDGET_LIMITS } from "./widget-limits.ts";
import type { WidgetRoot } from "./widget-node.ts";

export const CODE_CHANGE_PRESENTATION = "code_change";
export const CODE_CHANGE_ACTION = "decide_code_change";
export const CODE_CHANGE_MAX_BYTES = 64_000;

export function isCodeChangeWidget(root: unknown): root is WidgetRoot & { type: "Card"; presentation: typeof CODE_CHANGE_PRESENTATION } {
  if (!root || typeof root !== "object") return false;
  const { type, presentation } = root as Record<string, unknown>;
  return type === "Card" && presentation === CODE_CHANGE_PRESENTATION;
}

export function parseCodeChangeInput(root: WidgetRoot) {
  const { path, before, after, caption } = root;
  if (typeof path !== "string" || typeof before !== "string" || !before ||
      typeof after !== "string" || before === after || before.includes("\0") || after.includes("\0") ||
      before.length + after.length > WIDGET_LIMITS.bytes ||
      (caption !== undefined && (typeof caption !== "string" || caption.length > WIDGET_LIMITS.caption))) {
    return { ok: false as const, error: "code_change needs a relative path, a unique exact before passage, its replacement after, and an optional caption (240 characters)." };
  }
  return { ok: true as const, value: { path, before, after, caption: caption?.trim() } };
}

/** Durable data for the server's action. The widget tree carries its preview. */
export interface WidgetCodeChange {
  owner: string;
  target: string;
  base: string;
  result: string;
  start: number;
  length: number;
  replacement: string;
}
