// What a bot reads, on demand, about each show_widget card presentation
// (Card.presentation). The loaded show_widget description only lists the
// names and points here (agents-widget-tools.ts), because that description is
// sent on every turn and the catalog byte budgets are frozen
// (agents-catalog-wire, agents-catalog-budget, agents-catalog-deferred tests).
// The full shape, the limits and an example live in this registry and are
// served by the existing sagax_help route as the reference
// "prompt:widget-cards" (server/context/prompt-references.ts). A new card
// presentation adds one entry here, never a paragraph to the tool description.
// The server's own validation of each card is unchanged; its refusals name
// what is wrong and end with WIDGET_PRESENTATION_POINTER.
import { WIDGET_ICON_NAMES } from "./widget-limits.ts";

export const WIDGET_PRESENTATION_HELP_ID = "widget-cards";
export const WIDGET_PRESENTATION_POINTER = `Shapes: sagax_help question "prompt:${WIDGET_PRESENTATION_HELP_ID}".`;

export interface WidgetPresentationHelp {
  /** The value of Card.presentation, or for a card another tool draws (see `tool`) the card's own name. */
  name: string;
  /** Set when another tool draws this card (run_with_engine for a comparison): it is read here but is no show_widget presentation. */
  tool?: string;
  /** A few words kept in the loaded show_widget line, only where a wrong use must be stopped before the bot reads the help (the writing card). */
  hint?: string;
  /** Where it is offered. "direct" cards are refused in a room. */
  where: "direct" | "everywhere";
  /** The full instructions: when to use it, the shape, the limits, what follows a call. */
  help: string;
}

// One entry per presentation, in the order a bot reads them. Each lot adds
// its own entry at the end of the list.
export const WIDGET_PRESENTATIONS: readonly WidgetPresentationHelp[] = [
  {
    name: "suggestions",
    where: "everywhere",
    help:
      `Relevant follow-ups to your reply the person can tap. {type:"Card",presentation:"suggestions",chips:[{label,icon}],cards:[{label,icon,description}]}. Exactly 3 chips and 2 cards, distinct labels phrased as requests the person would send you; a card's description is one line. A tap sends the label as their next message at once. Icons: ${WIDGET_ICON_NAMES.join(", ")} (search, mail, chart and calendar suit most). In a room, give the same follow-ups as text.`,
  },
  {
    name: "code_change",
    where: "direct",
    help:
      `A proposed edit to one file, direct chat only. {type:"Card",presentation:"code_change",path,before,after,caption?}. path is project-relative; before is the exact text to replace and must occur once in the file; after is its replacement and differs from before; caption is at most 240 characters. End the turn after showing it, and do not edit the file yourself: the file changes only when the person chooses Apply on the card.`,
  },
  {
    name: "routine_schedule",
    where: "everywhere",
    help:
      `A saved routine's schedule, with its own controls. {type:"Card",presentation:"routine_schedule",routineId}. routineId is the id of a routine saved in this conversation (letters, digits, - and _, at most 128 characters); never write labels, dates or buttons yourself. It needs no reply. The only card besides suggestions that a room accepts.`,
  },
];

const SHOW_WIDGET_PRESENTATIONS = WIDGET_PRESENTATIONS.filter((entry) => !entry.tool);
const KNOWN = new Set(SHOW_WIDGET_PRESENTATIONS.map((entry) => entry.name));

/** The names the loaded show_widget line lists after "suggestions". */
export function otherPresentationNames(): string {
  return SHOW_WIDGET_PRESENTATIONS.filter((entry) => entry.name !== "suggestions").map((entry) => (entry.hint ? `${entry.name} (${entry.hint})` : entry.name)).join(", ");
}

/** The reference sagax_help serves for "prompt:widget-cards". */
export function widgetPresentationHelp(): string {
  return [
    "Card presentations for show_widget (update_widget revises one in place). Every other card is a plain widget tree.",
    ...WIDGET_PRESENTATIONS.map((entry) => `- ${entry.name}${entry.tool ? ` (called through ${entry.tool})` : ""}: ${entry.help}`),
  ].join("\n");
}

/** A Card whose presentation is a string, whatever it names. */
function presentationOf(widget: unknown): string | undefined {
  if (!widget || typeof widget !== "object") return undefined;
  const { type, presentation } = widget as Record<string, unknown>;
  return type === "Card" && typeof presentation === "string" ? presentation : undefined;
}

/** The refusal for a Card with a presentation the catalog does not know,
 * naming the ones it does, or for a routine_schedule without a usable
 * routineId (routineOk false); undefined for any other card. */
export function unknownPresentationRefusal(widget: unknown, routineOk: boolean): string | undefined {
  const name = presentationOf(widget);
  if (name === "routine_schedule" && !routineOk) {
    return `routine_schedule needs routineId, the id of a routine saved in this conversation (letters, digits, - and _, up to 128 characters). ${WIDGET_PRESENTATION_POINTER}`;
  }
  if (name === undefined || KNOWN.has(name)) return undefined;
  const known = SHOW_WIDGET_PRESENTATIONS.map((entry) => entry.name).join(", ");
  return `presentation "${name.slice(0, 40)}" is not one of: ${known}. Leave presentation out for an ordinary card. ${WIDGET_PRESENTATION_POINTER}`;
}

/** A card of a known presentation that failed its check: the reason, then
 * where its shape is read. Any other card keeps its reason as it was. */
export function presentationRefusal(widget: unknown, reason: string): string {
  const name = presentationOf(widget);
  return name !== undefined && KNOWN.has(name) ? `${reason} ${WIDGET_PRESENTATION_POINTER}` : reason;
}
