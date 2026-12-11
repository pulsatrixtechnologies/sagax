import { describe, expect, it } from "vitest";
import type { FailedComposerSend } from "./drafts";
import { loadFailedSends, removeFailedSend, saveFailedSends, type FailedSendStore } from "./failed-send-storage";

const KEY = "omb-draft-failed-sends";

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
    ...over,
  };
}

describe("failed send storage", () => {
  it("keeps every field of a queued send across a restart, in its own storage key", () => {
    const store = memoryStorage();
    const sends = [
      send(),
      send({
        id: "queued-2",
        sendId: "send-2",
        text: "Fix this",
        requestText: 'Fix this\n<attached-file path="/tmp/orders.csv" name="orders.csv" />',
        replyToId: "message-9",
        threadId: "room:team",
        channelMode: "goal",
        attachmentIds: ["upload-1", "upload-2"],
        offline: true,
        serverDown: true,
      }),
    ];
    saveFailedSends(store, "ada", "bot:data-retry:task", sends);
    saveFailedSends(store, "ada", "room:team", [sends[1]!]);

    // Each person/conversation/send has an independent key for concurrent writers.
    expect(store.length).toBe(3);

    // A fresh module (a restarted app) reads exactly what was written.
    expect(loadFailedSends(store, "ada")).toEqual({
      "bot:data-retry:task": [sends[0], sends[1]],
      "room:team": [sends[1]],
    });
  });

  it("shows another person's signed-in page none of a first person's sends", () => {
    const store = memoryStorage();
    saveFailedSends(store, "ada", "bot:data-retry:task", [send()]);
    saveFailedSends(store, "nimbus", "bot:other:task", [send({ id: "queued-3", sendId: "send-3" })]);
    expect(loadFailedSends(store, "nimbus")).toEqual({ "bot:other:task": [expect.objectContaining({ id: "queued-3" })] });
    expect(loadFailedSends(store, "ada")).toEqual({ "bot:data-retry:task": [expect.objectContaining({ id: "queued-1" })] });
    expect(loadFailedSends(store, "someone-else")).toEqual({});
  });

  it("reads unreadable content or a storage that throws as no sends, never an error", () => {
    const garbage = memoryStorage();
    garbage.setItem(KEY, "not json at all");
    expect(loadFailedSends(garbage, "ada")).toEqual({});
    garbage.setItem(KEY, JSON.stringify({ ada: [] }));
    expect(loadFailedSends(garbage, "ada")).toEqual({});
    garbage.setItem(KEY, JSON.stringify({ ada: { "bot:x:task": [{ id: "q", sendId: 7, text: 1, requestText: "x", threadId: "task" }] } }));
    expect(loadFailedSends(garbage, "ada")).toEqual({ "bot:x:task": [] });

    // The per-send storage also enumerates and removes keys.
    const broken: FailedSendStore = {
      get length(): number { throw new Error("storage blocked"); },
      key: () => null,
      removeItem: () => { throw new Error("storage blocked"); },
      getItem: () => { throw new Error("storage blocked"); },
      setItem: () => { throw new Error("storage blocked"); },
    };
    expect(loadFailedSends(broken, "ada")).toEqual({});
    expect(() => saveFailedSends(broken, "ada", "bot:x:task", [send()])).not.toThrow();
  });

  it("removes one send and leaves the others and the other people's sends", () => {
    const store = memoryStorage();
    saveFailedSends(store, "ada", "bot:x:task", [send({ id: "q1", sendId: "s1" }), send({ id: "q2", sendId: "s2" })]);
    saveFailedSends(store, "ada", "bot:y:task", [send({ id: "q3", sendId: "s3" })]);
    saveFailedSends(store, "nimbus", "bot:x:task", [send({ id: "q4", sendId: "s4" })]);

    removeFailedSend(store, "ada", "bot:x:task", "q1");
    expect(loadFailedSends(store, "ada")).toEqual({
      "bot:x:task": [expect.objectContaining({ id: "q2" })],
      "bot:y:task": [expect.objectContaining({ id: "q3" })],
    });
    expect(loadFailedSends(store, "nimbus")).toEqual({ "bot:x:task": [expect.objectContaining({ id: "q4" })] });

    removeFailedSend(store, "ada", "bot:x:task", "q2");
    expect(loadFailedSends(store, "ada")).toEqual({ "bot:y:task": [expect.objectContaining({ id: "q3" })] });

    // Removing an unknown send or one of another person changes nothing.
    removeFailedSend(store, "ada", "bot:x:task", "missing");
    removeFailedSend(store, "nimbus", "bot:x:task", "q1");
    expect(loadFailedSends(store, "ada")).toEqual({ "bot:y:task": [expect.objectContaining({ id: "q3" })] });
    expect(loadFailedSends(store, "nimbus")).toEqual({ "bot:x:task": [expect.objectContaining({ id: "q4" })] });
  });

  // Launch ownership comes from config. Keep covering the old queue format on upgrade.
  it("reads legacy sends and dismisses each one without replacing the legacy queue", () => {
    const store = memoryStorage();
    const first = send();
    const second = send({ id: "q2", sendId: "s2" });
    store.setItem(KEY, JSON.stringify({ ada: { "bot:x:task": [first, second] } }));
    expect(loadFailedSends(store, "ada")["bot:x:task"]).toEqual([first, second]);
    removeFailedSend(store, "ada", "bot:x:task", first.id);
    expect(loadFailedSends(store, "ada")["bot:x:task"]).toEqual([second]);
    removeFailedSend(store, "ada", "bot:x:task", second.id);
    expect(loadFailedSends(store, "ada")).toEqual({});
    expect(JSON.parse(store.getItem(KEY)!)).toEqual({ ada: { "bot:x:task": [first, second] } });
  });
});
