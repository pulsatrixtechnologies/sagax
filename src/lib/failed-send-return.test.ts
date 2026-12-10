import { describe, expect, it } from "vitest";
import type { FailedComposerSend } from "./drafts";
import { claimSendsToResend } from "./failed-send-return";
import { saveFailedSends } from "./failed-send-storage";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

function send(over: Partial<FailedComposerSend> = {}): FailedComposerSend {
  return {
    id: "queued-1",
    sendId: "send-1",
    text: "Hello",
    requestText: "Hello",
    threadId: "task",
    serverDown: true,
    ...over,
  };
}

describe("failed send return", () => {
  it("gives another person signed in on the same page nothing and marks nothing", () => {
    const store = memoryStorage();
    saveFailedSends(store, "ada", "task", [send()]);
    const claimed = new Set<string>();
    expect(claimSendsToResend(store, "ada", "nimbus", claimed)).toEqual([]);
    expect(claimSendsToResend(store, "ada", "", claimed)).toEqual([]);
    expect([...claimed]).toEqual([]);
    // Ada's own return still gets the send.
    expect(claimSendsToResend(store, "ada", "ada", claimed).map((r) => r.send.id)).toEqual(["queued-1"]);
  });

  it("gives the right person each send once; a second return sends nothing", () => {
    const store = memoryStorage();
    saveFailedSends(store, "ada", "task", [send({ id: "a", sendId: "s-a" }), send({ id: "b", sendId: "s-b" })]);
    const claimed = new Set<string>();
    const first = claimSendsToResend(store, "ada", "ada", claimed);
    expect(first.map((r) => r.send.id)).toEqual(["a", "b"]);
    expect(first[0]).toEqual({ draftId: "task", send: { ...send({ id: "a", sendId: "s-a" }), serverDown: true } });
    expect(claimSendsToResend(store, "ada", "ada", claimed)).toEqual([]);
    expect([...claimed].sort()).toEqual(["a", "b"]);
  });

  it("hands over a send queued between two returns on the second return only", () => {
    const store = memoryStorage();
    saveFailedSends(store, "ada", "task", [send({ id: "a", sendId: "s-a" })]);
    const claimed = new Set<string>();
    expect(claimSendsToResend(store, "ada", "ada", claimed).map((r) => r.send.id)).toEqual(["a"]);
    saveFailedSends(store, "ada", "room:team", [send({ id: "b", sendId: "s-b", threadId: "room:team" })]);
    expect(claimSendsToResend(store, "ada", "ada", claimed).map((r) => r.draftId)).toEqual(["room:team"]);
  });

  it("returns sends in a stable order: conversations, then queued sends", () => {
    const store = memoryStorage();
    saveFailedSends(store, "ada", "task", [
      send({ id: "a1", sendId: "s-a1" }),
      send({ id: "a2", sendId: "s-a2" }),
    ]);
    saveFailedSends(store, "ada", "room:team", [send({ id: "b1", sendId: "s-b1", threadId: "room:team" })]);
    saveFailedSends(store, "ada", "bot:data-retry:task", [
      send({ id: "c1", sendId: "s-c1", threadId: "task", offline: true }),
    ]);
    const claimed = new Set<string>();
    expect(claimSendsToResend(store, "ada", "ada", claimed).map((r) => r.send.id)).toEqual(["a1", "a2", "b1", "c1"]);
    expect(claimSendsToResend(store, "ada", "ada", claimed)).toEqual([]);
  });

  it("reads unreadable content or a storage that throws as no sends, never an error", () => {
    const garbage = memoryStorage();
    garbage.setItem("omb-draft-failed-sends", "not json at all");
    const claimed = new Set<string>();
    expect(claimSendsToResend(garbage, "ada", "ada", claimed)).toEqual([]);

    const throwing: Storage = {
      get length() { return 0; },
      clear: () => undefined,
      getItem: () => { throw new Error("storage down"); },
      key: () => null,
      removeItem: () => undefined,
      setItem: () => { throw new Error("storage full"); },
    };
    expect(claimSendsToResend(throwing, "ada", "ada", claimed)).toEqual([]);
    expect([...claimed]).toEqual([]);
  });
});