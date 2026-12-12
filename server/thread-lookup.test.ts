import { expect, it } from "vitest";
import { Store, type BotRecord } from "./store.ts";

function fixture() {
  let reads = 0;
  const tasks = Array.from({ length: 140 }, (_, index) => ({
    get threadId() { reads++; return String(index); },
  }));
  const bot = { id: "fern", threadId: "main", tasks } as BotRecord;
  const store = Object.assign(Object.create(Store.prototype) as Store, { bots: [bot], groups: [] });
  return { store, bot, reads: () => reads };
}

it("looks up all tasks for capacity with linear work and follows edits", () => {
  const { store, bot, reads } = fixture();
  const tasks = bot.tasks!;
  for (const task of tasks) expect(store.taskByThread(bot.id, task.threadId)).toBe(task);
  expect(reads()).toBeLessThan(tasks.length * 6);
  tasks.reverse();
  expect(store.taskByThread(bot.id, "0")).toBe(tasks.at(-1));
  tasks.pop();
  expect(store.taskByThread(bot.id, "0")).toBeUndefined();
});

it("resolves every secondary thread without rescanning all bots' tasks", () => {
  const { store, bot, reads } = fixture();
  store.bots.unshift({ ...bot, id: "ivy", tasks: [{ ...bot.tasks![0]!, threadId: "other" }] });
  for (const task of bot.tasks!) expect(store.botByThread(task.threadId)).toBe(bot);
  expect(reads()).toBeLessThan(bot.tasks!.length * 6);
  expect(store.botByThread("main")).toBe(store.bots[0]);
  bot.tasks = [];
  expect(store.botByThread("5")).toBeNull();
});
