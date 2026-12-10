// @vitest-environment happy-dom
// A record's window outside the app (M-20261210-006): the record's identity
// handed to its desktop window through the artifact window bridge, the list
// that reopens them at start (D-20261209-042), and nothing offered where there
// is no desktop app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import {
  canOpenRecordInOwnWindow,
  forgetRecordOwnWindow,
  isRecordWindowId,
  listenRecordWindowMessages,
  openRecordInOwnWindow,
  readRecordOwnWindows,
  RECORD_OWN_WINDOWS_KEY,
  RECORD_WINDOW_CHANNEL,
  recordOwnWindow,
  recordWindowId,
  recordWindowTitle,
  reopenRecordOwnWindows,
  retitleRecordOwnWindow,
} from "./record-own-windows";

const TICKET = { product: "nimbus_desk", kind: "ticket", id: "481516" };
/** The desktop bridge's own rule for an id (electron/artifact-window.mjs). */
const BRIDGE_ID = /^[a-zA-Z0-9:_-]{1,128}$/;

function desktop(result: "created" | "focused" | "refused" = "created") {
  const open = vi.fn(async (_request: Record<string, unknown>) => result);
  window.ogb = { artifactWindow: { open, close: vi.fn(async () => true), onClosed: () => () => {} } } as unknown as typeof window.ogb;
  return open;
}

beforeEach(() => {
  setLocale("en");
  localStorage.clear();
});
afterEach(() => {
  delete (window as { ogb?: unknown }).ogb;
  localStorage.clear();
});

describe("a record's window id", () => {
  it("is the same for the same record, another for another, and one the desktop bridge takes", () => {
    const id = recordWindowId(TICKET);
    expect(id).toBe(recordWindowId({ ...TICKET }));
    expect(id).not.toBe(recordWindowId({ ...TICKET, id: "481517" }));
    expect(id).not.toBe(recordWindowId({ ...TICKET, kind: "company" }));
    expect(isRecordWindowId(id)).toBe(true);
    expect(BRIDGE_ID.test(id)).toBe(true);
    // a record id may hold a dot and run long: the window's id stays short
    const long = recordWindowId({ product: "nimbus_desk", kind: "page", id: `a.${"b".repeat(120)}` });
    expect(BRIDGE_ID.test(long)).toBe(true);
    expect(long.length).toBeLessThanOrEqual(24);
    expect(isRecordWindowId("page:abcdefgh")).toBe(false);
  });
});

describe("opening a record in its own window", () => {
  it("is not offered without the desktop app (a browser, iPhone, iPad)", async () => {
    expect(canOpenRecordInOwnWindow()).toBe(false);
    expect(await openRecordInOwnWindow({ record: TICKET, label: "#481516", title: "Ticket #481516" })).toBe("refused");
    expect(localStorage.getItem(RECORD_OWN_WINDOWS_KEY)).toBeNull();
  });

  it("hands the record's identity to its window: the list entry it reads, the id, the title and the size", async () => {
    const open = desktop();
    expect(canOpenRecordInOwnWindow()).toBe(true);
    const result = await openRecordInOwnWindow({ record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516 · Printer jam", width: 1100.4, height: 700 });
    expect(result).toBe("created");
    const windowId = recordWindowId(TICKET);
    expect(open).toHaveBeenCalledWith({ botId: "bot-1", artifactId: windowId, title: "Ticket #481516 · Printer jam", width: 1100, height: 700 });
    // the window learns its record from this device's list, never from its address
    expect(recordOwnWindow(windowId)).toEqual({ windowId, botId: "bot-1", record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516 · Printer jam" });
    expect(JSON.stringify(open.mock.calls)).not.toContain("481516\"");
  });

  it("leaves nothing behind when the desktop app refuses", async () => {
    desktop("refused");
    expect(await openRecordInOwnWindow({ record: TICKET, label: "#481516", title: "Ticket" })).toBe("refused");
    expect(readRecordOwnWindows()).toEqual([]);
  });

  it("files a record named in a room, or nowhere, under no bot", async () => {
    const open = desktop();
    await openRecordInOwnWindow({ record: TICKET, label: "#481516", draftId: "group:room-1:t-9", title: "Ticket" });
    expect(open.mock.calls[0]![0]).toMatchObject({ botId: "record" });
    expect(recordOwnWindow(recordWindowId(TICKET))?.draftId).toBe("group:room-1:t-9");
  });

  it("drops a malformed entry and a record that is not one", async () => {
    desktop();
    expect(await openRecordInOwnWindow({ record: { product: "Nimbus Desk", kind: "ticket", id: "1" }, label: "x", title: "x" })).toBe("refused");
    localStorage.setItem(RECORD_OWN_WINDOWS_KEY, JSON.stringify([{ windowId: "record:zzzzzz", record: TICKET }, { nope: true }, "x"]));
    expect(readRecordOwnWindows()).toEqual([]);
  });
});

describe("the records kept in a window", () => {
  it("open again at start without the focus (D-20261209-042), and the person closing one forgets it", async () => {
    const open = desktop();
    await openRecordInOwnWindow({ record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516" });
    await openRecordInOwnWindow({ record: { ...TICKET, kind: "company", id: "77" }, label: "Acme", title: "Company Acme" });
    open.mockClear();
    reopenRecordOwnWindows();
    await Promise.resolve();
    expect(open).toHaveBeenCalledTimes(2);
    for (const [request] of open.mock.calls) expect(request).toMatchObject({ focus: false });
    forgetRecordOwnWindow(recordWindowId(TICKET));
    expect(readRecordOwnWindows().map((entry) => entry.record.kind)).toEqual(["company"]);
  });

  it("takes a new title in the desktop window and the list, without the focus", async () => {
    const open = desktop("focused");
    await openRecordInOwnWindow({ record: TICKET, label: "#481516", title: "Ticket #481516" });
    open.mockClear();
    retitleRecordOwnWindow(recordWindowId(TICKET), "Ticket #481516 · Printer jam");
    await Promise.resolve();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ artifactId: recordWindowId(TICKET), title: "Ticket #481516 · Printer jam", focus: false }));
    expect(recordOwnWindow(recordWindowId(TICKET))?.title).toBe("Ticket #481516 · Printer jam");
  });

  it("is named by kind, number and title", () => {
    expect(recordWindowTitle({ kind: { id: "ticket", name: "Ticket" }, number: "#481516", title: "Printer jam" } as never, { kind: "Record", label: "#1" })).toBe("Ticket #481516 · Printer jam");
    expect(recordWindowTitle(null, { kind: "Ticket", label: "#481516" })).toBe("Ticket #481516");
  });
});

describe("what a record's window says to the main window", () => {
  it("reads only well-formed messages", () => {
    const seen: unknown[] = [];
    const stop = listenRecordWindowMessages((message) => seen.push(message));
    const windowId = recordWindowId(TICKET);
    const send = (value: unknown) => window.dispatchEvent(new StorageEvent("storage", { key: RECORD_WINDOW_CHANNEL, newValue: JSON.stringify(value) }));
    send({ type: "ask", windowId, record: TICKET, label: "#481516" });
    send({ type: "return", windowId, record: { ...TICKET, product: "../x" }, label: "#481516" });
    send({ type: "ask", windowId: "page:abcdefgh", record: TICKET, label: "x" });
    send({ type: "title", windowId, title: "Ticket\n#481516" });
    send({ type: "erase", windowId });
    stop();
    expect(seen).toEqual([
      { type: "ask", windowId, record: TICKET, label: "#481516" },
      { type: "title", windowId, title: "Ticket #481516" },
    ]);
  });
});
