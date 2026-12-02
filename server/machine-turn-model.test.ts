// A bot moved onto a person's computer keeps the model that computer
// published, and the conversation it answers in keeps showing a model. When
// that model is not on the computer, the conversation follows the bot's model
// and says so: nothing runs another model than the one shown.
import { describe, expect, it, vi } from "vitest";

import { followHostModel } from "./machine-turn-model.ts";

const host = { kind: "machine", userId: "morgan@example.test", deviceId: "demo-mac" } as const;
const bot = { id: "bot-desk", name: "Desk Bot", threadId: "thread-1", modelSelection: { instanceId: "pi", model: "qwen-local" } };
const computer = [{
  deviceId: "demo-mac", userId: "morgan@example.test", online: true, name: "Demo Mac",
  engines: [{ instanceId: "pi", label: "pi", models: [{ id: "qwen-local", label: "Qwen local" }] }],
}];

function fixture(taskModel: Record<string, string | boolean> | undefined, workers = computer) {
  const appended: { threadId: string; row: Record<string, any> }[] = [];
  const store = {
    taskByThread: () => (taskModel === undefined ? undefined : { modelSelection: taskModel }),
    followBotModel: vi.fn(() => ["thread-1"]),
    appendMessage: (threadId: string, row: Record<string, any>) => appended.push({ threadId, row }),
  };
  const moved = followHostModel({ store, bot, threadId: "thread-1", workers, host });
  return { moved, appended, store };
}

describe("a conversation whose bot runs on a computer", () => {
  it("leaves a conversation alone while its model is on that computer", () => {
    const turn = fixture({ instanceId: "pi", model: "qwen-local" });
    expect(turn.moved).toBe(false);
    expect(turn.store.followBotModel).not.toHaveBeenCalled();
    expect(turn.appended).toEqual([]);
  });

  it("moves the conversation onto the computer's model, and says why", () => {
    const turn = fixture({ instanceId: "claude", model: "claude-sonnet-5" });
    expect(turn.moved).toBe(true);
    expect(turn.store.followBotModel).toHaveBeenCalledWith("bot-desk", ["thread-1"], expect.any(Function));
    expect(turn.appended[0]?.threadId).toBe("thread-1");
    const row = turn.appended[0]?.row;
    expect(row).toMatchObject({ role: "bot", kind: "activity" });
    expect(row?.tool?.machineTurn).toMatchObject({
      stage: "modelFollow",
      deviceName: "Demo Mac",
      model: "claude-sonnet-5",
      mine: "qwen-local",
    });
    expect(String(row?.tool?.name ?? "")).toContain("Demo Mac");
    expect(String(row?.tool?.name ?? "")).toContain("claude-sonnet-5");
  });

  it("moves a conversation left on Auto too: Auto is not a model a computer has", () => {
    const turn = fixture({ auto: true });
    expect(turn.moved).toBe(true);
    expect(turn.appended).toHaveLength(1);
  });

  it("does not move when the computer is unknown (no worker or no published list)", () => {
    const none = fixture({ instanceId: "pi", model: "qwen-local" }, []);
    expect(none.moved).toBe(false);
    expect(none.store.followBotModel).not.toHaveBeenCalled();
    const emptyList = fixture({ instanceId: "pi", model: "qwen-local" }, [{
      deviceId: "demo-mac", userId: "morgan@example.test", online: true, name: "Demo Mac", engines: [],
    }]);
    expect(emptyList.moved).toBe(false);
  });

  it("uses a neutral phrase in a room, never the computer's name", () => {
    const appended: { threadId: string; row: Record<string, any> }[] = [];
    const moved = followHostModel({
      store: {
        taskByThread: () => ({ modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } }),
        followBotModel: () => ["room-1"],
        appendMessage: (threadId, row) => appended.push({ threadId, row }),
      },
      bot, threadId: "room-1", workers: computer, host,
    });
    expect(moved).toBe(true);
    expect(appended[0]?.row?.tool?.machineTurn?.deviceName).toBeUndefined();
    expect(String(appended[0]?.row?.tool?.name ?? "")).not.toContain("Demo Mac");
  });

  it("says nothing when the conversation had no model of its own", () => {
    const turn = fixture(undefined);
    expect(turn.moved).toBe(false);
    expect(turn.store.followBotModel).not.toHaveBeenCalled();
  });

  it("does not claim a move the store did not make", () => {
    const appended: unknown[] = [];
    const moved = followHostModel({
      store: {
        taskByThread: () => ({ modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } }),
        followBotModel: () => [],
        appendMessage: () => appended.push(1),
      },
      bot, threadId: "thread-1", workers: computer, host
    });
    expect(moved).toBe(false);
    expect(appended).toEqual([]);
  });
});
