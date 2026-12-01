// #6019: a bot moved onto a person's computer keeps the model that computer
// published, and the conversation it answers in keeps showing a model. When
// that model is not on the computer, the conversation follows the bot's model
// and says so: nothing runs another model than the one shown.
import { describe, expect, it, vi } from "vitest";

import { followHostModel } from "./machine-turn-model.ts";

const host = { kind: "machine", userId: "morgan@example.test", deviceId: "demo-mac" } as const;
const bot = { id: "bot-desk", name: "Desk Bot", modelSelection: { instanceId: "pi", model: "qwen-local" } };
const computer = [{
  deviceId: "demo-mac", userId: "morgan@example.test", online: true, name: "Gil's Mac",
  engines: [{ instanceId: "pi", label: "pi", models: [{ id: "qwen-local", label: "Qwen local" }] }],
}];

function fixture(taskModel: Record<string, string | boolean> | undefined) {
  const appended: { threadId: string; row: Record<string, any> }[] = [];
  const store = {
    taskByThread: () => (taskModel === undefined ? undefined : { modelSelection: taskModel }),
    followBotModel: vi.fn(() => ["thread-1"]),
    appendMessage: (threadId: string, row: Record<string, any>) => appended.push({ threadId, row }),
  };
  const moved = followHostModel({ store, bot, threadId: "thread-1", workers: computer, host });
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
    const note = String(turn.appended[0]?.row?.tool?.name ?? "");
    expect(turn.appended[0]?.row).toMatchObject({ role: "bot", kind: "activity" });
    // names the computer, names the model that cannot run there, names the one it uses
    expect(note).toContain("Gil's Mac");
    expect(note).toContain("claude-sonnet-5");
    expect(note).toContain("qwen-local");
  });

  it("moves a conversation left on Auto too: Auto is not a model a computer has", () => {
    const turn = fixture({ auto: true });
    expect(turn.moved).toBe(true);
    expect(turn.appended).toHaveLength(1);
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
