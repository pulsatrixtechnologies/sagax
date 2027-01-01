import { expect, it } from "vitest";
import { Store, toWireTask } from "../store.ts";
import { buildHandoffs } from "../host/messaging-wiring.ts";
import { Handoffs, isContextMessage } from "./delta-context.ts";

function fixture(instanceId: string) {
  const model = { instanceId, model: "demo" };
  const load = () => new Store(() => model);
  const store = load();
  const bot = store.createBot({ modelSelection: model }, { seedMessages: false });
  const thread = bot.threadId;
  const append = (text: string) => store.appendMessage(thread, { role: "user", kind: "text", text }).id;
  const stopped = append("old");
  const fresh = append("new");
  const peer = store.appendMessage(thread, { role: "bot", kind: "text", text: "report", from: { botId: "other", name: "Ada", color: "blue" } }).id;
  const start = (source: Store): Handoffs => buildHandoffs({ store: source, Handoffs, isContextMessage });
  const h = start(store);
  h.unread.begin(thread, "first", instanceId, [stopped, peer]);
  h.stoppedByPerson(thread);
  h.abandon(thread, "first");
  return { h, thread, stopped, fresh, peer, bot, model, load, start };
}

it.each(["claude", "gemini"])("keeps only stopped input across setup and reload with %s", instance => {
  const { thread, stopped, fresh, bot, model, load, start } = fixture(instance);
  const store = load();
  const next = start(store);
  next.unread.begin(thread, "next", instance, [fresh]);
  expect([...next.withdrawnFrom(thread)]).toEqual([stopped]);
  expect(toWireTask(store.taskByThread(bot.id, thread)!, model)).not.toHaveProperty("withdrawnIds");
  next.cutByServer(thread);
  next.abandon(thread, "next");
  expect([...start(load()).withdrawnFrom(thread)]).toEqual([stopped]);
});

it("releases the retried id at claim time even if the server cuts the retry", () => {
  const { h, thread, stopped, start, load } = fixture("claude");
  h.unread.begin(thread, "retry", "claude", [stopped]);
  expect(h.withdrawnFrom(thread).has(stopped)).toBe(false);
  h.cutByServer(thread);
  h.abandon(thread, "retry");
  expect(start(load()).withdrawnFrom(thread).has(stopped)).toBe(false);
  expect(h.unread.of(thread).has(stopped)).toBe(true);
});
