import { describe, expect, it } from "vitest";

import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import { DOCUMENT_FORM_ACTION } from "../../shared/widget-document-form.ts";
import type { ProviderInstance } from "../contracts.ts";
import { EventBus } from "../harness/bus.ts";
import { promptWithReply } from "../messages/replies.ts";
import { ruleDenial } from "../runtime-events/rule-denial.ts";
import { createBookingOutcome } from "./booking-outcome.ts";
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
const TARGET = { tool: "create_purchase_request", what: "a purchase request", where: "the purchasing system" };
const outcomeOnly = (result: Record<string, unknown>) => ({ type: "Card", presentation: "document_form", fields: [], result });
const event = (type: string, extra: Record<string, unknown> = {}) =>
  ({ eventId: "e", provider: "test", threadId: "t1", createdAt: "2026-01-01T00:00:00.000Z", turnId: "turn-1", type, ...extra }) as RuntimeEvent;
const field = (name: string, label: string, value: string, extra: Record<string, unknown> = {}) => ({ name, label, value, ...extra });
const form = (fields: unknown[], extra: Record<string, unknown> = {}) => ({
  type: "Card", presentation: "document_form", title: "Purchase request", document: "purchase-request.docx",
  pages: { read: 1, total: 3 }, target: TARGET, fields, ...extra,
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
    expect(row.widget!.root).toMatchObject({ presentation: "document_form", pages: { read: 1, total: 3 }, target: TARGET });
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
    expect(press).toMatchObject({ ok: true, settles: true, action: { type: DOCUMENT_FORM_ACTION, payload: TARGET } });
    if (!press.ok) throw new Error("press refused");
    expect(press.text).toBe("Create\nvendor (Vendor): Northwind\ntotal (Total): 135.50");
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
  it("says what Create adds and where, needs that target, and never lets it change once shown", () => {
    const ctx = memory();
    const { target: _none, ...untargeted } = form([field("vendor", "Vendor", "Northwind")]);
    expect(call(ctx, untargeted)).toMatchObject({ ok: false, status: 400, error: expect.stringContaining("target {tool, what, where} is required") });
    expect(call(ctx, form([field("vendor", "Vendor", "Northwind")], { target: { tool: "create_purchase_request", what: "a purchase request" } }))).toMatchObject({ ok: false, status: 400 });
    expect(ctx.rows).toHaveLength(0);
    const shown = call(ctx, form([field("vendor", "Vendor", "Northwind")])) as { messageId: string };
    // in plain words in the tree's first line (a client that draws the plain tree reads it) and in the text
    expect((ctx.rows[0]!.widget!.root.children as Array<Record<string, unknown>>)[0]).toMatchObject({ type: "Caption", value: "Create adds: a purchase request · In: the purchasing system" });
    expect(ctx.rows[0]!.text).toContain("Create adds: a purchase request · In: the purchasing system");
    // the same target, or none, revises the card; another one is refused and nothing changes
    expect(call(ctx, form([field("vendor", "Vendor", "Northwind Books")]), shown.messageId)).toMatchObject({ ok: true });
    expect(call(ctx, untargeted, shown.messageId)).toMatchObject({ ok: true });
    const before = structuredClone(ctx.rows[0]!);
    for (const changed of [{ ...TARGET, tool: "delete_purchase_request" }, { ...TARGET, what: "a payment" }, { ...TARGET, where: "another system" }]) {
      expect(call(ctx, form([field("vendor", "Vendor", "Changed")], { target: changed }), shown.messageId)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("fixed once the card is shown") });
    }
    expect(ctx.rows[0]).toEqual(before);
    const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: ctx.rows[0]!.widget!.rev, values: { vendor: "Northwind" } }, "send-1");
    expect(press).toMatchObject({ ok: true, action: { payload: TARGET } });
  });

  it("never reads Created or failed before the person pressed Create", () => {
    const ctx = memory();
    expect(call(ctx, form([field("vendor", "Vendor", "Northwind")], { result: { state: "created", label: "PR-1" } }))).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("has not pressed Create") });
    expect(ctx.rows).toHaveLength(0);
    const shown = call(ctx, form([field("vendor", "Vendor", "Northwind")])) as { messageId: string };
    expect(call(ctx, outcomeOnly({ state: "created", label: "PR-1" }), shown.messageId)).toMatchObject({ ok: false, status: 409 });
    expect(call(ctx, outcomeOnly({ state: "failed", error: "No." }), shown.messageId)).toMatchObject({ ok: false, status: 409 });
    expect(ctx.rows[0]!.widget!.settled).toBeUndefined();
    expect(ctx.rows[0]!.widget!.documentForm!.result).toBeUndefined();
    // a discarded form has no outcome either
    const discard = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "cancel", rev: 0 }, "send-1");
    if (!discard.ok) throw new Error("discard refused");
    discard.settle();
    expect(call(ctx, outcomeOnly({ state: "created", label: "PR-1" }), shown.messageId)).toMatchObject({ ok: false, status: 409 });
  });

  it("sends what the person has on the card: one line per field by name, emptied ones too, a list's value, and the same values in the card the bot reads back", () => {
    const ctx = memory();
    const shown = call(ctx, form([
      field("ship_to", "Address", "12 Main St"), field("bill_to", "Address", "40 Side Rd"), field("note", "Note", "Rush"),
      field("category", "Category", "supplies", { choices: [{ label: "Office supplies", value: "supplies" }, { label: "Furniture", value: "furniture" }] }),
    ])) as { messageId: string };
    expect(ctx.rows[0]!.text).toContain("Note: Rush");
    // typed on the card and pressed before any correction was kept: the note emptied, the second address and the category changed
    const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { ship_to: "12 Main St", bill_to: "7 Hill Ave", note: "", category: "furniture" } }, "send-1");
    if (!press.ok) throw new Error("press refused");
    expect(press.text).toBe("Create\nship_to (Address): 12 Main St\nbill_to (Address): 7 Hill Ave\nnote (Note): (empty)\ncategory (Category): furniture");
    // the row the bot is given back between the fences holds those values, not the extraction
    const row = ctx.rows[0]!;
    expect(row.text).toContain("Address: 7 Hill Ave");
    expect(row.text).toContain("Note: —");
    expect(row.text).toContain("Category: furniture");
    expect(row.text).not.toContain("40 Side Rd");
    expect(row.text).not.toContain("Rush");
    expect(row.text).not.toContain("Category: supplies");
    const prompt = promptWithReply(press.text, { id: row.id, role: "bot", kind: "widget", text: row.text, widget: row.widget, widgetPress: { label: press.label, action: press.action } } as never);
    expect(prompt).not.toContain("Rush");
    expect(prompt).not.toContain("40 Side Rd");
    expect(prompt).toContain("note (Note): (empty)");
    expect(prompt).toContain(`payload: ${JSON.stringify(TARGET)}`);
    expect(row.widget!.documentForm!.corrections).toEqual({ bill_to: "7 Hill Ave", note: "", category: "furniture" });
    press.settle();
    // a retry of the same press writes the same message and changes nothing
    const again = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { ship_to: "12 Main St", bill_to: "7 Hill Ave", note: "", category: "furniture" } }, "send-1");
    expect(again).toMatchObject({ ok: true, text: press.text, settles: false });
  });

  it("writes the empty mark in French on a French card", () => {
    const ctx = memory();
    const shown = createAgentCard({ store: ctx.store, bot, threadId: "t1", personLanguage: "fr", input: { tool: "show_widget", widget: form([field("note", "Note", "Urgent")]) } }) as { messageId: string };
    const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { note: "" } }, "send-1");
    expect(press).toMatchObject({ ok: true, text: "Créer\nnote (Note): (vide)" });
    expect(ctx.rows[0]!.text).toContain("Créer ajoute : a purchase request · Dans : the purchasing system");
  });

  it("a failure gives the card back with the values that were sent, and the next Create sends them", () => {
    const ctx = memory();
    const shown = call(ctx, form([field("vendor", "Vendor", "Northwind"), field("total", "Total", "120.00")])) as { messageId: string };
    const values = { vendor: "Northwind Books Ltd", total: "135.50" };
    const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values }, "send-1");
    if (!press.ok) throw new Error("press refused");
    press.settle();
    expect(call(ctx, outcomeOnly({ state: "failed", error: "The vendor is not on the approved list." }), shown.messageId)).toMatchObject({ ok: true });
    const row = ctx.rows[0]!;
    expect(row.widget!.settled).toBeUndefined();
    expect(valueOf(row, "vendor")).toBe("Northwind Books Ltd");
    expect(valueOf(row, "total")).toBe("135.50");
    expect(row.widget!.documentForm).toMatchObject({ corrections: values, result: { state: "failed" } });
    expect(row.widget!.root.documentFields).toEqual([{ name: "vendor", corrected: true }, { name: "total", corrected: true }]);
    // pressed again with nothing retyped: the card's own values are the ones the person had
    const again = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: row.widget!.rev ?? 0 }, "send-2");
    expect(again).toMatchObject({ ok: true, settles: true, text: "Create\nvendor (Vendor): Northwind Books Ltd\ntotal (Total): 135.50" });
    // the earlier failure is not on the card while this Create is on its way
    expect(ctx.rows[0]!.widget!.documentForm!.result).toBeUndefined();
    expect(ctx.rows[0]!.text).not.toContain("Creation failed");
  });

  describe("when the turn that carried Create ends with no outcome", () => {
    function pressed() {
      const ctx = memory();
      const shown = call(ctx, form([field("vendor", "Vendor", "Northwind")])) as { messageId: string };
      const outcome = createBookingOutcome(ctx.store, () => 1);
      const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0, values: { vendor: "Northwind Books Ltd" } }, "send-1");
      if (!press.ok) throw new Error("press refused");
      press.settle();
      outcome.observe(event("turn.started"));
      return { ctx, outcome, id: shown.messageId };
    }
    const resolved = (source: string) => event("request.resolved", { requestId: "r1", behavior: "deny", source });

    it.each([
      ["an approval rule refused the action", [resolved("auto"), event("turn.completed", { ok: true })], "Refused by an approval rule."],
      ["the person declined the approval", [resolved("user"), event("turn.completed", { ok: true })], "The approval was declined."],
      ["nobody answered the approval", [resolved("timeout"), event("turn.completed", { ok: true })], "The approval got no answer."],
      ["the person stopped the turn", [event("turn.completed", { ok: false, stopReason: "interrupted" })], "The work was stopped before a result came back. Check before you create again."],
      ["a stop during an open approval reads as a stop", [resolved("system"), event("turn.completed", { ok: false, stopReason: "cancelled" })], "The work was stopped before a result came back. Check before you create again."],
      ["the engine failed", [event("turn.completed", { ok: false, stopReason: "error" })], "The bot hit an error before a result came back. Check before you create again."],
      ["the bot said nothing of the outcome", [event("turn.completed", { ok: true })], "The bot finished without reporting a result. Check before you create again."],
    ])("reopens the card failed when %s", (_name, events, reason) => {
      const { ctx, outcome, id } = pressed();
      expect(ctx.rows[0]!.widget!.settled).toBeDefined();
      for (const next of events) outcome.observe(next);
      const row = ctx.rows[0]!;
      expect(row.widget!.settled).toBeUndefined();
      expect(row.widget!.documentForm!.result).toEqual({ state: "failed", error: reason });
      expect(row.text).toContain(`Creation failed: ${reason}`);
      expect(row.widget!.booking).toBeUndefined();
      // what was sent is still on the card, and Create can be pressed again
      expect(valueOf(row, "vendor")).toBe("Northwind Books Ltd");
      expect(prepareWidgetPress(ctx.store, "t1", { messageId: id, ref: "confirm", rev: row.widget!.rev ?? 0 }, "send-2")).toMatchObject({ ok: true, settles: true });
    });

    it("an approval allowed after a refused one is no refusal", () => {
      const { ctx, outcome } = pressed();
      outcome.observe(resolved("auto"));
      outcome.observe(event("request.resolved", { requestId: "r2", behavior: "allow", source: "user" }));
      outcome.observe(event("turn.completed", { ok: true }));
      expect(ctx.rows[0]!.widget!.documentForm!.result).toMatchObject({ error: "The bot finished without reporting a result. Check before you create again." });
    });

    it("leaves alone a card whose outcome the bot reported, and another turn's end", () => {
      const { ctx, outcome, id } = pressed();
      outcome.observe(event("turn.completed", { ok: true, turnId: "turn-0" }));
      expect(ctx.rows[0]!.widget!.settled).toBeDefined();
      expect(call(ctx, outcomeOnly({ state: "created", label: "PR-1042" }), id)).toMatchObject({ ok: true });
      outcome.observe(event("turn.completed", { ok: true }));
      expect(ctx.rows[0]!.widget!.settled).toBeDefined();
      expect(ctx.rows[0]!.widget!.documentForm!.result).toEqual({ state: "created", label: "PR-1042" });
    });

    it("says so in French on a French card", () => {
      const ctx = memory();
      const shown = createAgentCard({ store: ctx.store, bot, threadId: "t1", personLanguage: "fr", input: { tool: "show_widget", widget: form([field("note", "Note", "Urgent")]) } }) as { messageId: string };
      const outcome = createBookingOutcome(ctx.store, () => 1);
      const press = prepareWidgetPress(ctx.store, "t1", { messageId: shown.messageId, ref: "confirm", rev: 0 }, "send-1");
      if (!press.ok) throw new Error("press refused");
      press.settle();
      outcome.observe(event("turn.started"));
      outcome.observe(resolved("auto"));
      outcome.observe(event("turn.completed", { ok: true }));
      expect(ctx.rows[0]!.widget!.documentForm!.result).toEqual({ state: "failed", error: "Refusé par une règle d’approbation." });
    });
  });
});

describe("a document form refused on the live event path", () => {
  /** A driver that publishes every denial as the person's, the way each engine does. */
  function denyingDriver() {
    let emit: ((event: RuntimeEvent) => void) | null = null;
    const adapter = {
      onEvent(listener: (event: RuntimeEvent) => void) {
        emit = listener;
        return () => { emit = null; };
      },
      async respondToRequest(threadId: string, requestId: string, decision: { behavior: "allow" | "deny" | "answer" }) {
        emit?.({
          eventId: `ev-${requestId}`, provider: "fake", threadId, requestId,
          createdAt: "2026-01-01T00:00:00.000Z", turnId: "turn-1",
          type: "request.resolved", behavior: decision.behavior, source: "user",
        });
        return "answered" as const;
      },
    };
    const instance = { instanceId: "inst-1", driverKind: "fake", adapter } as unknown as ProviderInstance;
    return { instance, send: (event: RuntimeEvent) => emit?.(event) };
  }

  /** Press Create, then run the turn through the bus the server subscribes the watch to. */
  async function ending(threadId: string, decision: { behavior: "deny"; message?: string; source?: "auto" }) {
    const ctx = memory();
    const shown = createAgentCard({
      store: ctx.store, bot, threadId,
      input: { tool: "show_widget", widget: form([field("vendor", "Vendor", "Northwind")]) },
    }) as { messageId: string };
    const outcome = createBookingOutcome(ctx.store, () => 1);
    const press = prepareWidgetPress(ctx.store, threadId, { messageId: shown.messageId, ref: "confirm", rev: 0, values: { vendor: "Northwind Books Ltd" } }, "send-1");
    if (!press.ok) throw new Error("press refused");
    press.settle();
    const bus = new EventBus(() => {});
    bus.subscribe((next) => outcome.observe(next));
    const driver = denyingDriver();
    bus.attach([driver.instance]);
    const base = { eventId: "e-turn", provider: "fake", threadId, createdAt: "2026-01-01T00:00:00.000Z", turnId: "turn-1" };
    driver.send({ ...base, type: "turn.started" });
    await driver.instance.adapter.respondToRequest(threadId, "req-1", decision);
    driver.send({ ...base, eventId: "e-end", type: "turn.completed", ok: true });
    return ctx.rows[0]!.widget!.documentForm!.result;
  }

  it("says a rule refused it when Sagax denied by a rule", async () => {
    const result = await ending("t-rule", ruleDenial("Refused by the person's rule."));
    expect(result).toEqual({ state: "failed", error: "Refused by an approval rule." });
  });

  it("says the person declined when they did", async () => {
    const result = await ending("t-person", { behavior: "deny" });
    expect(result).toEqual({ state: "failed", error: "The approval was declined." });
  });
});
