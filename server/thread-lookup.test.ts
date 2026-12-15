import { expect, it } from "vitest";
import { Store, type BotRecord } from "./store.ts";

function fixture() {
  let reads = 0;
  const tasks = Array.from({ length: 140 }, (_, index) => ({
    get threadId() { reads++; return String(index); },
  }));
  const bot = { id: "fern", threadId: "main", tasks } as BotRecord;
  const store: Store = Object.assign(Object.create(Store.prototype) as Store, { bots: [bot], groups: [] });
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

it("advances all owners without reading unrelated tasks again", () => {
  const { store, bot, reads } = fixture();
  const task = { ...bot.tasks![0]!, threadId: "shared", updatedAt: 1 };
  store.bots.push({ ...bot, id: "elm", tasks: [task] });
  const copy = { ...task };
  store.bots.push({ ...bot, id: "ash", tasks: [copy] });
  store["noteThreadActivity"]("shared", 42);
  const before = reads();
  store["noteThreadActivity"]("shared", 57);
  expect(reads()).toBe(before);
  expect([task.updatedAt, copy.updatedAt]).toEqual([57, 57]);
});

it("wakes a shared room once and follows a replacement list without lowering stamps", () => {
  const { store, bot } = fixture();
  const roomTask = { threadId: "5", updatedAt: 81, snoozedUntil: 0 };
  store.groups.push({ id: "garden", threadId: "5", tasks: [roomTask] } as typeof store.groups[number]);
  let wakes = 0;
  Object.assign(store, { saveGroupsSoon: () => {}, emit: () => wakes++ });
  store["noteThreadActivity"]("5", 60);
  expect(roomTask.updatedAt).toBe(81);
  expect(roomTask.snoozedUntil).toBeUndefined();
  const replacement = { ...bot.tasks![5]!, updatedAt: 1 };
  bot.tasks = [replacement];
  store["noteThreadActivity"]("5", 90);
  expect([replacement.updatedAt, roomTask.updatedAt, wakes]).toEqual([90, 90, 1]);
});

// Refs #5722: a closed room thread reopens on its next message, and keeps a timed snooze.
it("reopens a closed room thread on its next message", () => {
  const { store } = fixture();
  const later = Date.now() + 60_000;
  const roomTask = { threadId: "done", updatedAt: 10, closedBy: { botId: "", name: "Ann", at: 10 }, snoozedUntil: later };
  store.groups.push({ id: "garden", threadId: "done", tasks: [roomTask] } as typeof store.groups[number]);
  let wakes = 0;
  Object.assign(store, { saveGroupsSoon: () => {}, emit: () => wakes++ });
  store["noteThreadActivity"]("done", 20);
  expect([roomTask.closedBy, roomTask.snoozedUntil, roomTask.updatedAt, wakes]).toEqual([undefined, later, 20, 1]);
});
