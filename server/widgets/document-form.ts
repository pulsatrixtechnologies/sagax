// Document form cards (D-20261209-003, shared/widget-document-form.ts): the
// server side. A bot posts the card with show_widget and revises it with
// update_widget as it reads more pages. The tree stored is an ordinary widget
// (an Input or a Select per field, a Create confirm, a Discard cancel), so the
// existing press path collects the values and sends them to the bot at once.
// What this file adds: the person's corrections, kept per field and applied
// over every later extraction; the target, fixed once the card is shown; the
// Create message, written from what the person has on the card; and the
// outcome, reported by the bot or, when the turn that carried Create ends
// without one, given back by the watch a Booking already has
// (booking-outcome.ts).
import {
  documentFormPressText, documentFormRoot, documentFormTarget, documentFormText, mergeDocumentFields, parseDocumentFormInput,
  type DocumentFormField, type DocumentFormInput, type DocumentFormResult, type DocumentFormTarget, type WidgetDocumentForm,
} from "../../shared/widget-document-form.ts";
import { WIDGET_LIMITS, type WidgetPayload, type WidgetRoot, type WidgetSettled } from "../../shared/widget.ts";
import { redactSecretsInText } from "../redact.ts";
import type { Message } from "../store.ts";
import type { AgentCardResult, AgentCardStore } from "./chat-card-types.ts";

function words(french: boolean) {
  return french
    ? {
      create: "Créer", discard: "Abandonner", heading: "Formulaire tiré d’un document", created: "Enregistrement créé", failed: "Création échouée",
      creating: "Création en cours…", sensitive: "Le formulaire contient du texte sensible. Laisse ces champs de côté.", empty: "(vide)",
      target: (target: DocumentFormTarget) => `Créer ajoute : ${target.what} · Dans : ${target.where}`,
      endings: {
        refused: "Refusé par une règle d’approbation.", declined: "L’approbation a été déclinée.", unanswered: "L’approbation est restée sans réponse.",
        stopped: "Le travail a été arrêté avant le résultat. Vérifie avant de créer de nouveau.",
        failed: "Le bot a rencontré une erreur avant le résultat. Vérifie avant de créer de nouveau.",
        none: "Le bot a terminé sans donner de résultat. Vérifie avant de créer de nouveau.",
        unknown: "Le serveur a redémarré avant le résultat. Vérifie avant de créer de nouveau.",
      },
    }
    : {
      create: "Create", discard: "Discard", heading: "Form from a document", created: "Record created", failed: "Creation failed",
      creating: "Creating…", sensitive: "The form contains sensitive text. Leave those fields out.", empty: "(empty)",
      target: (target: DocumentFormTarget) => `Create adds: ${target.what} · In: ${target.where}`,
      endings: {
        refused: "Refused by an approval rule.", declined: "The approval was declined.", unanswered: "The approval got no answer.",
        stopped: "The work was stopped before a result came back. Check before you create again.",
        failed: "The bot hit an error before a result came back. Check before you create again.",
        none: "The bot finished without reporting a result. Check before you create again.",
        unknown: "The server restarted before a result came back. Check before you create again.",
      },
    };
}

type Words = ReturnType<typeof words>;
/** How the turn that carried Create ended when it left no outcome on the card. */
export type DocumentFormEnding = keyof Words["endings"];

function outcomeText(result: DocumentFormResult | undefined, label: Words): string | undefined {
  if (!result) return undefined;
  return result.state === "created" ? `${label.created}${result.label ? `: ${result.label}` : ""}` : `${label.failed}: ${result.error ?? ""}`.trim();
}

/** The stored row's tree, display props and fallback text for these fields. */
function build(input: DocumentFormInput, fields: DocumentFormField[], state: WidgetDocumentForm, french: boolean, target: DocumentFormTarget | undefined):
  { ok: true; root: WidgetRoot; text: string } | { ok: false; error: string } {
  const label = words(french);
  if (!target) return { ok: false, error: "document_form: target {tool, what, where} is required: the card tells the person what Create adds and where." };
  const made = documentFormRoot(input, fields, target, { create: label.create, discard: label.discard, target: label.target(target) }, french);
  if (!made.ok) return { ok: false, error: made.error };
  const root = made.value;
  const text = documentFormText(input.title ?? label.heading, { document: input.document, fields, result: state.result }, outcomeText(state.result, label), label.target(target));
  const sized = JSON.stringify({ root, state }).length > WIDGET_LIMITS.bytes;
  return sized ? { ok: false, error: "The form is too large for one card. Show fewer fields." } : { ok: true, root, text: text.slice(0, WIDGET_LIMITS.fallback) };
}

/** What the card's `documentFields` and tree hold back as fields. */
function storedFields(root: WidgetRoot): DocumentFormField[] {
  const shown = Array.isArray(root.documentFields) ? root.documentFields as Array<Record<string, unknown>> : [];
  const nodes = new Map<string, Record<string, unknown>>();
  const walk = (node: Record<string, unknown>) => {
    if (typeof node.name === "string") nodes.set(node.name, node);
    if (Array.isArray(node.children)) for (const child of node.children) walk(child as Record<string, unknown>);
  };
  walk(root);
  return shown.flatMap((entry) => {
    const node = nodes.get(String(entry.name));
    if (!node) return [];
    const options = Array.isArray(node.options) ? node.options as Array<{ label: string; value: string }> : undefined;
    return [{
      name: String(entry.name), label: String(node.label ?? entry.name), value: typeof node.defaultValue === "string" ? node.defaultValue : "",
      ...(entry.source ? { source: entry.source as DocumentFormField["source"] } : {}),
      ...(entry.corrected ? { corrected: true } : {}),
      ...(options ? { choices: options } : {}),
    }];
  });
}

/** The same card with this state: its own title, document, pages and target, its fields under the corrections. */
function rebuilt(widget: WidgetPayload, state: WidgetDocumentForm) {
  const root = widget.root;
  const fields = storedFields(root);
  const merged = mergeDocumentFields(fields, fields, state.corrections);
  return build({
    title: typeof root.title === "string" ? root.title : undefined, document: typeof root.caption === "string" ? root.caption : undefined,
    pages: root.pages as DocumentFormInput["pages"], fields: merged,
  }, merged, state, root.french === true, documentFormTarget(root.target));
}

/** The corrections with what a press carried: a value that differs from the card's is the person's. */
function withSent(fields: readonly DocumentFormField[], values: Readonly<Record<string, unknown>> | undefined, corrections: Readonly<Record<string, string>>): Record<string, string> {
  const out = { ...corrections };
  for (const field of fields) {
    const sent = values?.[field.name];
    if (typeof sent === "string" && sent !== field.value) out[field.name] = sent;
  }
  return out;
}

/** A pressed card given back with a failure: Create can be pressed again, and
 * what was sent is kept, so the next Create sends what the person had. */
function failedCard(widget: WidgetPayload, result: DocumentFormResult): { text: string; widget: WidgetPayload } | undefined {
  const { settled, ...open } = widget;
  const state: WidgetDocumentForm = { corrections: withSent(storedFields(widget.root), settled?.values, widget.documentForm?.corrections ?? {}), result };
  const built = rebuilt(widget, state);
  return built.ok ? { text: built.text, widget: { ...open, root: built.root, documentForm: state } } : undefined;
}

const sameTarget = (a: DocumentFormTarget, b: DocumentFormTarget) => a.tool === b.tool && a.what === b.what && a.where === b.where;

export function postDocumentForm(args: {
  store: AgentCardStore;
  threadId: string;
  root: WidgetRoot;
  french: boolean;
  authored?(messageId: string): void;
  previous?: Message;
}): AgentCardResult {
  const input = parseDocumentFormInput(args.root);
  if (!input.ok) return { ...input, status: 400 };
  if (JSON.stringify(input.value) !== redactSecretsInText(JSON.stringify(input.value))) return { ok: false, status: 400, error: words(args.french).sensitive };
  const before = args.previous?.widget;
  const settled = before?.settled;
  // What Create will add, and where, is what the person read on the card: it never changes under them.
  const shown = before ? documentFormTarget(before.root.target) : undefined;
  if (shown && input.value.target && !sameTarget(shown, input.value.target)) {
    return { ok: false, status: 409, error: "The target of a form is fixed once the card is shown. To create something else, show a new form with show_widget." };
  }
  const target = shown ?? input.value.target;
  // An outcome follows a press: a card never reads Created (or failed) before the person pressed Create.
  const pressed = settled ? settled.ref === "confirm" : before?.documentForm?.result !== undefined;
  if (input.value.result && !pressed) return { ok: false, status: 409, error: "The person has not pressed Create on this form: there is no outcome to report yet." };
  if (settled && !input.value.result) return { ok: false, status: 409, error: "The person already pressed Create. Report the outcome with result {state, label?, url?, record?, error?}." };
  const result = input.value.result ?? before?.documentForm?.result;
  if (before && settled && result?.state === "failed") {
    const back = failedCard(before, result);
    const message = back && args.store.patchMessage(args.threadId, args.previous!.id, back);
    if (!message) return { ok: false, status: 404, error: "That form is no longer in this conversation." };
    args.authored?.(message.id);
    return { ok: true, messageId: message.id };
  }
  const state: WidgetDocumentForm = { corrections: { ...before?.documentForm?.corrections } };
  const previousFields = before ? storedFields(before.root) : [];
  // An answered form keeps its fields: only the outcome can still change.
  // An update that only reports an outcome carries no fields: the form keeps the ones it has.
  const keep = Boolean(settled) || (before !== undefined && input.value.fields.length === 0);
  const fields = keep ? previousFields : mergeDocumentFields(input.value.fields, previousFields, state.corrections);
  if (result) state.result = result;
  const merged: DocumentFormInput = { ...input.value, ...(keep ? { title: typeof before!.root.title === "string" ? before!.root.title : undefined, document: typeof before!.root.caption === "string" ? before!.root.caption : undefined, pages: before!.root.pages as DocumentFormInput["pages"] } : {}) };
  const built = build(merged, fields, state, args.french, target);
  if (!built.ok) return { ok: false, status: 400, error: built.error };
  // A creation settles the card (one reported after an earlier failure too).
  const answer: WidgetSettled | undefined = settled ?? (result?.state === "created" ? { ref: "confirm", label: words(args.french).created, tone: "confirm", at: Date.now() } : undefined);
  const widget: WidgetPayload = {
    v: 1, root: built.root, documentForm: state,
    ...(args.previous ? { rev: (before?.rev ?? 0) + (result ? 0 : 1) } : {}),
    ...(answer ? { settled: answer } : {}),
  };
  if (args.previous) {
    const message = args.store.patchMessage(args.threadId, args.previous.id, { text: built.text, widget });
    if (!message) return { ok: false, status: 404, error: "That form is no longer in this conversation." };
    args.authored?.(message.id);
    return { ok: true, messageId: message.id };
  }
  const message = args.store.appendMessage(args.threadId, { role: "bot", kind: "widget", text: built.text, widget });
  args.authored?.(message.id);
  return { ok: true, messageId: message.id };
}

interface Row { id: string; widget?: WidgetPayload }
interface RowStore { patchMessage(threadId: string, id: string, patch: { text: string; widget: WidgetPayload }): unknown }

/** Create was pressed and the card has no outcome yet. */
export const documentFormWaiting = (row: Row): boolean =>
  Boolean(row.widget?.documentForm && row.widget.settled?.ref === "confirm" && !row.widget.documentForm.result);

/** The turn that carried Create ended and left no outcome on the card
 * (booking-outcome.ts): the card comes back failed, with why in plain words. */
export function reopenDocumentForm(store: RowStore, threadId: string, row: Row, ending: DocumentFormEnding): void {
  if (!row.widget || !documentFormWaiting(row)) return;
  const back = failedCard(row.widget, { state: "failed", error: words(row.widget.root.french === true).endings[ending] });
  if (back) store.patchMessage(threadId, row.id, back);
}

/** Create was pressed: the person's message, written from what they have on
 * the card. The card itself is not touched here: the corrections a first press
 * keeps are written when the message is accepted (documentFormPressKeep), so
 * a send that is refused never leaves them on the card. */
export function pressDocumentForm(args: { widget: WidgetPayload; values: Readonly<Record<string, unknown>>; label: string }): string {
  return documentFormPressText(args.label, storedFields(args.widget.root), args.values, words(args.widget.root.french === true).empty);
}

/** What a first Create press keeps when its message is accepted: each value
 * that differs from the card's, kept as a correction and an earlier failure
 * cleared, so the row the bot is given back as its own card shows the same
 * values as the message, never an older extraction beside them. Undefined
 * when the card cannot be rebuilt with them: then the press sends and the
 * card keeps what it has. */
export function documentFormPressKeep(widget: WidgetPayload, values: Readonly<Record<string, unknown>>): { text: string; root: WidgetRoot; documentForm: WidgetDocumentForm } | undefined {
  if (!widget.documentForm) return undefined;
  const fields = storedFields(widget.root);
  const state: WidgetDocumentForm = { corrections: withSent(fields, values, widget.documentForm.corrections) };
  const built = rebuilt(widget, state);
  return built.ok ? { text: built.text, root: built.root, documentForm: state } : undefined;
}

/** The person changed one field on the card. It is kept, and the card shows it
 * as corrected; it reaches the bot only through Create. */
export function correctDocumentField(args: {
  store: Pick<AgentCardStore, "patchMessage">;
  threadId: string;
  message: Message;
  values: unknown;
}): { ok: true; message: Message } | { ok: false; status: 400 | 404 | 409; error: string } {
  const widget = args.message.widget;
  if (!widget?.documentForm) return { ok: false, status: 404, error: "That form is not in this conversation." };
  if (widget.settled) return { ok: false, status: 409, error: "This form was already sent." };
  const entries = args.values && typeof args.values === "object" && !Array.isArray(args.values) ? Object.entries(args.values as Record<string, unknown>) : [];
  if (entries.length !== 1 || typeof entries[0]![1] !== "string") return { ok: false, status: 400, error: "Send one field and its text." };
  const [name, raw] = entries[0] as [string, string];
  const value = raw.trim().replace(/\s+/g, " ");
  const fields = storedFields(widget.root);
  const field = fields.find((entry) => entry.name === name);
  if (!field) return { ok: false, status: 400, error: `There is no field named ${JSON.stringify(name)} here.` };
  if (value.length > WIDGET_LIMITS.fieldValue) return { ok: false, status: 400, error: "That value is too long." };
  if (value !== redactSecretsInText(value)) return { ok: false, status: 400, error: words(widget.root.french === true).sensitive };
  const state: WidgetDocumentForm = { ...widget.documentForm, corrections: { ...widget.documentForm.corrections, [name]: value } };
  const built = rebuilt(widget, state);
  if (!built.ok) return { ok: false, status: 400, error: built.error };
  const patched = args.store.patchMessage(args.threadId, args.message.id, { text: built.text, widget: { ...widget, root: built.root, documentForm: state } });
  return patched ? { ok: true, message: patched } : { ok: false, status: 404, error: "That form is no longer in this conversation." };
}
