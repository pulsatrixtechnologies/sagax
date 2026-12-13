// @vitest-environment happy-dom
// A record's window outside the app (M-20261210-006): the record's identity
// handed to its desktop window through the artifact window bridge, the entry
// that reopens it at start (D-20261209-042), and nothing offered where there
// is no desktop app. One record window, reused for every record
// (D-20261210-023): each request stamped, so the open window shows the next one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import {
  canOpenRecordInOwnWindow,
  forgetRecordOwnWindow,
  isRecordWindowId,
  listenRecordWindowRequests,
  listenRecordWindowMessages,
  openRecordInOwnWindow,
  readRecordOwnWindows,
  RECORD_OWN_WINDOWS_KEY,
  RECORD_WINDOW_CHANNEL,
  pendingRecordWindowRequest,
  recordOwnWindowsKey,
  recordWindowId,
  recordWindowRequestKey,
  settleRecordWindowRequest,
  syncRecordOwnWindowsPerson,
  recordOwnWindow,
  recordWindowTitle,
  reopenRecordOwnWindows,
  retitleRecordOwnWindow,
} from "./record-own-windows";

// Fixtures share the signed-in person whose window can accept the request.
const PERSON = "pr_ada";
const WINDOW_ID = recordWindowId(PERSON);
const TICKET = { product: "nimbus_desk", kind: "ticket", id: "481516" };
/** The desktop bridge's own rule for an id (electron/artifact-window.mjs). */
const BRIDGE_ID = /^[a-zA-Z0-9:_-]{1,128}$/;

function desktop(result: "created" | "focused" | "refused" = "created") {
  const open = vi.fn(async (_request: Record<string, unknown>) => result);
  window.ogb = { artifactWindow: { open, close: vi.fn(async () => true), onClosed: () => () => {} } } as unknown as typeof window.ogb;
  return open;
}

// The detached renderer must confirm a staged hand-off before it becomes restorable.
function acceptPending() {
  expect(settleRecordWindowRequest(pendingRecordWindowRequest(PERSON)!, true)).toBe(true);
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
  // was « the same for the same record, another for another » (one window per record,
  // M-20261210-006); D-20261210-023 makes it one window reused for every record
  it("is one for every record, and one the desktop bridge takes", () => {
    expect(WINDOW_ID).toMatch(/^record:window:/);
    expect(recordWindowId("pr_lin")).not.toBe(WINDOW_ID);
    expect(isRecordWindowId(WINDOW_ID)).toBe(true);
    expect(BRIDGE_ID.test(WINDOW_ID)).toBe(true);
    expect(isRecordWindowId("record:k3x9q2m7a1")).toBe(false);
    expect(isRecordWindowId("page:abcdefgh")).toBe(false);
  });
});

describe("opening a record in its own window", () => {
  it("is not offered without the desktop app (a browser, iPhone, iPad)", async () => {
    expect(canOpenRecordInOwnWindow()).toBe(false);
    expect(await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", title: "Ticket #481516" })).toBe("refused");
    expect(localStorage.getItem(recordOwnWindowsKey(PERSON)!)).toBeNull();
  });

  it("hands the record's identity to its window: the list entry it reads, the id, the title and the size", async () => {
    const open = desktop();
    expect(canOpenRecordInOwnWindow()).toBe(true);
    const result = await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516 · Printer jam", width: 1100.4, height: 700 });
    expect(result).toBe("created");
    const windowId = WINDOW_ID;
    expect(recordOwnWindow(windowId, PERSON)).toBeNull();
    acceptPending();
    expect(open).toHaveBeenCalledWith({ botId: "bot-1", artifactId: windowId, title: "Ticket #481516 · Printer jam", width: 1100, height: 700, keepRecordTitle: true });
    // the window learns its record from this device's entry, never from its address
    expect(recordOwnWindow(windowId, PERSON)).toEqual({ windowId, owner: PERSON, botId: "bot-1", record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516 · Printer jam", at: expect.any(Number) });
    expect(JSON.stringify(open.mock.calls)).not.toContain("481516\"");
  });

  it("leaves nothing behind when the desktop app refuses", async () => {
    desktop("refused");
    expect(await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", title: "Ticket" })).toBe("refused");
    expect(readRecordOwnWindows(PERSON)).toEqual([]);
  });

  it("files a record named in a room, or nowhere, under no bot", async () => {
    const open = desktop();
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", draftId: "group:room-1:t-9", title: "Ticket" });
    expect(open.mock.calls[0]![0]).toMatchObject({ botId: "record" });
    acceptPending();
    expect(recordOwnWindow(WINDOW_ID, PERSON)?.draftId).toBe("group:room-1:t-9");
  });

  it("drops a malformed entry and a record that is not one", async () => {
    desktop();
    expect(await openRecordInOwnWindow({ personId: PERSON, record: { product: "Nimbus Desk", kind: "ticket", id: "1" }, label: "x", title: "x" })).toBe("refused");
    localStorage.setItem(recordOwnWindowsKey(PERSON)!, JSON.stringify([{ windowId: "record:zzzzzz", owner: PERSON, record: TICKET }, { nope: true }, "x"]));
    expect(readRecordOwnWindows(PERSON)).toEqual([]);
  });
});

describe("the record window kept", () => {
  // was two records kept in two windows, both reopened (one window per record, M-20261210-006);
  // D-20261210-023 keeps one record window: the second record takes the first one's place
  it("opens again at start without the focus (D-20261209-042), and the person closing it forgets it", async () => {
    const open = desktop();
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516" });
    await openRecordInOwnWindow({ personId: PERSON, record: { ...TICKET, kind: "company", id: "77" }, label: "Acme", title: "Company Acme" });
    acceptPending();
    expect(readRecordOwnWindows(PERSON).map((entry) => entry.record.kind)).toEqual(["company"]);
    open.mockClear();
    reopenRecordOwnWindows(PERSON);
    await Promise.resolve();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toMatchObject({ artifactId: WINDOW_ID, title: "Company Acme", focus: false });
    forgetRecordOwnWindow(WINDOW_ID, PERSON);
    expect(readRecordOwnWindows(PERSON)).toEqual([]);
  });

  it("restores the accepted record, title and draft even if a newer request was still pending", async () => {
    const open = desktop();
    const other = "pr_lin";
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "Original", title: "Original title", draftId: "bot:bot-1:t-1" });
    acceptPending();
    const original = recordOwnWindow(WINDOW_ID, PERSON)!;
    localStorage.setItem(RECORD_OWN_WINDOWS_KEY, JSON.stringify([original]));
    localStorage.setItem(recordOwnWindowsKey(other)!, JSON.stringify([{ ...original, windowId: recordWindowId(other) }]));
    await openRecordInOwnWindow({ personId: PERSON, record: { ...TICKET, id: "77" }, label: "Replacement", title: "Replacement title", draftId: "bot:bot-2:t-2" });
    open.mockClear();
    reopenRecordOwnWindows(other);
    expect(open).not.toHaveBeenCalled();
    syncRecordOwnWindowsPerson(PERSON, null);
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ title: "Original title", botId: "bot-1", focus: false }));
    expect(recordOwnWindow(WINDOW_ID, PERSON)).toEqual(original);
    expect(pendingRecordWindowRequest(PERSON)).toBeNull();
  });

  it("takes a new title in the desktop window and the entry, without the focus", async () => {
    const open = desktop("focused");
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", title: "Ticket #481516" });
    acceptPending();
    open.mockClear();
    retitleRecordOwnWindow(recordOwnWindow(WINDOW_ID, PERSON)!, "Ticket #481516 · Printer jam");
    await Promise.resolve();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ artifactId: WINDOW_ID, title: "Ticket #481516 · Printer jam", focus: false }));
    expect(recordOwnWindow(WINDOW_ID, PERSON)?.title).toBe("Ticket #481516 · Printer jam");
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
    const windowId = WINDOW_ID;
    const send = (value: unknown) => window.dispatchEvent(new StorageEvent("storage", { key: RECORD_WINDOW_CHANNEL, newValue: JSON.stringify(value) }));
    send({ type: "ask", windowId, stamp: 1, record: TICKET, label: "#481516" });
    send({ type: "return", windowId, stamp: 1, record: { ...TICKET, product: "../x" }, label: "#481516" });
    send({ type: "ask", windowId: "page:abcdefgh", record: TICKET, label: "x" });
    send({ type: "title", windowId, stamp: 1, title: "Ticket\n#481516" });
    send({ type: "erase", windowId });
    stop();
    expect(seen).toEqual([
      { type: "ask", windowId, stamp: 1, record: TICKET, label: "#481516" },
      { type: "title", windowId, stamp: 1, title: "Ticket #481516" },
    ]);
  });
});

describe("one record window, reused (D-20261210-023)", () => {
  it("takes every record in the same window, brought forward: one entry, stamped anew at each request", async () => {
    const open = desktop("created");
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", draftId: "bot:bot-1:t-1", title: "Ticket #481516" });
    acceptPending();
    const first = recordOwnWindow(WINDOW_ID, PERSON)!.at;
    open.mockResolvedValue("focused");
    expect(await openRecordInOwnWindow({ personId: PERSON, record: { ...TICKET, kind: "company", id: "7310" }, label: "Acme", draftId: "bot:bot-2:t-2", title: "Company Acme" })).toBe("focused");
    expect(open.mock.calls.map(([request]) => request.artifactId)).toEqual([WINDOW_ID, WINDOW_ID]);
    // the window is brought forward: no focus: false
    expect(open.mock.calls[1]![0]).not.toHaveProperty("focus");
    acceptPending();
    const second = recordOwnWindow(WINDOW_ID, PERSON)!;
    expect(readRecordOwnWindows(PERSON)).toHaveLength(1);
    expect(second).toMatchObject({ record: { kind: "company", id: "7310" }, label: "Acme", draftId: "bot:bot-2:t-2", botId: "bot-2" });
    expect(second.at).toBeGreaterThan(first);
    // the same record asked for again is a new request too (the window may show another one by now)
    await openRecordInOwnWindow({ personId: PERSON, record: { ...TICKET, kind: "company", id: "7310" }, label: "Acme", title: "Company Acme" });
    expect(pendingRecordWindowRequest(PERSON)!.at).toBeGreaterThan(second.at);
  });

  it("keeps the stamp for a new title and for the next start: the window does not take them as a new record", async () => {
    const open = desktop("focused");
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", title: "Ticket #481516" });
    acceptPending();
    const { at } = recordOwnWindow(WINDOW_ID, PERSON)!;
    retitleRecordOwnWindow(recordOwnWindow(WINDOW_ID, PERSON)!, "Ticket #481516 · Printer jam");
    await Promise.resolve();
    expect(recordOwnWindow(WINDOW_ID, PERSON)!.at).toBe(at);
    reopenRecordOwnWindows(PERSON);
    await Promise.resolve();
    expect(recordOwnWindow(WINDOW_ID, PERSON)!.at).toBe(at);
    expect(open).toHaveBeenCalledTimes(3);
  });

  it("wakes the receiver for pending requests, while accepted title changes leave it alone", async () => {
    desktop();
    const seen: Array<string | undefined> = [];
    const stop = listenRecordWindowRequests(PERSON, () => seen.push(pendingRecordWindowRequest(PERSON)?.record.id));
    await openRecordInOwnWindow({ personId: PERSON, record: TICKET, label: "#481516", title: "Ticket" });
    window.dispatchEvent(new StorageEvent("storage", { key: recordWindowRequestKey(PERSON) }));
    window.dispatchEvent(new StorageEvent("storage", { key: recordOwnWindowsKey(PERSON) }));
    stop();
    window.dispatchEvent(new StorageEvent("storage", { key: recordWindowRequestKey(PERSON) }));
    expect(seen).toEqual(["481516"]);
  });
});
