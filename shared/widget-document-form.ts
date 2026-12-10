// Document form cards (D-20261209-003): a form a bot fills in from the pages of
// a document it is reading. Each field shows its value, where in the document
// the value came from, and the choices when the field has a list. The person
// corrects fields on the card; the server keeps those corrections and a later
// extraction never overwrites them. The card says what Create will add and
// where (the target the bot declared, fixed once the card is shown). Create is
// the card's confirm press: it reaches the bot at once as the person's own
// message, one line per field keyed by the field's name, and the bot's
// connector action runs under the organisation's usual approval rules. The bot
// then reports the created record, or the error, on the same card.
import { WIDGET_LIMITS } from "./widget-limits.ts";
import { parseWidgetInput } from "./widget.ts";
import type { WidgetRoot } from "./widget-node.ts";

export const DOCUMENT_FORM_PRESENTATION = "document_form";
export const DOCUMENT_FORM_ACTION = "create_record";
/** The press that records a correction: it never reaches the bot. */
export const DOCUMENT_FORM_CORRECT = "correct";
export const DOCUMENT_FORM_LIMITS = { fields: 20, choices: 20, passage: 240 } as const;

const NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const TOOL = /^[A-Za-z0-9_.:-]{1,64}$/;

export interface DocumentFormSource {
  /** A page, slide or sheet number, or its name. */
  page?: string;
  passage?: string;
}

export interface DocumentFormChoice { label: string; value: string }

export interface DocumentFormField {
  name: string;
  label: string;
  value: string;
  source?: DocumentFormSource;
  choices?: DocumentFormChoice[];
  /** The person set this value: extraction no longer changes it. */
  corrected?: boolean;
}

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

/** What Create will do, as the bot declared it: the connector action it will
 * call, and in plain words what that adds and where. */
export interface DocumentFormTarget { tool: string; what: string; where: string }

export interface DocumentFormInput {
  title?: string;
  document?: string;
  pages?: { read: number; total?: number };
  target?: DocumentFormTarget;
  fields: DocumentFormField[];
  result?: DocumentFormResult;
}

/** Durable state next to the tree: the person's corrections and the outcome. */
export interface WidgetDocumentForm {
  corrections: Record<string, string>;
  result?: DocumentFormResult;
}

export function isDocumentFormWidget(root: unknown): root is WidgetRoot & { type: "Card"; presentation: typeof DOCUMENT_FORM_PRESENTATION } {
  if (!root || typeof root !== "object") return false;
  const { type, presentation } = root as Record<string, unknown>;
  return type === "Card" && presentation === DOCUMENT_FORM_PRESENTATION;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number): string | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error: `document_form: ${error}` });

function parseField(raw: unknown, index: number): Parsed<DocumentFormField> {
  if (!isRecord(raw)) return bad(`fields[${index}] must be an object.`);
  const { name, label, value, source, choices } = raw;
  if (typeof name !== "string" || !NAME.test(name)) return bad(`fields[${index}].name must be 1-64 letters, digits, dots, dashes or underscores.`);
  const shown = text(label, WIDGET_LIMITS.label);
  if (!shown) return bad(`fields[${index}].label is required (up to ${WIDGET_LIMITS.label} characters).`);
  if (value !== undefined && value !== null && typeof value !== "string" && typeof value !== "number") return bad(`fields[${index}].value must be text.`);
  const held = value === undefined || value === null ? "" : String(value).trim();
  if (held.length > WIDGET_LIMITS.fieldValue) return bad(`fields[${index}].value is too long.`);
  const field: DocumentFormField = { name, label: shown, value: held };
  if (source !== undefined) {
    if (!isRecord(source)) return bad(`fields[${index}].source must be {page?, passage?}.`);
    const page = text(source.page, 80);
    const passage = text(source.passage, DOCUMENT_FORM_LIMITS.passage);
    if ((source.page !== undefined && !page) || (source.passage !== undefined && !passage)) return bad(`fields[${index}].source: page is up to 80 characters and passage up to ${DOCUMENT_FORM_LIMITS.passage}.`);
    if (page || passage) field.source = { ...(page ? { page } : {}), ...(passage ? { passage } : {}) };
  }
  if (choices !== undefined) {
    if (!Array.isArray(choices) || choices.length < 1 || choices.length > DOCUMENT_FORM_LIMITS.choices) return bad(`fields[${index}].choices is a list of 1 to ${DOCUMENT_FORM_LIMITS.choices} {label, value}.`);
    const list: DocumentFormChoice[] = [];
    for (const choice of choices) {
      const choiceLabel = isRecord(choice) ? text(choice.label, WIDGET_LIMITS.label) : undefined;
      const choiceValue = isRecord(choice) ? text(choice.value, 200) : undefined;
      if (!choiceLabel || !choiceValue || list.some((entry) => entry.value === choiceValue)) return bad(`fields[${index}].choices: each needs a label and a distinct value.`);
      list.push({ label: choiceLabel, value: choiceValue });
    }
    field.choices = list;
  }
  return { ok: true, value: field };
}

function parseResult(raw: unknown): Parsed<DocumentFormResult> {
  if (!isRecord(raw) || (raw.state !== "created" && raw.state !== "failed")) return bad("result.state must be created or failed.");
  const label = text(raw.label, WIDGET_LIMITS.label);
  const error = text(raw.error, 400);
  const url = text(raw.url, WIDGET_LIMITS.productUrl);
  if (url && !/^https:\/\//i.test(url)) return bad("result.url must be an https address.");
  const record = isRecord(raw.record) && [raw.record.product, raw.record.kind, raw.record.id].every((part) => typeof part === "string" && part && part.length <= 200)
    ? { product: raw.record.product as string, kind: raw.record.kind as string, id: raw.record.id as string } : undefined;
  if (raw.state === "created" && !label && !url && !record) return bad("result: a created record needs a label, a url or a record reference.");
  if (raw.state === "failed" && !error) return bad("result: a failure needs its error words.");
  return { ok: true, value: { state: raw.state, ...(label ? { label } : {}), ...(url ? { url } : {}), ...(record ? { record } : {}), ...(error && raw.state === "failed" ? { error } : {}) } };
}

/** A target as declared or as stored on the card; undefined when it is not one. */
export function documentFormTarget(raw: unknown): DocumentFormTarget | undefined {
  if (!isRecord(raw) || typeof raw.tool !== "string" || !TOOL.test(raw.tool)) return undefined;
  const what = text(raw.what, WIDGET_LIMITS.label);
  const where = text(raw.where, WIDGET_LIMITS.label);
  return what && where ? { tool: raw.tool, what, where } : undefined;
}

export function parseDocumentFormInput(root: WidgetRoot): Parsed<DocumentFormInput> {
  const fieldsRaw = root.fields;
  if (!Array.isArray(fieldsRaw) || fieldsRaw.length > DOCUMENT_FORM_LIMITS.fields || (fieldsRaw.length === 0 && root.result === undefined)) {
    return bad(`fields is a list of 1 to ${DOCUMENT_FORM_LIMITS.fields} {name, label, value, source?, choices?}.`);
  }
  const fields: DocumentFormField[] = [];
  for (const [index, raw] of fieldsRaw.entries()) {
    const field = parseField(raw, index);
    if (!field.ok) return field;
    if (fields.some((entry) => entry.name === field.value.name)) return bad(`fields[${index}].name repeats an earlier field.`);
    fields.push(field.value);
  }
  const out: DocumentFormInput = { fields };
  const title = text(root.title, WIDGET_LIMITS.title);
  const document = text(root.document, WIDGET_LIMITS.label);
  if ((root.title !== undefined && !title) || (root.document !== undefined && !document)) return bad("title and document are short text.");
  if (title) out.title = title;
  if (document) out.document = document;
  if (root.target !== undefined) {
    const target = documentFormTarget(root.target);
    if (!target) return bad(`target is {tool, what, where}: the connector action's name, then what Create adds and where in plain words (each up to ${WIDGET_LIMITS.label} characters).`);
    out.target = target;
  }
  if (root.pages !== undefined) {
    const pages = root.pages;
    const read = isRecord(pages) ? pages.read : undefined;
    const total = isRecord(pages) ? pages.total : undefined;
    if (!isRecord(pages) || !Number.isInteger(read) || (read as number) < 0 || (total !== undefined && (!Number.isInteger(total) || (total as number) < (read as number)))) {
      return bad("pages is {read, total?}: whole numbers, total not under read.");
    }
    out.pages = { read: read as number, ...(total !== undefined ? { total: total as number } : {}) };
  }
  if (root.result !== undefined) {
    const result = parseResult(root.result);
    if (!result.ok) return result;
    out.result = result.value;
  }
  return { ok: true, value: out };
}

/** A later extraction under the person's corrections: a corrected field keeps
 * the person's value (and offers it among its choices); every other field takes
 * the new extraction. A field the new extraction no longer lists stays when the
 * person corrected it. */
export function mergeDocumentFields(incoming: readonly DocumentFormField[], previous: readonly DocumentFormField[], corrections: Readonly<Record<string, string>>): DocumentFormField[] {
  const out = incoming.map((field): DocumentFormField => {
    const held = Object.hasOwn(corrections, field.name) ? corrections[field.name]! : undefined;
    if (held === undefined) return field;
    const choices = field.choices && held && !field.choices.some((choice) => choice.value === held) ? [...field.choices, { label: held, value: held }] : field.choices;
    return { ...field, value: held, corrected: true, ...(choices ? { choices } : {}) };
  });
  for (const field of previous) {
    if (Object.hasOwn(corrections, field.name) && !out.some((entry) => entry.name === field.name)) out.push({ ...field, value: corrections[field.name]!, corrected: true });
  }
  return out.slice(0, DOCUMENT_FORM_LIMITS.fields);
}

/** The field nodes the existing widget press path reads: a Select where the
 * field has choices, else an Input. Ids come from parseWidgetInput. */
export function documentFormNodes(fields: readonly DocumentFormField[]): Array<Record<string, unknown>> {
  return fields.map((field) => {
    const base = { name: field.name, label: field.label };
    if (field.choices) {
      const chosen = field.choices.some((choice) => choice.value === field.value) ? field.value : undefined;
      return { type: "Select", ...base, options: field.choices, ...(chosen ? { defaultValue: chosen } : {}), placeholder: "—" };
    }
    return { type: "Input", ...base, ...(field.value ? { defaultValue: field.value } : {}) };
  });
}

/** The stored tree: an ordinary widget the existing press path reads (Create is
 * its confirm, Discard its cancel), with what the card draws beside the fields.
 * The target is the tree's first line, so a client that draws the plain tree
 * says it too. */
export function documentFormRoot(
  input: Pick<DocumentFormInput, "title" | "document" | "pages">,
  fields: readonly DocumentFormField[],
  target: DocumentFormTarget,
  labels: { create: string; discard: string; target: string },
  french: boolean,
): Parsed<WidgetRoot> {
  const parsed = parseWidgetInput({
    type: "Card",
    ...(input.title ? { title: input.title } : {}),
    ...(input.document ? { caption: input.document } : {}),
    children: [{ type: "Caption", value: labels.target }, ...documentFormNodes(fields)],
    confirm: { label: labels.create, action: { type: DOCUMENT_FORM_ACTION, payload: { ...target } } },
    cancel: { label: labels.discard, action: { type: "discard_document_form" } },
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return {
    ok: true,
    value: {
      ...parsed.value,
      presentation: DOCUMENT_FORM_PRESENTATION,
      documentFields: fields.map(({ name, source, corrected }) => ({ name, ...(source ? { source } : {}), ...(corrected ? { corrected: true } : {}) })),
      ...(input.pages ? { pages: input.pages } : {}),
      target,
      french,
    },
  };
}

/** What reads where the card cannot be drawn, and what the bot is given back
 * as its own card when the person presses: the values as they stand now. */
export function documentFormText(heading: string, input: Pick<DocumentFormInput, "document" | "fields" | "result">, outcome?: string, target?: string): string {
  const lines = [`${heading}${input.document ? ` · ${input.document}` : ""}`];
  if (target) lines.push(target);
  for (const field of input.fields) {
    const from = field.source ? ` (${[field.source.page, field.source.passage ? `“${field.source.passage}”` : ""].filter(Boolean).join(", ")})` : "";
    lines.push(`${field.label}: ${field.value || "—"}${from}`);
  }
  if (outcome) lines.push(outcome);
  if (input.result?.url) lines.push(input.result.url);
  return lines.join("\n");
}

/** The person's Create message: the button's label, then one line per field,
 * emptied ones included, keyed by the field's name (names are distinct, labels
 * need not be) with the label after it for reading. A list field gives the
 * chosen option's value, the one the connector takes. */
export function documentFormPressText(label: string, fields: ReadonlyArray<Pick<DocumentFormField, "name" | "label">>, values: Readonly<Record<string, unknown>>, empty: string): string {
  return [label, ...fields.map((field) => {
    const value = typeof values[field.name] === "string" ? (values[field.name] as string).trim() : "";
    return `${field.name} (${field.label}): ${value || empty}`;
  })].join("\n");
}
