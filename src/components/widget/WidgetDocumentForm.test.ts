// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, type Message, type useStore } from "@/state/store";
import { documentFormRoot, type DocumentFormField, type DocumentFormResult } from "../../../shared/widget-document-form";
import { WidgetMessage } from "./WidgetMessage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fields: DocumentFormField[] = [
  { name: "vendor", label: "Vendor", value: "Northwind", source: { page: "1", passage: "Vendor: Northwind" } },
  { name: "category", label: "Category", value: "", choices: [{ label: "Supplies", value: "supplies" }, { label: "Furniture", value: "furniture" }], source: { page: "2" } },
];
function row(result?: DocumentFormResult, settled = false): Message {
  const made = documentFormRoot({ title: "Purchase request", document: "request.docx", pages: { read: 2, total: 3 } }, fields, { tool: "create_request", what: "a purchase request", where: "the purchasing system" }, { create: "Create", discard: "Discard", target: "Create adds: a purchase request · In: the purchasing system" }, false);
  if (!made.ok) throw new Error(made.error);
  return { id: "w1", role: "bot", kind: "widget", at: 1, text: "fallback", widget: {
    v: 1, root: made.value, documentForm: { corrections: {}, ...(result ? { result } : {}) },
    ...(settled ? { settled: { ref: "confirm", label: "Create", tone: "confirm", at: 1 } } : {}),
  } };
}

const fetchMock = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
const store = { state: { bots: [] }, dispatch: vi.fn(), flushBotPatches: vi.fn(async () => null) } as unknown as ReturnType<typeof useStore>;
let host: HTMLDivElement;
let root: Root;
const mount = (message: Message) => act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(WidgetMessage, { botId: "scout", threadId: "t1", message }) })));
const find = (selector: string) => host.querySelector<HTMLElement>(selector);

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("document form card", () => {
  it("shows each field with its source, flags the ambiguous choice and the pages read", () => {
    mount(row());
    expect(find('[data-document-field="vendor"] [data-document-page]')?.textContent).toBe("Page 1");
    expect(find('[data-document-field="vendor"] [data-document-passage]')?.textContent).toBe("Vendor: Northwind");
    expect(find('[data-document-field="category"] [data-document-choose]')).not.toBeNull();
    expect(find('[data-document-field="vendor"] [data-document-choose]')).toBeNull();
    expect(find("[data-document-pages]")?.textContent).toBe("2 of 3 pages read");
  });

  it("sends a typed correction to the server on its own route, not to the bot", async () => {
    mount(row());
    const input = find('[data-widget-field="vendor"]') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Northwind Books");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(600);
    });
    const body = JSON.parse(String(fetchMock.mock.calls.at(-1)![1]!.body));
    expect(body.widgetAction).toMatchObject({ messageId: "w1", ref: "correct", values: { vendor: "Northwind Books" } });
  });

  it("Create sends at once with the values and no extra step", async () => {
    mount(row());
    const create = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Create")!;
    await act(async () => { create.click(); await vi.advanceTimersByTimeAsync(10); });
    const body = JSON.parse(String(fetchMock.mock.calls.at(-1)![1]!.body));
    expect(body.widgetAction).toMatchObject({ ref: "confirm", values: { vendor: "Northwind" } });
  });

  it("draws the creation in progress, the created record with its link, and the error", () => {
    mount(row(undefined, true));
    expect(find("[data-document-creating]")).not.toBeNull();
    mount(row({ state: "created", label: "PR-1042", url: "https://example.test/r/1042" }, true));
    expect(find("[data-document-created]")?.textContent).toContain("PR-1042");
    expect(find("[data-document-link]")).not.toBeNull();
    expect(find("[data-document-creating]")).toBeNull();
    mount(row({ state: "failed", error: "Vendor is not approved." }));
    expect(find('[role="alert"]')?.textContent).toBe("Creation failed: Vendor is not approved.");
    expect(Array.from(host.querySelectorAll("button")).some((b) => b.textContent?.trim() === "Create")).toBe(true);
  });
  it("says in the head what Create adds and where, and never the connector's tool name", () => {
    mount(row());
    const target = find("[data-document-target]")!;
    expect(target.querySelector("span")?.textContent).toBe("Create adds: a purchase request · In: the purchasing system");
    // #10170: the tool name is the bot's business, not the person's to read
    expect(target.querySelector("code")).toBeNull();
    expect(host.textContent).not.toContain("create_request");
    // the tree's own line is for clients that draw the plain tree: this card does not draw it twice
    expect(host.textContent!.split("Create adds:")).toHaveLength(2);
  });

  it("a correction the server refuses says why and the field goes back to its last kept value", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "The form contains sensitive text. Leave those fields out." }), { status: 400, headers: { "content-type": "application/json" } }));
    mount(row());
    const input = find('[data-widget-field="vendor"]') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Refused words");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(find('[role="alert"]')?.textContent).toBe("The form contains sensitive text. Leave those fields out.");
    expect((find('[data-widget-field="vendor"]') as HTMLInputElement).value).toBe("Northwind");
    // the refused value is not sent again by itself
    const sends = fetchMock.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(fetchMock.mock.calls).toHaveLength(sends);
    // the next correction the server keeps clears the words
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(find('[data-widget-field="vendor"]') as HTMLInputElement, "Northwind Books");
      find('[data-widget-field="vendor"]')!.dispatchEvent(new Event("input", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(find('[role="alert"]')).toBeNull();
  });
});
