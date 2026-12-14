// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { api, BotEditorStore, initialState } from "@/state/store";
import { MemoryOpening } from "./MemoryOpening";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(), api: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const dispatch = vi.fn();
const base = "/api/me/memory-records";
const counts = { person: 1, company: 4, project: 3, decision: 7, promise: 5, document: 24, notes: 1, group: 2 };
const records = ["Item 11", "Item 2", "Item 1"].map((title) => ({ kind: "project", id: title, title }));
const note = { botId: "b", botName: "Indigo", path: "note.md", title: "Cost estimate" };
const opaque = "67db98a3-12ef-4fb4-8901-555555555555";
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function open(empty = false, owner = "test", key = "initial") {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === base) return {
      kinds: Object.entries(counts).map(([kind, count]) => ({ kind, count: empty ? 0 : count })),
      me: null, migration: { state: "done" },
    };
    if (path === base + "/list") return { records: empty ? [] : [...records, { kind: "person", id: "1", title: opaque }] };
    if (path === base + "/list?kind=notes") return { notes: empty ? [] : [note] };
    if (path === base + "/sources") return { sources: empty ? [] : [{ id: "sagax-chat", state: "on", records: 9 }, { id: opaque, state: "on", records: 0 }] };
    if (path === base + "/search?q=cost+%26+time") return { hits: [{ ...records[0], facts: [{ text: "Travel time" }] }], notes: [note] };
    throw new Error(path);
  });
  await act(async () => {
    root.render(createElement(BotEditorStore, {
      value: { state: { ...initialState, config: { viewer: { principalId: owner } } }, dispatch } as never,
      children: createElement(MemoryOpening, { key, onView: vi.fn() }),
    }));
  });
}

const tile = (kind: string) => host.querySelector<HTMLButtonElement>(`[data-record-tile="${kind}"]`)!;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("keeps the six kinds, bot notes and search available in an empty Memory", async () => {
  await open(true);
  expect(host.querySelector("input[type=search]")).toBeTruthy();
  expect(host.textContent).toContain("No records yet");
  expect(host.textContent).toContain("No memory sources yet");
  expect(host.querySelectorAll("[data-record-tile]")).toHaveLength(7);
  for (const key of Object.keys(counts).filter((key) => key !== "group")) {
    expect(tile(key).querySelector("[data-record-tile-value]")?.textContent).toBe("0");
  }
  act(() => tile("person").click());
  expect(host.textContent).toContain("No records here yet");
});

it("shows the route counts independently of previews and lists only the chosen kind in natural order", async () => {
  await open();
  for (const [kind, count] of Object.entries(counts)) {
    expect(tile(kind).querySelector("[data-record-tile-value]")?.textContent).toBe(String(count));
  }
  expect(host.textContent).not.toContain(opaque);
  expect(host.textContent).toContain("Conversations");
  expect(host.textContent).toContain("9 records");
  expect(tile("project").textContent).not.toContain("Item 11");
  act(() => tile("project").click());
  expect(Array.from(host.querySelectorAll("[data-bot-profile-row]"), (row) => row.textContent)).toEqual(["Item 1", "Item 2", "Item 11"]);
});

// The old loading-only assertion hid usable records for the entire copy. Keep the final count check.
// The progress line waits for a second read a quarter second later, so a due check that ends at once says nothing.
it("shows existing records and progress while copying and refreshes the counts at completion", async () => {
  vi.mocked(api).mockResolvedValueOnce({ migration: { state: "running" }, total: 3, kinds: [{ kind: "company", count: 3 }] });
  vi.mocked(api).mockImplementationOnce(async () => ({ records }))
    .mockImplementationOnce(async () => ({ notes: [note] }))
    .mockImplementationOnce(async () => ({ sources: [] }))
    .mockResolvedValueOnce({ migration: { state: "running" }, total: 12, kinds: [{ kind: "company", count: 5 }] });
  await open();
  expect(tile("company").querySelector("[data-record-tile-value]")?.textContent).toBe("3");
  expect(tile("project").textContent).toContain("Item 1");
  await tick(250);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("12 records");
  await tick(750);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("12 records");
  expect(vi.mocked(api).mock.calls.filter(([path]) => path === base + "/list")).toHaveLength(1);
  await tick(1000);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(tile("company").querySelector("[data-record-tile-value]")?.textContent).toBe("4");
});

it("says nothing about a copy when the due check of the earlier stores ends before the next read", async () => {
  vi.mocked(api).mockResolvedValueOnce({ migration: { state: "running" }, total: 3, kinds: [{ kind: "company", count: 3 }] });
  await open();
  expect(tile("company").querySelector("[data-record-tile-value]")?.textContent).toBe("3");
  expect(tile("project").textContent).toContain("Item 1");
  expect(host.querySelector('[role="status"]')).toBeNull();
  await tick(250);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(tile("company").querySelector("[data-record-tile-value]")?.textContent).toBe("4");
  expect(vi.mocked(api).mock.calls.filter(([path]) => path === base + "/list")).toHaveLength(2);
  await tick(5000);
  expect(vi.mocked(api).mock.calls.filter(([path]) => path === base)).toHaveLength(2);
});

it("paints the last counts only for the same viewer and searches before the overview answers", async () => {
  await open();
  for (const viewer of ["test", "other"]) {
    vi.mocked(api).mockReturnValueOnce(new Promise(() => {}));
    await open(false, viewer, viewer);
    expect(tile("company").querySelector("[data-record-tile-value]")?.textContent).toBe(viewer === "test" ? "4" : "...");
  }
  const input = host.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "cost & time");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tick(250);
  expect(host.textContent).toContain("Travel time");
});

it("searches by words and opens matching bot files in the existing note reader", async () => {
  await open();
  const input = host.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "cost & time");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tick(250);
  expect(host.textContent).toContain("Travel time");
  expect(host.textContent).toContain("Cost estimate");
  const openOf = (id: string) => host.querySelector<HTMLButtonElement>(`[data-bot-profile-row="${id}"] [data-card-row-open]`)!;
  act(() => openOf("Item 11").click());
  expect(dispatch).toHaveBeenCalledWith({ type: "openMemoryRecord", id: "Item 11" });
  dispatch.mockClear();
  act(() => openOf("bot:b|note.md").click());
  expect(dispatch).toHaveBeenCalledWith({ type: "showProfile", view: "memory-note", noteId: "bot:b|note.md" });
});

it("discards a late answer after the query changes", async () => {
  await open();
  const input = host.querySelector("input")!;
  const search = async (term: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, term);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tick(250);
  };
  const first = Promise.withResolvers<{ hits: typeof records; notes: never[] }>();
  vi.mocked(api).mockReturnValueOnce(first.promise);
  await search("item");
  await search("cost & time");
  await act(async () => { first.resolve({ hits: records, notes: [] }); });
  expect(host.textContent).toContain("Travel time");
  expect(host.textContent).not.toContain("Item 2");
});
