// @vitest-environment happy-dom
// Two hand-written facts of one record carry no mark: they share the empty
// mark the record grammar gives every line without one. Opening, correcting
// and erasing one must act on that fact and never on another (review of
// the record panel): the panel keys each row by its mark or its wording and
// sends the wording as the fact identity when the line has no mark.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { api } from "@/state/store";
import { MemoryRecordPanel } from "./MemoryRecordPanel";

vi.mock("@/state/store-selector", () => ({ useStoreDispatch: () => vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(), api: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIRST = "Reads email in the morning";
const SECOND = "Decides purchases at Example Furniture";
const NEW = "Decides purchases up to 500 $";
interface FactRow { mark: string; date: string; source: string; text: string; struck: boolean; sources: Array<{ source: string; quote: string | null }> }
interface ApiRecord { id: string; kind: string; title: string; facts: FactRow[] }
const handWritten = (text: string): FactRow => ({ mark: "", date: "2026-12-01", source: "you", text, struck: false, sources: [] });

let record: ApiRecord;
let root: Root;
let host: HTMLDivElement;
const posts: Array<Record<string, unknown>> = [];

beforeEach(() => {
  setLocale("en");
  record = { id: "people/ada-example", kind: "person", title: "Ada Example", facts: [handWritten(FIRST), handWritten(SECOND)] };
  posts.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/me/memory-records/record?")) return { record };
    if (path === "/api/me/memory-records/record-fact") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      posts.push(body);
      // The server finds a hand-written fact by its wording (previous), never
      // by the empty mark every such line carries.
      const target = record.facts.find((item) => (typeof body.mark === "string" && body.mark ? item.mark === body.mark : item.text === body.previous));
      if (!target) throw new Error("no such fact");
      record = body.erase
        ? { ...record, facts: record.facts.filter((item) => item !== target) }
        : { ...record, facts: record.facts.map((item) => (item === target ? { ...item, text: String(body.text) } : item)) };
      return { changed: true, record, change: { id: "c1" } };
    }
    throw new Error(path);
  });
});

async function renderPanel(factMark?: string) {
  await act(async () => {
    root.render(createElement(MemoryRecordPanel, { recordId: "people/ada-example", ...(factMark ? { factMark } : {}) }));
  });
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.resetAllMocks();
});

const sentence = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-record-sentence]")].find((button) => button.textContent!.includes(text))!;
const openText = () => host.querySelector("[data-record-open] p")!.textContent;
const type = (value: string) => {
  const field = host.querySelector<HTMLTextAreaElement>("[data-record-draft]")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

it("opens, corrects and erases each hand-written fact on its own, by its wording", async () => {
  await renderPanel();
  // Opening the second sentence opens the second, not the first: the two
  // share no identity but their wording.
  await act(async () => { sentence(SECOND).click(); });
  expect(openText()).toBe(SECOND);

  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-correct]")!.click(); });
  expect(host.querySelector<HTMLTextAreaElement>("[data-record-draft]")!.value).toBe(SECOND);
  type(NEW);
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-save]")!.click(); });
  expect(posts[0]).toMatchObject({ id: "people/ada-example", previous: SECOND, text: NEW });
  expect(posts[0]!.mark).toBeUndefined();
  expect(host.querySelector("[data-record-open]")).toBeNull();
  expect(host.textContent).toContain(NEW);

  // The other fact opens and erases on its own wording.
  await act(async () => { sentence(FIRST).click(); });
  expect(openText()).toBe(FIRST);
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-erase]")!.click(); });
  expect(posts[1]).toMatchObject({ id: "people/ada-example", previous: FIRST, erase: true });
  expect(posts[1]!.mark).toBeUndefined();
});

it("still sends the mark of a fact the record marked", async () => {
  record = { ...record, facts: [{ ...handWritten(FIRST), mark: "a1f3" }, handWritten(SECOND)] };
  await renderPanel();
  await act(async () => { sentence(FIRST).click(); });
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-correct]")!.click(); });
  type(NEW);
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-save]")!.click(); });
  expect(posts[0]).toMatchObject({ id: "people/ada-example", mark: "a1f3", text: NEW });
  expect(posts[0]!.previous).toBeUndefined();
});

// #8324: a chip under a reply opens the record at the fact that reply used.
it("opens at the fact it was asked for, and with nothing open when that fact is gone", async () => {
  record = { ...record, facts: [{ ...handWritten(FIRST), mark: "a1f3" }, { ...handWritten(SECOND), mark: "b2c4" }] };
  await renderPanel("b2c4");
  expect(openText()).toBe(SECOND);
  expect(host.querySelectorAll("[data-record-sentence]")).toHaveLength(1);

  // erased since the reply: the record opens, every sentence a closed line
  act(() => root.unmount());
  root = createRoot(host);
  record = { ...record, facts: [{ ...handWritten(FIRST), mark: "a1f3" }, { ...handWritten(SECOND), mark: "b2c4", struck: true }] };
  await renderPanel("b2c4");
  expect(host.querySelector("[data-record-open]")).toBeNull();
  expect(host.textContent).toContain(FIRST);
});
