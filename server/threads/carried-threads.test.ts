import { describe, expect, it } from "vitest";
import { Store } from "../store.ts";
import { forgetDeletedCarried, DELETED_THREAD } from "./carried-threads.ts";

describe("the record of what a conversation was told of", () => {
  it("keeps no id of a deleted conversation, and still says it drew on one", () => {
    const bots: any[] = [{ tasks: [{ carriedThreads: ["a", "b"], carriedEarlier: { until: 1, threads: ["b", "c"], leftOut: true } }, { carriedThreads: ["a"] }, {}] }];
    let writes = 0;
    const write = (_task: unknown, change: () => void) => { writes += 1; change(); };
    forgetDeletedCarried(bots, new Set(["z"]), write);
    expect(writes).toBe(0);
    forgetDeletedCarried(bots, new Set(["b", "c"]), write);
    expect(writes).toBe(1);
    expect(bots[0].tasks).toEqual([{ carriedThreads: ["a", DELETED_THREAD], carriedEarlier: { until: 1, threads: [DELETED_THREAD], leftOut: true } }, { carriedThreads: ["a"] }, {}]);
  });

  it("does it when a chat or a room is deleted, and dates again a record whose words were given again", () => {
    const store = new Store(() => ({ instanceId: "eng", model: "m" }));
    const bot = store.createBot({ name: "Peer" });
    const [work, chat] = ["Work", "Chat"].map((title) => store.createTask(bot.id, title)!.threadId);
    const room = store.createGroup("Room", [bot.id])!;
    store.noteCarriedThreads(bot.id, work!, [chat!, room.threadId]);
    store.deleteTask(bot.id, chat!);
    store.deleteGroup(room.id);
    const task = () => store.taskByThread(bot.id, work!)!;
    expect(task().carriedThreads).toEqual([DELETED_THREAD]);
    store.forgetEngineSessions(bot.id, work!);
    expect(task().carriedEarlier).toMatchObject({ threads: [DELETED_THREAD] });
    store.setEarlierLeftOut(bot.id, work!, true);
    const { until } = task().carriedEarlier!;
    store.forgetEngineSessions(bot.id, work!);
    expect(task().carriedEarlier).toEqual({ until, threads: [DELETED_THREAD], leftOut: true });
    store.setEarlierLeftOut(bot.id, work!, false);
    store.forgetEngineSessions(bot.id, work!);
    expect(task().carriedEarlier!.leftOut).toBeUndefined();
    expect(task().carriedEarlier!.until).toBeGreaterThanOrEqual(until);
  });
});
