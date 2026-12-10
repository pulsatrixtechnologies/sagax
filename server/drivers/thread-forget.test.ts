// D-20261209-059: what a driver keeps in memory of what a thread's turns sent
// leaves with the thread, its engine sessions or a removed message.
import { describe, expect, it, vi } from "vitest";

import type { ProviderInstance } from "../contracts.ts";
import type { StoreChange } from "../store.ts";
import { forgetThreadInEngines, wireThreadForgetting } from "./thread-forget.ts";

function fixture() {
  const listeners = new Set<(change: StoreChange) => void>();
  const store = { onChange: (listener: (change: StoreChange) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const forgetThread = vi.fn();
  const failing = vi.fn(() => { throw new Error("fixture failure"); });
  const instances = [
    { adapter: { forgetThread: failing } },
    { adapter: {} },
    { adapter: { forgetThread } },
  ] as unknown as ProviderInstance[];
  const emit = (change: StoreChange) => { for (const listener of listeners) listener(change); };
  return { store, forgetThread, failing, instances, emit };
}

describe("engines forget what a thread's turns sent", () => {
  it("on a deleted thread and on a removed message, and on nothing else", () => {
    const { store, forgetThread, instances, emit } = fixture();
    const stop = wireThreadForgetting(store, () => instances);
    emit({ type: "thread.deleted", threadId: "thread-1" });
    emit({ type: "message.removed", threadId: "thread-2", messageId: "message-1" });
    emit({ type: "threads.deleted", threadIds: ["thread-1"] });
    emit({ type: "bot", botId: "bot-1" });
    emit({ type: "thread", threadId: "thread-3", activeLeafId: "message-2" });
    expect(forgetThread.mock.calls).toEqual([["thread-1", "thread"], ["thread-2", "message"]]);
    stop();
    emit({ type: "thread.deleted", threadId: "thread-4" });
    expect(forgetThread).toHaveBeenCalledTimes(2);
  });

  it("reaches every engine that keeps something, past one that fails or keeps nothing", () => {
    const { forgetThread, failing, instances } = fixture();
    forgetThreadInEngines(() => instances, "thread-1", "thread");
    expect(failing).toHaveBeenCalledWith("thread-1", "thread");
    expect(forgetThread.mock.calls).toEqual([["thread-1", "thread"]]);
  });
});
