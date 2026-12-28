import { expect, it } from "vitest";
import { Store } from "./store.ts";

it("reports only the first local start and last stop across tasks and rooms", async () => {
  const store = new Store(() => ({ instanceId: "local", model: "default" }));
  const a = store.createBot({}, { seedMessages: false });
  const b = store.createBot({}, { seedMessages: false });
  const changes: boolean[] = [];
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  const stop = store.watchBotWork(active => changes.push(active));
  store.setTaskActivity(a.id, a.threadId, "waiting-on-you");
  await flush();
  expect(changes).toEqual([]);
  store.setActivity(a.id, "working");
  await flush();
  expect(changes).toEqual([true]);
  store.setTaskActivity(b.id, b.threadId, "working");
  store.setActivity(a.id, "idle");
  await flush();
  expect(changes).toEqual([true]);
  store.setTaskActivity(b.id, b.threadId, "waiting-on-you");
  await flush();
  expect(changes).toEqual([true, false]);
  stop();
});
