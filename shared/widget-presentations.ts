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
// what is wrong, then the shape of the presentation tried, then WIDGET_PRESENTATION_POINTER.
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
  /** The calling shape alone, a sentence or two: what every refusal of a call to this presentation carries, so a bot that never read the help recovers in one retry. */
  shape: string;
  /** The full instructions: when to use it, the shape, the limits, what follows a call. */
  help: string;
}

// One entry per presentation, in the order a bot reads them. Each lot adds
// its own entry at the end of the list.
export const WIDGET_PRESENTATIONS: readonly WidgetPresentationHelp[] = [
  {
    name: "suggestions",
    where: "everywhere",
    shape: `{type:"Card",presentation:"suggestions",chips:[{label,icon}],cards:[{label,icon,description}]}: exactly 3 chips and 2 cards, distinct labels phrased as requests, icon a widget icon (search, mail, chart, calendar suit most), a card's description one line.`,
    help:
      `Relevant follow-ups to your reply the person can tap. {type:"Card",presentation:"suggestions",chips:[{label,icon}],cards:[{label,icon,description}]}. Exactly 3 chips and 2 cards, distinct labels phrased as requests the person would send you; a card's description is one line. A tap sends the label as their next message at once. Icons: ${WIDGET_ICON_NAMES.join(", ")} (search, mail, chart and calendar suit most). In a room, give the same follow-ups as text.`,
  },
  {
    name: "code_change",
    where: "direct",
    shape: `{type:"Card",presentation:"code_change",path,before,after,caption?}: path project-relative, before the exact text to replace (it occurs once), after differs from before, caption up to 240 characters. Direct chat only; end the turn after showing it.`,
    help:
      `A proposed edit to one file, direct chat only. {type:"Card",presentation:"code_change",path,before,after,caption?}. path is project-relative; before is the exact text to replace and must occur once in the file; after is its replacement and differs from before; caption is at most 240 characters. End the turn after showing it, and do not edit the file yourself: the file changes only when the person chooses Apply on the card.`,
  },
  {
    name: "routine_schedule",
    where: "everywhere",
    shape: `{type:"Card",presentation:"routine_schedule",routineId}: routineId is the id of a routine saved in this conversation (letters, digits, - and _, up to 128 characters), nothing else.`,
    help:
      `A saved routine's schedule, with its own controls. {type:"Card",presentation:"routine_schedule",routineId}. routineId is the id of a routine saved in this conversation (letters, digits, - and _, at most 128 characters); never write labels, dates or buttons yourself. It needs no reply. The only card besides suggestions that a room accepts.`,
  },
  {
    name: "quiz",
    where: "direct",
    shape: `{type:"Card",presentation:"quiz",title?,questions:[{question,options,answer,explanation?}]}: 1 to 20 questions; question up to 300 characters; options a list of 2 to 6 texts of up to 120 characters each; answer the index (from 0) of the right option; explanation up to 500 characters; title up to 120. Direct chat only, show_widget only.`,
    help:
      `A quiz the person takes one question at a time, direct chat only. {type:"Card",presentation:"quiz",title?,questions:[{question,options,answer,explanation?}]}. 1 to 20 questions; question is at most 300 characters; options is a list of 2 to 6 texts of at most 120 characters each; answer is the index (from 0) of the right option; explanation (at most 500 characters) is shown once the person answered; title is at most 120 characters. The card grades each answer itself, shows the correction and keeps the score: end the turn after showing it and never repeat the answers in text. A quiz is fixed once shown: update_widget is refused, show a new one.`,
  },
  {
    name: "document_form",
    where: "direct",
    shape: `{type:"Card",presentation:"document_form",target:{tool,what,where},document?,pages?:{read,total?},fields:[{name,label,value,source?:{page,passage},choices?:[{label,value}]}],result?}: target: the action Create runs, what it adds, where; 1 to 20 fields: a distinct name (up to 64 letters, digits, . - _), a label (up to 80 characters), a text value; passage up to 240 characters; direct chat only.`,
    help:
      `A form you fill in from the pages of a document you are reading, direct chat only. {type:"Card",presentation:"document_form",target:{tool,what,where},document?,pages?:{read,total?},fields:[{name,label,value,source?:{page,passage},choices?:[{label,value}]}],result?}. target is required: tool is the name of the connector action Create will run, what and where say in plain words what it adds and where (each at most 80 characters); the card shows them to the person and they cannot change once it is shown: for another target, show a new form. 1 to 20 fields, each with a distinct name (at most 64 letters, digits, . - _), a label (at most 80 characters), the extracted value as text (at most 2000 characters) and, when you know it, source {page, passage} (the page at most 80 characters, the passage at most 240); choices (1 to 20 distinct {label, value}, a label at most 80 characters, a value at most 200) turns a field into a list. document is the document's short name, pages says how many pages you have read of how many. Revise it with update_widget as you read more pages: a field the person corrected keeps their value. Create is their press and arrives as their next message, one line per field, "name (label): value": a list field gives the chosen option's value, and a field the person emptied reads (empty), or (vide) in French. Call the target's connector action with exactly those values, an emptied field left empty, then call update_widget with result {state:"created",label?,url?} (an https address) or {state:"failed",error}. A result is refused before the person pressed Create. If your turn ends with no result, the card comes back to the person as failed, with why.`,
  },
  {
    name: "comparison",
    tool: "run_with_engine",
    where: "direct",
    shape: `run_with_engine also:[{engine,model?}]: 1 to 2 more runs besides engine and message (2 to 3 in all, no engine and model twice), each with an engine id as a refusal lists them and an optional model; only when the person asks to compare, direct chat only.`,
    help:
      `The same request answered on several engines or models side by side, only when the person asks to compare, in a direct chat. Not a show_widget card: call run_with_engine with engine, message and also: [{engine,model?}], 1 to 2 more runs (2 to 3 in all, never the same engine and model twice; engine ids as a refusal lists them, model optional). The server opens one thread per run, draws one card with each answer, its model, duration and cost, and fills it as each run ends. End your turn with one short line and do not answer for them: the person reads the columns and presses Prefer on one, which keeps that whole answer as the reply, folds the others and stops runs still going.`,
  },
  {
    name: "writing",
    hint: "real writing only",
    where: "direct",
    shape: `{type:"Card",presentation:"writing",phases:[{label,state:"waiting"|"active"|"done"}]}: 2 to 6 phases, each label at most 48 characters, at most one active; only for real writing, direct chat only.`,
    help:
      `The phases of a piece of real writing (a document, an article, an email draft) you are producing, direct chat only. Never for a short answer or a reply that needs no phases. {type:"Card",presentation:"writing",phases:[{label,state:"waiting"|"active"|"done"}]}. 2 to 6 phases, each label at most 48 characters, at most one active. Show it before you start, then call show_widget again with the new states as each phase starts and ends, finishing with every phase done. It appears on your live reply and nothing is stored: write the piece itself as your reply.`,
  },
];

const SHOW_WIDGET_PRESENTATIONS = WIDGET_PRESENTATIONS.filter((entry) => !entry.tool);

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

function entryOf(name: string): WidgetPresentationHelp | undefined {
  return SHOW_WIDGET_PRESENTATIONS.find((entry) => entry.name === name);
}

/** What ends a refusal: the shape of the presentation the call was trying,
 * then where the full help is read. Sent only on a failed call, never in the
 * loaded catalog. */
function withShape(entry: WidgetPresentationHelp, reason: string): string {
  return `${reason} Shape: ${entry.shape} ${WIDGET_PRESENTATION_POINTER}`;
}

/** A Card that draws as an ordinary card does today: its children are what
 * it shows, so a presentation it does not use is dropped, as it always was. */
function hasChildren(widget: unknown): boolean {
  const { children } = widget as Record<string, unknown>;
  return Array.isArray(children) && children.length > 0;
}

/** The refusal for a Card that names a presentation the catalog does not
 * know, or routine_schedule without a usable routineId (routineOk false), and
 * has no children to draw as an ordinary card; undefined for any other card
 * (a Card with children and such a presentation draws as an ordinary card). */
export function unknownPresentationRefusal(widget: unknown, routineOk: boolean): string | undefined {
  const name = presentationOf(widget);
  if (name === undefined || hasChildren(widget)) return undefined;
  if (name === "routine_schedule") {
    return routineOk ? undefined : withShape(entryOf(name)!, "routine_schedule needs routineId.");
  }
  if (entryOf(name)) return undefined;
  const known = SHOW_WIDGET_PRESENTATIONS.map((entry) => entry.name).join(", ");
  const reason = `presentation "${name.slice(0, 40)}" is not one of: ${known}. Leave presentation out for an ordinary card with children.`;
  const near = entryOf(name.trim().toLowerCase());
  if (near) return withShape(near, reason);
  return `${reason} Shapes: ${SHOW_WIDGET_PRESENTATIONS.map((entry) => `${entry.name} ${entry.shape}`).join(" ")} ${WIDGET_PRESENTATION_POINTER}`;
}

/** A card of a known presentation that failed (its own check or the
 * server's): the reason, the shape of that presentation, then where the full
 * help is read. Any other card keeps its reason as it was. */
export function presentationRefusal(widget: unknown, reason: string): string {
  const name = presentationOf(widget);
  const entry = name === undefined ? undefined : entryOf(name);
  return entry ? withShape(entry, reason) : reason;
}

/** A refusal of a call that another tool takes (a comparison through
 * run_with_engine): the reason, that presentation's shape, then the pointer. */
export function shapedRefusal(name: string, reason: string): string {
  const entry = WIDGET_PRESENTATIONS.find((item) => item.name === name);
  return entry ? withShape(entry, reason) : reason;
}
