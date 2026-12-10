import { describe, expect, it } from "vitest";

import { DOCUMENT_FORM_ACTION } from "../../shared/widget-document-form.ts";
import type { Message } from "../store.ts";
import type { AgentCardStore } from "./chat-card-types.ts";
import { createAgentCard, prepareWidgetPress } from "./chat-widgets.ts";
import { correctDocumentField } from "./document-form.ts";

/** A store that keeps rows in memory, as the real one patches them. */
function memory() {
  const rows: Message[] = [];
  let next = 0;
  const store: AgentCardStore = {
    groupByThread: () => undefined,
    messagesFor: () => rows,
    appendMessage: (_thread, message) => { const row = { ...message, id: `m${++next}`, at: next } as Message; rows.push(row); return row; },
    patchMessage: (_thread, id, patch) => {
      const at = rows.findIndex((row) => row.id === id);
      if (at < 0) return null;
      rows[at] = { ...rows[at]!, ...patch } as Message;
      return rows[at]!;
    },
  };
  return { rows, store };
}

const bot = { id: "bot1", name: "Scout", color: "blue" } as never;
const field = (name: string, label: string, value: string, extra: Record<string, unknown> = {}) => ({ name, label, value, ...extra });
const form = (fields: unknown[], extra: Record<string, unknown> = {}) => ({
  type: "Card", presentation: "document_form", title: "Purchase request", document: "purchase-request.docx",
  pages: { read: 1, total: 3 }, tool: "create_purchase_request", fields, ...extra,
});
const call = (ctx: ReturnType<typeof memory>, widget: unknown, id?: string) => createAgentCard({
  store: ctx.store, bot, threadId: "t1", input: id ? { tool: "update_widget", widget_id: id, widget } : { tool: "show_widget", widget },
});
const valueOf = (row: Message, name: string) => {
  const walk = (node: { name?: string; defaultValue?: string; children?: unknown[] }): string | undefined =>
    node.name === name ? node.defaultValue ?? "" : (node.children ?? []).map((child) => walk(child as never)).find((found) => found !== undefined);
  return walk(row.widget!.root as never);
};

describe("document form card", () => {
  it("shows each field with its value, source and choices, and reads as text", () => {
    const ctx = memory();
    const shown = call(ctx, form([
      field("vendor", "Vendor", "Northwind Books", { source: { page: "1", passage: "Vendor: Northwind Books" } }),
      field("category", "Category", "", { choices: [{ label: "Supplies", value: "supplies" }, { label: "Furniture", value: "furniture" }], source: { page: "2" } }),
    ]));
    expect(shown).toMatchObject({ ok: true });
    const row = ctx.rows[0]!;
    expect(row).toMatchObject({ kind: "widget", role: "bot" });
    expect(row.text).toContain("Vendor: Northwind Books (1, “Vendor: Northwind Books”)");
    expect(row.text).toContain("Category: —");
    expect(row.widget!.root).toMatchObject({ presentation: "document_form", pages: { read: 1, total: 3 }, tool: "create_purchase_request" });
    expect(row.widget!.root.documentFields).toEqual([
      { name: "vendor", source: { page: "1", passage: "Vendor: Northwind Books" } },
      { name: "category", source: { page: "2" } },
    ]);
    const select = (row.widget!.root.children as Array<{ type: string; name?: string; options?: unknown[] }>).find((node) => node.name === "category");
    expect(select).toMatchObject({ type: "Select", options: [{ label: "Supplies", value: "supplies" }, { label: "Furniture", value: "furniture" }] });
  });

  it("refuses a malformed form, a secret, and a room", () => {
    const ctx = memory();
    expect(call(ctx, form([]))).toMatchObject({ ok: false, status: 400 });
    expect(call(ctx, form([field("a b", "Bad", "x")]))).toMatchObject({ ok: false, status: 400 });
    expect(call(ctx, form([field("a", "A", "1"), field("a", "A again", "2")]))).toMatchObject({ ok: false, status: 400 });
    expect(call(ctx, form([field("note", "Note", "api_key=sk-live-abcdefghijklmnopqrstuvwxyz0123456789")]))).toMatchObject({ ok: false, status: 400 });
    expect(ctx.rows).toHaveLength(0);
    const room = { ...ctx.store, groupByThread: () => ({}) };
    expect(createAgentCard({ store: room, bot, threadId: "t1", input: { tool: "show_widget", widget: form([field("a", "A", "1")]) } })).toMatchObject({ ok: false, status: 409 });
  });

  it("keeps a corrected field when extraction continues, and takes the rest", () => {
    const ctx = memory();
    const shown = call(ctx, form([field("vendor", "Vendor", "Northwind"), field("total", "Total", "120.00")])) as { messageId: string };
    const kept = correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { vendor: "Northwind Books Ltd" } });
    expect(kept).toMatchObject({ ok: true });
    expect(valueOf(ctx.rows[0]!, "vendor")).toBe("Northwind Books Ltd");
    expect(ctx.rows[0]!.widget!.rev).toBeUndefined();
    // the next pages read: the extraction disagrees about the vendor and finds a new field
    const later = call(ctx, form([
      field("vendor", "Vendor", "Northwind Books", { source: { page: "3" } }),
      field("total", "Total", "135.50", { source: { page: "3" } }),
      field("due", "Due date", "2027-02-01", { source: { page: "3" } }),
    ], { pages: { read: 3, total: 3 } }), shown.messageId);
    expect(later).toMatchObject({ ok: true });
    const row = ctx.rows[0]!;
    expect(valueOf(row, "vendor")).toBe("Northwind Books Ltd");
    expect(valueOf(row, "total")).toBe("135.50");
    expect(valueOf(row, "due")).toBe("2027-02-01");
    expect(row.widget!.rev).toBe(1);
    expect(row.widget!.documentForm!.corrections).toEqual({ vendor: "Northwind Books Ltd" });
    expect(row.widget!.root.documentFields).toContainEqual({ name: "vendor", corrected: true, source: { page: "3" } });
    // a third extraction still cannot overwrite it
    call(ctx, form([field("vendor", "Vendor", "Other Vendor")]), shown.messageId);
    expect(valueOf(ctx.rows[0]!, "vendor")).toBe("Northwind Books Ltd");
  });

  it("keeps a correction to a field that has choices, even one the extraction does not offer", () => {
    const ctx = memory();
    const shown = call(ctx, form([field("category", "Category", "", { choices: [{ label: "Supplies", value: "supplies" }, { label: "Furniture", value: "furniture" }] })])) as { messageId: string };
    expect(correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { category: "furniture" } })).toMatchObject({ ok: true });
    call(ctx, form([field("category", "Category", "supplies", { choices: [{ label: "Supplies", value: "supplies" }, { label: "Services", value: "services" }] })]), shown.messageId);
    expect(valueOf(ctx.rows[0]!, "category")).toBe("furniture");
  });

  it("rejects a correction to an unknown field, a secret, and a settled form", () => {
    const ctx = memory();
    call(ctx, form([field("vendor", "Vendor", "Northwind")]));
    expect(correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { nope: "x" } })).toMatchObject({ ok: false, status: 400 });
    expect(correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { vendor: "api_key=sk-live-abcdefghijklmnopqrstuvwxyz0123456789" } })).toMatchObject({ ok: false, status: 400 });
    expect(correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { vendor: "a", total: "b" } })).toMatchObject({ ok: false, status: 400 });
  });

  it("Create sends the corrected values to the bot at once, with no extra step, and then reports the record or the error", () => {
    const ctx = memory();
    const shown = call(ctx, form([field("vendor", "Vendor", "Northwind"), field("total", "Total", "120.00")])) as { messageId: string };
    correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { total: "135.50" } });
    const widget = ctx.rows[0]!.widget!;
    const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { vendor: "Northwind", total: "135.50" } }, "send-1");
    expect(press).toMatchObject({ ok: true, settles: true, action: { type: DOCUMENT_FORM_ACTION, payload: { tool: "create_purchase_request" } } });
    if (!press.ok) throw new Error("press refused");
    expect(press.text).toBe("Create\nVendor: Northwind\nTotal: 135.50");
    expect(widget.settled).toBeUndefined();
    press.settle();
    expect(ctx.rows[0]!.widget!.settled).toMatchObject({ ref: "confirm", tone: "confirm", values: { vendor: "Northwind", total: "135.50" } });
    // a second pass on a sent form changes nothing
    expect(call(ctx, form([field("vendor", "Vendor", "Changed")]), shown.messageId)).toMatchObject({ ok: false, status: 409 });
    expect(correctDocumentField({ store: ctx.store, threadId: "t1", message: ctx.rows[0]!, values: { vendor: "Late" } })).toMatchObject({ ok: false, status: 409 });
    // the connector failed: the card is live again, corrections intact
    call(ctx, { type: "Card", presentation: "document_form", fields: [], result: { state: "failed", error: "Vendor is not on the approved list." } }, shown.messageId);
    expect(ctx.rows[0]!.widget!.settled).toBeUndefined();
    expect(ctx.rows[0]!.widget!.documentForm).toMatchObject({ corrections: { total: "135.50" }, result: { state: "failed" } });
    expect(valueOf(ctx.rows[0]!, "total")).toBe("135.50");
    expect(valueOf(ctx.rows[0]!, "vendor")).toBe("Northwind");
    expect(ctx.rows[0]!.text).toContain("Creation failed: Vendor is not on the approved list.");
    // pressed again, the record was created
    prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { vendor: "Northwind", total: "135.50" } }, "send-2");
    const second = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { vendor: "Northwind", total: "135.50" } }, "send-3");
    if (second.ok) second.settle();
    call(ctx, { type: "Card", presentation: "document_form", fields: [], result: { state: "created", label: "PR-1042", url: "https://example.test/requests/1042" } }, shown.messageId);
    const done = ctx.rows[0]!;
    expect(done.widget!.settled).toBeDefined();
    expect(done.widget!.documentForm!.result).toEqual({ state: "created", label: "PR-1042", url: "https://example.test/requests/1042" });
    expect(done.text).toContain("Record created: PR-1042");
    expect(done.text).toContain("https://example.test/requests/1042");
    expect(valueOf(done, "vendor")).toBe("Northwind");
  });

  it("a created record needs a label, a link or a record, and a link must be https", () => {
    const ctx = memory();
    const shown = call(ctx, form([field("vendor", "Vendor", "Northwind")])) as { messageId: string };
    expect(call(ctx, { type: "Card", presentation: "document_form", fields: [], result: { state: "created" } }, shown.messageId)).toMatchObject({ ok: false, status: 400 });
    expect(call(ctx, { type: "Card", presentation: "document_form", fields: [], result: { state: "created", label: "x", url: "javascript:alert(1)" } }, shown.messageId)).toMatchObject({ ok: false, status: 400 });
  });
});
