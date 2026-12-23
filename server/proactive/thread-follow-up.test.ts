// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { Store } from "../store.ts";
import { createThreadFollowUps } from "./thread-follow-up.ts";

it("posts once in the selected conversation across preset changes and restart", async () => {
  // Load browser code through Vitest so the server build stays DOM-free.
  const { applyInterfacePreset } = await vi.importActual<{ applyInterfacePreset(id: string): void }>("../../src/lib/interface-presets.ts");
  const { interfaceLayoutChoice } = await vi.importActual<{ interfaceLayoutChoice: { get(): string } }>("../../src/lib/interface-layout.ts");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const selection = () => ({ instanceId: "local", model: "default" });
    const store = new Store(selection);
    const sweep = createThreadFollowUps(store);
    const bot = store.createBot({}, { seedMessages: false });
    const start = Date.now();
    const arm = (title: string) => {
      const { threadId } = store.createTask(bot.id, title)!;
      store.patchTask(bot.id, threadId, { followUpMinutes: 15, followUpSetAt: start });
      return threadId;
    };
    const quiet = arm("Notes");
    const replied = arm("Answered");
    const closed = arm("Closed");
    const off = arm("Off");
    const archived = arm("Archived");
    vi.setSystemTime(start + 899_999);
    store.appendMessage(replied, { role: "user", kind: "text", text: "Done" });
    store.setTaskClosedBy(bot.id, closed, { botId: bot.id, name: bot.name, at: Date.now() });
    store.setTaskClosedBy(bot.id, closed, null);
    store.patchTask(bot.id, archived, { archivedAt: Date.now() });
    store.patchTask(bot.id, archived, { archivedAt: undefined });
    store.patchTask(bot.id, off, { followUpMinutes: undefined, followUpSetAt: undefined });
    applyInterfacePreset("grok");
    expect(interfaceLayoutChoice.get()).toBe("grok");
    sweep();
    expect(store.messagesFor(quiet)).toHaveLength(0);
    vi.setSystemTime(start + 900_000);
    sweep();
    expect(store.messagesFor(quiet)).toMatchObject([{ role: "bot", kind: "text", text: expect.any(String) }]);
    applyInterfacePreset("dots");
    expect(interfaceLayoutChoice.get()).toBe("dots");
    vi.setSystemTime(start + 1_800_000);
    const restored = new Store(selection);
    createThreadFollowUps(restored)();
    for (const id of [quiet, replied, closed, archived, off]) {
      expect(restored.messagesFor(id).filter(m => m.role === "bot")).toHaveLength(id === quiet ? 1 : 0);
      expect(restored.taskByThread(bot.id, id)?.followUpMinutes).toBeUndefined();
    }
  } finally {
    vi.useRealTimers();
  }
});

it("recovers a committed reply or reminder when the task still looks armed", () => {
  const selection = () => ({ instanceId: "local", model: "default" });
  const store = new Store(selection);
  const bot = store.createBot({}, { seedMessages: false });
  for (const role of ["user", "bot"] as const) {
    const { threadId } = store.createTask(bot.id, "Notes")!;
    store.patchTask(bot.id, threadId, { followUpMinutes: 15, followUpSetAt: Date.now() - 900_000 });
    store.appendMessage(threadId, { role, kind: "text", text: "Any news?" });
    const restored = new Store(selection);
    createThreadFollowUps(restored)();
    expect(restored.messagesFor(threadId)).toHaveLength(1);
    expect(restored.taskByThread(bot.id, threadId)?.followUpSetAt).toBeUndefined();
  }
});
