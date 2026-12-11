// @vitest-environment happy-dom
// #6615: a message queued while the server is down survives a restart.
// These tests fail while the keeper is absent and pass once it wires the
// existing draft queue to the page's draft storage.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LaunchWaitingSends } from "@/components/LaunchWaitingSends";
import {
  failedComposerSends,
  forgetFailedComposerSend,
  rememberFailedComposerSend,
  type FailedComposerSend,
} from "./drafts";
import {
  dismissQueuedSend,
  flushDurableQueue,
  installFailedSendPersistence,
  launchWaitingRows,
  resetFailedSendKeepForTests,
  restoreDurableQueue,
  waitingLabel,
} from "./failed-send-keep";
import { loadFailedSends } from "./failed-send-storage";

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

function queued(over: Partial<FailedComposerSend> = {}): Parameters<typeof rememberFailedComposerSend>[1] {
  return {
    sendId: "send-1",
    text: "Hello",
    requestText: "Hello",
    threadId: "thread-1",
    offline: true,
    serverDown: true,
    ...over,
  };
}

function dropMemory(draftId: string): void {
  installFailedSendPersistence(null, null);
  // forget mutates the live list, so copy the ids first.
  const ids = failedComposerSends(draftId).map((send) => send.id);
  for (const id of ids) forgetFailedComposerSend(draftId, id);
}

afterEach(() => {
  resetFailedSendKeepForTests();
  for (const id of ["bot:ada-bot:thread-1", "group:room-1:thread-9", "bot:ada-bot:thread-2"]) dropMemory(id);
  window.localStorage.clear();
});

describe("failed send keeper", () => {
  it("keeps a server-down send in draft storage and drops a send the server answered", () => {
    const store = memoryStorage();
    installFailedSendPersistence("ada", store);
    const draftId = "bot:ada-bot:thread-1";
    const kept = rememberFailedComposerSend(draftId, queued({ attachmentIds: ["upload-1"] }));
    rememberFailedComposerSend(draftId, queued({ sendId: "answered", offline: false, serverDown: undefined }));

    const stored = loadFailedSends(store, "ada")[draftId];
    expect(stored?.map((send) => send.sendId)).toEqual(["send-1"]);
    expect(stored?.[0]).toMatchObject({ id: kept.id, text: "Hello", serverDown: true, attachmentIds: ["upload-1"] });
    expect(loadFailedSends(store, "nimbus")).toEqual({});
  });

  it("brings the same send back after a restart, for that person only", () => {
    const store = memoryStorage();
    const draftId = "bot:ada-bot:thread-1";
    installFailedSendPersistence("ada", store);
    const kept = rememberFailedComposerSend(draftId, queued());
    dropMemory(draftId);
    resetFailedSendKeepForTests();

    restoreDurableQueue(store, "nimbus");
    expect(failedComposerSends(draftId)).toEqual([]);
    restoreDurableQueue(store, "ada");
    expect(failedComposerSends(draftId)).toEqual([expect.objectContaining({ id: kept.id, sendId: "send-1", serverDown: true })]);
  });

  it("shows the waiting line to the person who wrote it, and to nobody else", () => {
    const store = memoryStorage();
    installFailedSendPersistence("ada", store);
    rememberFailedComposerSend("bot:ada-bot:thread-1", queued({ text: "Hello" }));
    installFailedSendPersistence("nimbus", store);
    rememberFailedComposerSend("bot:ada-bot:thread-2", queued({ sendId: "send-2", text: "Other", threadId: "thread-2" }));

    expect(launchWaitingRows(store, null)).toEqual([]);
    expect(launchWaitingRows(store, "ada").map((row) => row.send.text)).toEqual(["Hello"]);
    expect(launchWaitingRows(store, "nimbus").map((row) => row.send.text)).toEqual(["Other"]);
    expect(waitingLabel(launchWaitingRows(store, "ada")[0]!.send)).toContain("Waiting for the server");
    expect(launchWaitingRows(store, "someone-else")).toEqual([]);
  });

  it("lets the person remove the line before it goes", () => {
    const store = memoryStorage();
    installFailedSendPersistence("ada", store);
    const draftId = "bot:ada-bot:thread-1";
    const kept = rememberFailedComposerSend(draftId, queued());
    dismissQueuedSend(store, "ada", draftId, kept.id);
    expect(loadFailedSends(store, "ada")).toEqual({});
    expect(failedComposerSends(draftId)).toEqual([]);
    expect(launchWaitingRows(store, "ada")).toEqual([]);
  });

  it("sends the queued message once, through the usual retry, and a second return sends nothing", () => {
    const store = memoryStorage();
    const draftId = "bot:ada-bot:thread-1";
    installFailedSendPersistence("ada", store);
    rememberFailedComposerSend(draftId, queued({ requestText: "Hello there" }));
    dropMemory(draftId);
    resetFailedSendKeepForTests();
    installFailedSendPersistence("ada", store);
    restoreDurableQueue(store, "ada");

    const sent: { type: string; sendId?: string; botId?: string; text?: string; mode?: string }[] = [];
    const flush = () => flushDurableQueue(store, "ada", (action) => { sent.push(action); }, {
      streamDown: () => false,
      onSent: () => undefined,
    });
    flush();
    expect(sent).toEqual([expect.objectContaining({ type: "send", botId: "ada-bot", sendId: "send-1", text: "Hello there" })]);
    expect(sent[0]).not.toHaveProperty("mode");
    expect(loadFailedSends(store, "ada")).toEqual({});
    flush();
    expect(sent).toHaveLength(1);

    // A new page load (the claimed set is gone) still has nothing to send.
    resetFailedSendKeepForTests();
    installFailedSendPersistence("ada", store);
    flushDurableQueue(store, "ada", (action) => { sent.push(action); }, { streamDown: () => false, onSent: () => undefined });
    expect(sent).toHaveLength(1);
  });

  it("does not send another person's queue, and a group send keeps its mode", () => {
    const store = memoryStorage();
    installFailedSendPersistence("ada", store);
    rememberFailedComposerSend("group:room-1:thread-9", queued({ threadId: "thread-9", channelMode: "goal" }));
    const sent: { type: string; groupId?: string; mode?: string }[] = [];
    flushDurableQueue(store, "nimbus", (action) => { sent.push(action); }, { streamDown: () => false, onSent: () => undefined });
    expect(sent).toEqual([]);
    expect(loadFailedSends(store, "ada")["group:room-1:thread-9"]).toHaveLength(1);

    flushDurableQueue(store, "ada", (action) => { sent.push(action); }, { streamDown: () => false, onSent: () => undefined });
    expect(sent).toEqual([expect.objectContaining({ type: "sendGroup", groupId: "room-1", mode: "goal", sendId: "send-1" })]);
  });

  it("puts the send back when the server is still down, and leaves a refusal out of the queue", () => {
    const store = memoryStorage();
    const draftId = "bot:ada-bot:thread-1";
    installFailedSendPersistence("ada", store);
    rememberFailedComposerSend(draftId, queued());
    const sent: { onError?: (reason: string, failure?: unknown) => boolean | void }[] = [];
    flushDurableQueue(store, "ada", (action) => { sent.push(action); }, { streamDown: () => true, onSent: () => undefined });
    expect(sent[0]?.onError?.("down", new TypeError("failed"))).toBe(true);
    const again = loadFailedSends(store, "ada")[draftId];
    expect(again).toHaveLength(1);
    expect(again?.[0]?.sendId).toBe("send-1");
    expect(again?.[0]?.serverDown).toBe(true);

    flushDurableQueue(store, "ada", (action) => { sent.push(action); }, { streamDown: () => true, onSent: () => undefined });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.onError?.("no", { status: 400 })).toBe(true);
    expect(loadFailedSends(store, "ada")).toEqual({});
  });
});

describe("connecting screen", () => {
  let host: HTMLDivElement;
  let root: Root;

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    host?.remove();
  });

  it("shows Waiting for the server after a reload and removes it before it goes", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const draftId = "bot:ada-bot:thread-1";
    installFailedSendPersistence("ada", window.localStorage);
    rememberFailedComposerSend(draftId, queued({ text: "Still here" }));
    dropMemory(draftId);

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(createElement(LaunchWaitingSends)); });
    expect(host.textContent).toContain("Waiting for the server");
    expect(host.textContent).toContain("Still here");

    const dismiss = host.querySelector("button");
    expect(dismiss).not.toBeNull();
    await act(async () => { dismiss!.click(); });
    expect(host.textContent ?? "").not.toContain("Still here");
    expect(launchWaitingRows(window.localStorage, null)).toEqual([]);
  });
});
