// Document form cards (D-20261209-003, shared/widget-document-form.ts): the
// server side. A bot posts the card with show_widget and revises it with
// update_widget as it reads more pages. The tree stored is an ordinary widget
// (an Input or a Select per field, a Create confirm, a Discard cancel), so the
// existing press path collects the values and sends them to the bot at once.
// What this file adds is the person's corrections, kept per field and applied
// over every later extraction, and the outcome the bot reports.
import {
  documentFormRoot, documentFormText, mergeDocumentFields, parseDocumentFormInput,
  type DocumentFormField, type DocumentFormInput, type DocumentFormResult, type WidgetDocumentForm,
} from "../../shared/widget-document-form.ts";
import { WIDGET_LIMITS, type WidgetPayload, type WidgetRoot, type WidgetSettled } from "../../shared/widget.ts";
import { redactSecretsInText } from "../redact.ts";
import type { Message } from "../store.ts";
import type { AgentCardResult, AgentCardStore } from "./chat-card-types.ts";

function words(french: boolean) {
  return french
    ? {
      create: "Créer", discard: "Abandonner", heading: "Formulaire tiré d’un document", created: "Enregistrement créé", failed: "Création échouée",
      creating: "Création en cours…", sensitive: "Le formulaire contient du texte sensible. Laisse ces champs de côté.",
    }
    : {
      create: "Create", discard: "Discard", heading: "Form from a document", created: "Record created", failed: "Creation failed",
      creating: "Creating…", sensitive: "The form contains sensitive text. Leave those fields out.",
    };
}

type Words = ReturnType<typeof words>;

function outcomeText(result: DocumentFormResult | undefined, label: Words): string | undefined {
  if (!result) return undefined;
  return result.state === "created" ? `${label.created}${result.label ? `: ${result.label}` : ""}` : `${label.failed}: ${result.error ?? ""}`.trim();
}

/** The stored row's tree, display props and fallback text for these fields. */
function build(input: DocumentFormInput, fields: DocumentFormField[], state: WidgetDocumentForm, french: boolean, tool: string | undefined):
  { ok: true; root: WidgetRoot; text: string } | { ok: false; error: string } {
  const label = words(french);
  const made = documentFormRoot(input, fields, tool, { create: label.create, discard: label.discard }, french);
  if (!made.ok) return { ok: false, error: made.error };
  const root = made.value;
  const text = documentFormText(input.title ?? label.heading, { document: input.document, fields, result: state.result }, outcomeText(state.result, label));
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
  const state: WidgetDocumentForm = { corrections: { ...before?.documentForm?.corrections } };
  const settled = before?.settled;
  const previousFields = before ? storedFields(before.root) : [];
  // An answered form keeps its fields: only the outcome can still change.
  // An update that only reports an outcome carries no fields: the form keeps the ones it has.
  const keep = Boolean(settled) || (before !== undefined && input.value.fields.length === 0);
  const fields = keep ? previousFields : mergeDocumentFields(input.value.fields, previousFields, state.corrections);
  if (settled && !input.value.result) return { ok: false, status: 409, error: "The person already pressed Create. Report the outcome with result {state, label?, url?, record?, error?}." };
  const result = input.value.result ?? before?.documentForm?.result;
  if (result) state.result = result;
  const tool = input.value.tool ?? (typeof before?.root.tool === "string" ? before.root.tool : undefined);
  const merged: DocumentFormInput = { ...input.value, ...(keep ? { title: typeof before!.root.title === "string" ? before!.root.title : undefined, document: typeof before!.root.caption === "string" ? before!.root.caption : undefined, pages: before!.root.pages as DocumentFormInput["pages"] } : {}) };
  const built = build(merged, fields, state, args.french, tool);
  if (!built.ok) return { ok: false, status: 400, error: built.error };
  // A failure gives the card back, corrections kept; a creation settles it.
  let answer: WidgetSettled | undefined = settled;
  if (result?.state === "failed") answer = undefined;
  else if (result?.state === "created" && !answer) answer = { ref: "confirm", label: words(args.french).created, tone: "confirm", at: Date.now() };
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
  const merged = mergeDocumentFields(fields, fields, state.corrections);
  const root = widget.root;
  const built = build({
    title: typeof root.title === "string" ? root.title : undefined, document: typeof root.caption === "string" ? root.caption : undefined,
    pages: root.pages as DocumentFormInput["pages"], fields: merged,
  }, merged, state, root.french === true, typeof root.tool === "string" ? root.tool : undefined);
  if (!built.ok) return { ok: false, status: 400, error: built.error };
  const patched = args.store.patchMessage(args.threadId, args.message.id, { text: built.text, widget: { ...widget, root: built.root, documentForm: state } });
  return patched ? { ok: true, message: patched } : { ok: false, status: 404, error: "That form is no longer in this conversation." };
}
