// Generated waiting cards for the tests of the grouping rule
// (D-20261212-104). Sentence templates in English and French with two or
// three named slots give cards with one, two and three questions, and one
// permission card. Each card comes with its strict repeats (the same card
// raised again: only its own envelope differs) and its near copies (one
// thing differs, be it one letter's case or one space). The tests of every
// surface read the same cases, so no surface is proven on its own examples.
// Synthetic names only. Not shipped.
import type { InboxApproval } from "./approvals-inbox.ts";
import type { ServedWaitingItem } from "./waiting-item.ts";

export interface CaseQuestion {
  text: string;
  options: string[];
}

/** One generated card, as plain data. The message every surface reads is built from it. */
export interface CaseCard {
  id: string;
  at: number;
  shape: "question" | "permission";
  botId: string;
  /** the bot that asks, when it is not the conversation's own */
  asker: string;
  threadId: string;
  tool: string;
  actionKey: string;
  /** the tool's arguments, in order: [name, value] */
  args: Array<[string, string]>;
  /**
   * Arguments nested beside the named slots. A near copy changes one value
   * inside: an id, a date, or an empty structure against a filled one, at
   * each depth. The card's own envelope is not in here.
   */
  argumentTree: Record<string, unknown>;
  subtitle: string;
  fact: string;
  questions: CaseQuestion[];
  /** The card's own envelope beyond its request id and its expiry: a reminder time, a check run, a message id. Never part of the question. */
  envelope: Record<string, unknown>;
}

export interface CasePair {
  /** what the pair proves, for a failing test's message */
  name: string;
  base: CaseCard;
  other: CaseCard;
}

interface Template {
  lang: "en" | "fr";
  tool: string;
  slots: string[];
  values: string[];
  /** a value no slot holds */
  spare: string;
  say: (values: Record<string, string>) => string;
}

const TEMPLATES: Template[] = [
  { lang: "en", tool: "files_move", slots: ["source", "target"], values: ["Alpha", "Beta"], spare: "Gamma", say: (v) => `Move the files from ${v.source} to ${v.target}?` },
  { lang: "en", tool: "text_replace", slots: ["old", "new"], values: ["Alpha", "Beta"], spare: "Gamma", say: (v) => `Replace ${v.old} with ${v.new}?` },
  { lang: "en", tool: "request_approve", slots: ["approver", "subject"], values: ["Ada", "Bob"], spare: "Carla", say: (v) => `Should ${v.approver} approve the request of ${v.subject}?` },
  { lang: "en", tool: "funds_send", slots: ["amount", "payer", "payee"], values: ["10", "Alpha", "Beta"], spare: "20", say: (v) => `Send ${v.amount} from ${v.payer} to ${v.payee}?` },
  { lang: "en", tool: "site_book", slots: ["site", "day", "team"], values: ["North", "Monday", "Web"], spare: "Tuesday", say: (v) => `Book the ${v.site} site on ${v.day} for the ${v.team} team?` },
  { lang: "en", tool: "item_transfer", slots: ["item", "source", "target"], values: ["S", "Alpha", "Beta"], spare: "T", say: (v) => `Transfer ${v.item} from ${v.source} to ${v.target}?` },
  { lang: "fr", tool: "files_move", slots: ["source", "target"], values: ["Paris", "Québec"], spare: "Lévis", say: (v) => `Déplacer les fichiers de ${v.source} vers ${v.target} ?` },
  { lang: "fr", tool: "text_replace", slots: ["old", "new"], values: ["Alpha", "Beta"], spare: "Gamma", say: (v) => `Remplacer ${v.old} par ${v.new} ?` },
  { lang: "fr", tool: "request_approve", slots: ["approver", "subject"], values: ["Ada", "Bob"], spare: "Carla", say: (v) => `Est-ce que ${v.approver} approuve la demande de ${v.subject} ?` },
  { lang: "fr", tool: "funds_send", slots: ["amount", "payer", "payee"], values: ["10", "Alpha", "Beta"], spare: "20", say: (v) => `Envoyer ${v.amount} de ${v.payer} à ${v.payee} ?` },
  { lang: "fr", tool: "site_book", slots: ["site", "day", "team"], values: ["Nord", "lundi", "Web"], spare: "mardi", say: (v) => `Réserver le site ${v.site} le ${v.day} pour l'équipe ${v.team} ?` },
  { lang: "fr", tool: "item_transfer", slots: ["item", "source", "target"], values: ["S", "Alpha", "Beta"], spare: "T", say: (v) => `Transférer ${v.item} de ${v.source} vers ${v.target} ?` },
];

const OPTIONS: Record<Template["lang"], string[][]> = {
  en: [["Yes", "No"], ["Monday", "Friday"], ["Morning", "Afternoon", "Evening"]],
  fr: [["Oui", "Non"], ["Lundi", "Vendredi"], ["Matin", "Après-midi", "Soir"]],
};
const FOLLOW_UPS: Record<Template["lang"], string[]> = {
  en: ["On which day?", "At what time of day?"],
  fr: ["Quel jour ?", "À quel moment de la journée ?"],
};
const OTHER_QUESTION: Record<Template["lang"], string> = { en: "Who should be told?", fr: "Qui faut-il avertir ?" };
const OTHER_OPTION: Record<Template["lang"], string> = { en: "Later", fr: "Plus tard" };

const record = (slots: string[], values: string[]): Record<string, string> => Object.fromEntries(slots.map((slot, index) => [slot, values[index]!]));

function baseCard(template: Template, count: number, shape: CaseCard["shape"]): CaseCard {
  const sentence = template.say(record(template.slots, template.values));
  const questions: CaseQuestion[] = shape === "permission"
    ? [{ text: sentence, options: template.lang === "fr" ? ["Autoriser", "Refuser"] : ["Allow", "Deny"] }]
    : Array.from({ length: count }, (_, index) => ({
        text: index === 0 ? sentence : FOLLOW_UPS[template.lang][index - 1]!,
        options: [...OPTIONS[template.lang][index]!],
      }));
  return {
    id: "base",
    at: 1_000,
    shape,
    botId: "bot-one",
    asker: "bot-one",
    threadId: "thread-one",
    tool: template.tool,
    actionKey: `${template.tool}-step`,
    args: template.slots.map((slot, index) => [slot, template.values[index]!]),
    argumentTree: argumentTree(),
    subtitle: template.lang === "fr" ? "Projet Boréal" : "Project Boreal",
    fact: template.lang === "fr" ? "Client Un" : "Client One",
    questions,
    envelope: {},
  };
}

const copy = (card: CaseCard, patch: Partial<CaseCard>): CaseCard => ({
  ...card,
  args: card.args.map(([name, value]) => [name, value]),
  questions: card.questions.map((question) => ({ text: question.text, options: [...question.options] })),
  argumentTree: structuredClone(card.argumentTree),
  envelope: { ...card.envelope },
  id: "other",
  at: 2_000,
  ...patch,
});

/** Nested arguments every generated card carries. The same on a strict repeat. */
function argumentTree(): Record<string, unknown> {
  return {
    runId: "run-1",
    due: "2026-05-01",
    ref: { messageId: "msg-1", sourceMessageId: "src-1" },
    schedule: { expiresAt: "2026-06-01", window: { expiresAt: "2026-06-02" } },
    changes: [{ id: "chg-1", expiresAt: "2026-07-01" }],
    tags: {},
    notes: [],
  };
}

/** One nested value differs. None may be grouped with its base. */
function argumentDepthCopies(card: CaseCard): Array<{ name: string; other: CaseCard }> {
  const fresh = () => structuredClone(card.argumentTree);
  const set = (name: string, argumentTree: Record<string, unknown>) => ({ name, other: copy(card, { argumentTree }) });
  const ref = (patch: Record<string, unknown>) => {
    const next = fresh();
    next.ref = { ...(next.ref as Record<string, unknown>), ...patch };
    return next;
  };
  const schedule = (patch: Record<string, unknown>) => {
    const next = fresh();
    next.schedule = { ...(next.schedule as Record<string, unknown>), ...patch };
    return next;
  };
  const window = (patch: Record<string, unknown>) => {
    const next = schedule({});
    const outer = next.schedule as Record<string, unknown>;
    outer.window = { ...(outer.window as Record<string, unknown>), ...patch };
    return next;
  };
  const change = (patch: Record<string, unknown>) => {
    const next = fresh();
    const row = (next.changes as Array<Record<string, unknown>>)[0] ?? {};
    next.changes = [{ ...row, ...patch }];
    return next;
  };
  return [
    set("an id at the first depth of the arguments", { ...fresh(), runId: "run-2" }),
    set("a date at the first depth of the arguments", { ...fresh(), due: "2026-12-01" }),
    set("an id at the second depth of the arguments", ref({ messageId: "msg-2" })),
    set("another id at the second depth of the arguments", ref({ sourceMessageId: "src-2" })),
    set("a date at the second depth of the arguments", schedule({ expiresAt: "2026-08-01" })),
    set("a date at the third depth of the arguments", window({ expiresAt: "2026-09-01" })),
    set("an id inside a list in the arguments", change({ id: "chg-2" })),
    set("a date inside a list in the arguments", change({ expiresAt: "2026-10-01" })),
    set("an empty object against a filled object in the arguments", { ...fresh(), tags: { site: "North" } }),
    set("an empty object against an empty list in the arguments", { ...fresh(), tags: [] }),
    set("an empty list against a filled list in the arguments", { ...fresh(), notes: ["one"] }),
    set("an empty list against a filled object in the arguments", { ...fresh(), notes: { text: "one" } }),
  ];
}

/** The card's first sentence said with other slot values; the arguments follow when `args` is set. */
function withValues(template: Template, card: CaseCard, values: string[], where: "both" | "words" | "arguments"): CaseCard {
  const next = copy(card, {});
  if (where !== "arguments") next.questions[0]!.text = template.say(record(template.slots, values));
  if (where !== "words") next.args = template.slots.map((slot, index) => [slot, values[index]!]);
  return next;
}

function swapped<T>(list: readonly T[], left: number, right: number): T[] {
  const next = [...list];
  [next[left], next[right]] = [next[right]!, next[left]!];
  return next;
}

/**
 * The same card raised again: everything it carries is the same, character
 * for character. Only its own envelope differs (its ids, its expiry, a
 * reminder, a check run). Each must be grouped with its base.
 */
function repeatsOf(card: CaseCard): Array<{ name: string; other: CaseCard }> {
  return [
    { name: "raised again as it is", other: copy(card, {}) },
    { name: "raised again and reminded since", other: copy(card, { envelope: { remindedAt: 5_000, factsAt: 6_000 } }) },
    { name: "raised again by another check run, from another message", other: copy(card, { envelope: { checkRunId: "run-9", messageId: "m-9", sourceMessageId: "s-9" } }) },
  ];
}

const loud = (text: string): string => text.toUpperCase();

/**
 * One letter's case, one space or one accent's composition differs. An
 * earlier key lowered and trimmed every text, so an id "Ab" read as "ab".
 * None may be grouped with its base.
 */
function spellingCopiesOf(card: CaseCard): Array<{ name: string; other: CaseCard }> {
  const words = (change: (text: string) => string) => copy(card, { questions: card.questions.map((question) => ({ text: change(question.text), options: [...question.options] })) });
  const options = (change: (text: string) => string) => copy(card, { questions: card.questions.map((question) => ({ text: question.text, options: question.options.map(change) })) });
  const tree = structuredClone(card.argumentTree);
  tree.ref = { ...(tree.ref as Record<string, unknown>), messageId: "MSG-1" };
  return [
    { name: "the words in other letter case", other: words(loud) },
    { name: "the words with spaces around", other: words((text) => `  ${text}  `) },
    { name: "the words with a line break after", other: words((text) => `${text}\n`) },
    { name: "the options in other letter case", other: options(loud) },
    { name: "the options with spaces around", other: options((text) => ` ${text} `) },
    { name: "the subtitle with spaces around", other: copy(card, { subtitle: `  ${card.subtitle}  ` }) },
    { name: "the fact in other letter case", other: copy(card, { fact: loud(card.fact) }) },
    { name: "an argument's value in other letter case", other: copy(card, { args: card.args.map(([name, value], index) => [name, index === card.args.length - 1 ? loud(value) : value]) }) },
    { name: "an argument's name in other letter case", other: copy(card, { args: card.args.map(([name, value], index) => [index === 0 ? loud(name) : name, value]) }) },
    { name: "an id inside the arguments in other letter case", other: copy(card, { argumentTree: tree }) },
    { name: "the tool in other letter case", other: copy(card, { tool: loud(card.tool) }) },
    { name: "the action key in other letter case", other: copy(card, { actionKey: loud(card.actionKey) }) },
  ];
}

/** One thing differs. None may be grouped with its base. */
function nearCopiesOf(template: Template, card: CaseCard): Array<{ name: string; other: CaseCard }> {
  const out: Array<{ name: string; other: CaseCard }> = [];
  const places = ["both", "words", "arguments"] as const;
  for (let left = 0; left < template.slots.length; left++) {
    for (let right = left + 1; right < template.slots.length; right++) {
      for (const where of places) {
        out.push({ name: `${template.slots[left]} and ${template.slots[right]} swapped (${where})`, other: withValues(template, card, swapped(template.values, left, right), where) });
      }
    }
    for (const where of places) {
      const values = template.values.map((value, index) => (index === left ? template.spare : value));
      out.push({ name: `${template.slots[left]} changed (${where})`, other: withValues(template, card, values, where) });
    }
  }
  // the arguments keep their order and their names
  out.push({ name: "arguments in another order", other: copy(card, { args: [...card.args].reverse() }) });
  out.push({ name: "an argument under another name", other: copy(card, { args: card.args.map(([name, value], index) => [index === 0 ? `${name}Id` : name, value]) }) });
  card.questions.forEach((question, index) => {
    question.options.forEach((_, at) => {
      const next = copy(card, {});
      next.questions[index]!.options[at] = OTHER_OPTION[template.lang];
      out.push({ name: `question ${index + 1}, option ${at + 1} changed`, other: next });
    });
    const reversed = copy(card, {});
    reversed.questions[index]!.options.reverse();
    out.push({ name: `question ${index + 1}, options in reverse order`, other: reversed });
    const fewer = copy(card, {});
    fewer.questions[index]!.options.pop();
    out.push({ name: `question ${index + 1}, one option fewer`, other: fewer });
    const more = copy(card, {});
    more.questions[index]!.options.push(OTHER_OPTION[template.lang]);
    out.push({ name: `question ${index + 1}, one option more`, other: more });
    if (card.questions.length > 1) {
      const asked = copy(card, {});
      asked.questions[index]!.text = OTHER_QUESTION[template.lang];
      out.push({ name: `question ${index + 1} of ${card.questions.length} changed`, other: asked });
      const dropped = copy(card, {});
      dropped.questions.splice(index, 1);
      out.push({ name: `question ${index + 1} of ${card.questions.length} missing`, other: dropped });
    }
  });
  if (card.questions.length > 1) {
    out.push({ name: "questions in another order", other: copy(card, { questions: swapped(card.questions, 0, card.questions.length - 1) }) });
  }
  if (card.shape === "question") {
    const added = copy(card, {});
    added.questions.push({ text: OTHER_QUESTION[template.lang], options: [...OPTIONS[template.lang][0]!] });
    out.push({ name: "one question more", other: added });
  }
  out.push({ name: "another action", other: copy(card, { actionKey: `${card.actionKey}-two` }) });
  out.push({ name: "no action key", other: copy(card, { actionKey: "" }) });
  out.push({ name: "another tool", other: copy(card, { tool: `${card.tool}_all` }) });
  out.push({ name: "another bot", other: copy(card, { botId: "bot-two", asker: "bot-two" }) });
  out.push({ name: "another bot asks in the same conversation", other: copy(card, { asker: "bot-two" }) });
  out.push({ name: "another conversation", other: copy(card, { threadId: "thread-two" }) });
  out.push({ name: "another subtitle", other: copy(card, { subtitle: `${card.subtitle} 2` }) });
  out.push({ name: "another fact", other: copy(card, { fact: `${card.fact} 2` }) });
  out.push(...argumentDepthCopies(card));
  out.push(...spellingCopiesOf(card));
  return out;
}

export interface CaseSet {
  /** the template's language, the card's shape and its number of questions */
  name: string;
  base: CaseCard;
  repeats: CasePair[];
  nearCopies: CasePair[];
}

/** Every generated set: twelve templates, each as a card with one, two and three questions and as a permission card. */
export function generatedCaseSets(): CaseSet[] {
  const sets: CaseSet[] = [];
  TEMPLATES.forEach((template, index) => {
    const shapes: Array<[CaseCard["shape"], number]> = [["question", 1], ["question", 2], ["question", 3], ["permission", 1]];
    for (const [shape, count] of shapes) {
      const base = baseCard(template, count, shape);
      const name = `${template.lang} template ${index + 1}, ${shape === "permission" ? "permission" : `${count} question${count > 1 ? "s" : ""}`}`;
      sets.push({
        name,
        base,
        repeats: repeatsOf(base).map((each) => ({ name: `${name}: ${each.name}`, base, other: each.other })),
        nearCopies: nearCopiesOf(template, base).map((each) => ({ name: `${name}: ${each.name}`, base, other: each.other })),
      });
    }
  });
  return sets;
}

/**
 * Where a card's copy lives. A permission card is written as a view of a
 * card raised in a task's conversation: it keeps that card's message and
 * request (different on every copy) and its conversation and grant scope
 * (the same). A card with one question is written as an original that has
 * a view: it keeps the view's message. The other cards carry neither.
 */
function routing(card: CaseCard): Record<string, unknown> {
  if (card.shape === "permission") return { approvalOrigin: { threadId: "thread-task", messageId: `m-src-${card.id}`, requestId: `src-${card.id}`, allowKey: `${card.tool}:grant` } };
  if (card.questions.length === 1) return { approvalDestination: { threadId: "thread-main", messageId: `m-view-${card.id}` } };
  return {};
}

/** The card's message, as a conversation holds it. Its ids and timers are the card's own envelope. */
export function caseMessage(card: CaseCard): Record<string, unknown> {
  const asked = card.shape === "question"
    ? {
        title: "Question",
        options: [],
        requestType: "question",
        questionRequest: { version: 1, questions: card.questions.map((question) => ({ question: question.text, options: question.options.map((label) => ({ label })) })) },
      }
    : { title: card.questions[0]!.text, options: [...card.questions[0]!.options], requestType: "permission" };
  return {
    id: `m-${card.id}`,
    role: "bot",
    kind: "options",
    at: card.at,
    text: "",
    from: { botId: card.asker, name: "Bot", color: "green" },
    card: {
      ...asked,
      subtitle: card.subtitle,
      requestId: `req-${card.id}`,
      tool: card.tool,
      toolInput: JSON.stringify({ ...Object.fromEntries(card.args), ...card.argumentTree }),
      ...(card.actionKey ? { askKey: card.actionKey } : {}),
      facts: [{ label: "Client", value: card.fact }],
      expiresAt: card.at + 60_000,
      ...routing(card),
      ...card.envelope,
    },
  };
}

/** The card as the served waiting list gives it. */
export function caseServedItem(card: CaseCard): ServedWaitingItem {
  return caseServedItemWith(card, caseMessage(card));
}

/** The served item of `card` carrying `message` instead of the card's own. */
export function caseServedItemWith(card: CaseCard, message: Record<string, unknown>): ServedWaitingItem {
  return {
    id: `req-${card.id}`,
    kind: card.shape === "question" ? "question" : "approval",
    botId: card.botId,
    botName: "Bot",
    threadId: card.threadId,
    messageId: `m-${card.id}`,
    at: card.at,
    ageMs: 0,
    title: "",
    text: "",
    options: [],
    answerWith: card.shape === "question" ? "option" : "decision",
    freeText: false,
    skippable: true,
    message,
  };
}

/** The card as the Inbox lists it. */
export function caseInboxRow(card: CaseCard): InboxApproval {
  return caseInboxRowWith(card, caseMessage(card));
}

/** The Inbox row of `card` carrying `message` instead of the card's own. */
export function caseInboxRowWith(card: CaseCard, message: Record<string, unknown>): InboxApproval {
  return {
    key: `${card.threadId}:req-${card.id}`,
    threadId: card.threadId,
    requestId: `req-${card.id}`,
    botId: card.botId,
    botName: "Bot",
    scope: "mine",
    kind: card.shape === "question" ? "question" : "permission",
    at: card.at,
    decidable: true,
    bulk: card.shape === "question" ? "question" : true,
    tool: card.tool,
    message,
  } as InboxApproval;
}

/**
 * What the card carries, written out by the test's own hand: the oracle the
 * tests compare the rule with. Two cards are the same question only when
 * this is the same for both, character for character. The card's own
 * envelope (its id, its time, `envelope`) is not in it.
 */
export function caseReads(card: CaseCard): string {
  return JSON.stringify([
    card.shape, card.botId, card.asker, card.threadId, card.tool, card.actionKey,
    card.args,
    exactStructure(card.argumentTree),
    card.subtitle, card.fact,
    card.questions.map((question) => [question.text, question.options]),
  ]);
}

/** A nested value with lists and records kept distinct, even when empty. */
function exactStructure(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return ["list", value.map(exactStructure)];
  return ["record", Object.entries(value).map(([name, item]) => [name, exactStructure(item)])];
}

/** The questions and choices a person reads on the card, in order, as written. A permission card asks in its title and its subtitle. */
export function caseShows(card: CaseCard): CaseQuestion[] {
  return card.questions.map((question) => ({
    text: card.shape === "permission" ? `${question.text}\n${card.subtitle}` : question.text,
    options: [...question.options],
  }));
}
