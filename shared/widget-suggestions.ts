import type { WidgetRoot } from "./widget-node.ts";
import { WIDGET_ICON_NAMES, WIDGET_LIMITS } from "./widget-limits.ts";

export function isSuggestionsWidget(root: WidgetRoot | undefined): boolean {
  return root?.type === "Card" && root.presentation === "suggestions";
}

function plainLine(raw: unknown, max: number): string | undefined {
  if (typeof raw !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(raw)) return undefined;
  const value = raw.trim();
  return value && value.length <= max ? value : undefined;
}

/** Build ordinary widget buttons with server-defined submit behavior. */
export function suggestionsInput(
  raw: Record<string, unknown>,
  fail: (path: string, message: string) => never,
): Record<string, unknown> {
  const { chips, cards } = raw;
  if (raw.type !== "Card" || !Array.isArray(chips) || chips.length !== 3 || !Array.isArray(cards) || cards.length !== 2) {
    return fail("widget", "a suggestions Card needs three chips and two cards");
  }
  function button(item: unknown, path: string, detail: boolean) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return fail(path, "must be an object");
    const { label, icon, description } = item as Record<string, unknown>;
    const title = plainLine(label, WIDGET_LIMITS.label);
    if (!title) return fail(`${path}.label`, `needs a single line of 1 to ${WIDGET_LIMITS.label} characters`);
    if (typeof icon !== "string" || !WIDGET_ICON_NAMES.includes(icon)) return fail(`${path}.icon`, `must name a supported widget icon: ${WIDGET_ICON_NAMES.join(", ")}`);
    const caption = detail ? plainLine(description, WIDGET_LIMITS.caption) : undefined;
    if (detail && !caption) return fail(`${path}.description`, `needs a single line of 1 to ${WIDGET_LIMITS.caption} characters`);
    return { type: "Button", label: title, iconStart: icon, description: caption, submit: true, onClickAction: { type: "suggest" } };
  }
  return {
    type: "Card", presentation: "suggestions",
    children: [...chips.map((chip, index) => button(chip, `widget.chips[${index}]`, false)),
      ...cards.map((card, index) => button(card, `widget.cards[${index}]`, true))],
  };
}

/** The same choices are readable when the client only draws the message text. */
export function suggestionsText(root: WidgetRoot): string {
  const literal = (text: string) => text.replace(/[\\`*_[\]<>|~$]/g, "\\$&");
  return (root.children ?? []).map(({ label, description }) =>
    `- ${literal(String(label))}${typeof description === "string" ? `: ${literal(description)}` : ""}`,
  ).join("\n");
}
