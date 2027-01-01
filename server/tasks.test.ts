// Tasks: a bot's separate contexts.
//
// The load-bearing property is isolation — each task keeps its own
// transcript AND its own provider session. If resume cursors leaked
// between tasks, a "fresh" task would silently resume the previous
// conversation, which is the exact thing tasks exist to prevent.
import { copiedThreadUrl, serializeThreadRefs, splitThreadRefsForDisplay, threadTokenFromPaste } from "../src/lib/thread-refs.ts";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeImportedStores, recordTempDir } from "./testing/temp-dirs.ts";

let home: string;

async function freshStore() {
  // The previous graph's database is still open until it is closed. Resetting
  // first would leave that connection behind, and Windows would not remove
  // its directory.
  await closeImportedStores();
  home = mkdtempSync(join(tmpdir(), "omb-tasks-"));
  vi.resetModules();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  const { Store, UNTITLED_TASK, UNTITLED_THREAD, titleFromMessage } = await import("./store.ts");
  return { store: new Store(() => ({ instanceId: "claude", model: "m" })), UNTITLED_TASK, UNTITLED_THREAD, titleFromMessage };
}

afterEach(async () => {
  // freshStore resets the module graph, so this closes the same SQLite
  // module instance that the freshly imported Store used, registry included.
  // The shared setup then removes the directory once. A handle left open
  // makes that removal fail.
  await closeImportedStores();
  vi.unstubAllEnvs();
  recordTempDir(home);
});

describe("tasks", () => {
  it("gives every new bot one task pointing at its thread", async () => {
    const { store, UNTITLED_THREAD } = await freshStore();
    const bot = store.createBot();
    expect(store.tasks(bot.id)).toHaveLength(1);
    expect(store.activeTask(bot.id)).toMatchObject({ threadId: bot.threadId, title: UNTITLED_THREAD });
  });

  it("starts a new task on a fresh thread and makes it active", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const firstThread = bot.threadId;
    const task = store.createTask(bot.id)!;

    expect(task.threadId).not.toBe(firstThread);
    expect(store.bot(bot.id)!.threadId).toBe(task.threadId);
    expect(store.tasks(bot.id).map((t) => t.threadId)).toEqual([task.threadId, firstThread]);
    // a brand new context: nothing carried over from the greeting thread
    expect(store.messagesFor(task.threadId)).toHaveLength(0);
    expect(store.messagesFor(firstThread).length).toBeGreaterThan(0);
  });

  it("can create a detached routine task without changing the visible conversation", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const visibleThread = bot.threadId;
    const routineTask = store.createTask(bot.id, "Morning brief", false)!;

    expect(routineTask.threadId).not.toBe(visibleThread);
    expect(store.bot(bot.id)!.threadId).toBe(visibleThread);
    expect(store.botByThread(routineTask.threadId)?.id).toBe(bot.id);

    store.setResumeCursor(bot.id, "claude", "routine-session", routineTask.threadId);
    expect(store.taskByThread(bot.id, routineTask.threadId)?.resumeCursors.claude).toBe("routine-session");
    expect(store.activeTask(bot.id)?.resumeCursors.claude).toBeUndefined();
  });

  it("keeps provider sessions apart — the whole point of a task", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const first = bot.threadId;
    store.setResumeCursor(bot.id, "claude", "session-one");

    const second = store.createTask(bot.id)!;
    // the new task must NOT inherit the old session
    expect(store.activeTask(bot.id)!.resumeCursors.claude).toBeUndefined();
    store.setResumeCursor(bot.id, "claude", "session-two");

    store.switchTask(bot.id, first);
    expect(store.activeTask(bot.id)!.resumeCursors.claude).toBe("session-one");
    store.switchTask(bot.id, second.threadId);
    expect(store.activeTask(bot.id)!.resumeCursors.claude).toBe("session-two");
  });

  it("keeps every engine session id a task had, and forgets them all at once", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const thread = bot.threadId;
    const other = store.createTask(bot.id)!.threadId;
    store.setResumeCursor(bot.id, "claude", "aaaaaaaa-0000-4000-8000-000000000001", thread);
    store.setResumeCursor(bot.id, "claude", "aaaaaaaa-0000-4000-8000-000000000002", thread);
    store.setResumeCursor(bot.id, "codex", "aaaaaaaa-0000-4000-8000-000000000002", thread);
    store.setResumeCursor(bot.id, "claude", "bbbbbbbb-0000-4000-8000-000000000001", other);
    expect(store.taskByThread(bot.id, thread)!.engineSessions).toEqual(["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002"]);
    // ids only, and never on the wire
    const { toWireTask } = await import("./store.ts");
    expect(toWireTask(store.taskByThread(bot.id, thread)!, bot.modelSelection)).not.toHaveProperty("engineSessions");
    for (let i = 0; i < 80; i++) store.setResumeCursor(bot.id, "claude", `cccccccc-0000-4000-8000-${String(i).padStart(12, "0")}`, other);
    expect(store.taskByThread(bot.id, other)!.engineSessions).toHaveLength(64);
    expect(store.forgetEngineSessions(bot.id, thread).sort()).toEqual(["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002"]);
    const forgotten = store.taskByThread(bot.id, thread)!;
    expect(forgotten.resumeCursors).toEqual({});
    expect(forgotten.engineSessions).toBeUndefined();
    // the next turn starts a new session with the thread's transcript replayed
    expect(forgotten.rewound).toBe(true);
    expect(store.taskByThread(bot.id, other)!.resumeCursors.claude).toBe("cccccccc-0000-4000-8000-000000000079");
    expect(store.forgetEngineSessions(bot.id, "missing")).toEqual([]);
  });

  it("keeps which other threads a conversation's prompt carried, private, until its sessions are forgotten (#4407)", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const thread = store.createTask(bot.id)!.threadId;
    expect(store.taskByThread(bot.id, thread)!.carriedThreads).toBeUndefined();
    // a turn that carried nothing is known to carry nothing
    store.noteCarriedThreads(bot.id, thread, []);
    expect(store.taskByThread(bot.id, thread)!.carriedThreads).toEqual([]);
    store.noteCarriedThreads(bot.id, thread, ["topic-a", "topic-b", thread]);
    store.noteCarriedThreads(bot.id, thread, ["topic-a"]);
    expect(store.taskByThread(bot.id, thread)!.carriedThreads).toEqual(["topic-a", "topic-b"]);
    const { toWireTask } = await import("./store.ts");
    expect(toWireTask(store.taskByThread(bot.id, thread)!, bot.modelSelection)).not.toHaveProperty("carriedThreads");
    store.setResumeCursor(bot.id, "claude", "aaaaaaaa-0000-4000-8000-000000000009", thread);
    store.forgetEngineSessions(bot.id, thread);
    expect(store.taskByThread(bot.id, thread)!.carriedThreads).toBeUndefined();
    // what the work that ended by then was told of stays known, in private
    store.noteCarriedThreads(bot.id, thread, ["topic-c"]);
    store.forgetEngineSessions(bot.id, thread);
    expect(store.taskByThread(bot.id, thread)!.carriedEarlier).toEqual({ until: expect.any(Number), threads: ["topic-a", "topic-b", "topic-c"] });
    expect(toWireTask(store.taskByThread(bot.id, thread)!, bot.modelSelection)).not.toHaveProperty("carriedEarlier");
    store.noteCarriedThreads(bot.id, "missing", ["topic-a"]);
    // a session from before the record stays unknown, so it still counts as
    // a carrier of anything
    store.setResumeCursor(bot.id, "claude", "aaaaaaaa-0000-4000-8000-000000000010", thread);
    store.noteCarriedThreads(bot.id, thread, ["topic-a"]);
    expect(store.taskByThread(bot.id, thread)!.carriedThreads).toBeUndefined();
  });

  it("forgets again, before its next turn, the sessions of a thread busy when one it carried turned confidential (#4407)", async () => {
    const { store } = await freshStore();
    const { toWireTask } = await import("./store.ts");
    const bot = store.createBot();
    const thread = store.createTask(bot.id)!.threadId;
    store.setResumeCursor(bot.id, "claude", "aaaaaaaa-0000-4000-8000-000000000011", thread);
    // the change forgets its sessions while its turn still runs
    store.forgetEngineSessions(bot.id, thread);
    store.patchTask(bot.id, thread, { rewound: false });
    store.markForgetSessionsAtNextTurn(bot.id, thread);
    expect(store.taskByThread(bot.id, thread)!.forgetSessionsAtNextTurn).toBe(true);
    expect(toWireTask(store.taskByThread(bot.id, thread)!, bot.modelSelection)).not.toHaveProperty("forgetSessionsAtNextTurn");
    // the running turn's process keeps its session: no cursor comes back,
    // yet its next turn must start on a new session
    store.forgetEngineSessions(bot.id, thread);
    const task = store.taskByThread(bot.id, thread)!;
    expect(task.forgetSessionsAtNextTurn).toBeUndefined();
    expect(task.rewound).toBe(true);
  });

  it("names a task after the first thing you asked it", async () => {
    const { store, UNTITLED_THREAD, titleFromMessage } = await freshStore();
    const bot = store.createBot();
    store.createTask(bot.id);
    expect(store.activeTask(bot.id)!.title).toBe(UNTITLED_THREAD);

    store.titleTaskFromFirstMessage(bot.id, "Audit the payroll spreadsheet\nand flag anything odd");
    expect(store.activeTask(bot.id)!.title).toBe("Audit the payroll spreadsheet");

    // only the first message names it
    store.titleTaskFromFirstMessage(bot.id, "something else entirely");
    expect(store.activeTask(bot.id)!.title).toBe("Audit the payroll spreadsheet");
    expect(titleFromMessage("x".repeat(80))).toHaveLength(48);
    const clipped = titleFromMessage(`${"a".repeat(46)}𠮷z`);
    expect(Buffer.from(clipped).toString("utf8")).toBe(clipped);
    expect(clipped.endsWith("…")).toBe(true);
    expect(clipped.includes("\uFFFD")).toBe(false);
  });

  it("keeps a thread link whole when the thread was named by a pasted web link (#11262)", async () => {
    const { store } = await freshStore();
    const said = "see the [docs](https://example.com/guide) today";
    const bot = store.createBot();
    const task = store.createTask(bot.id)!;
    const room = store.createGroup("Nimbus", [bot.id]);
    const titles = [
      store.titleTaskFromFirstMessage(bot.id, said, task.threadId)!.title,
      store.titleGroupTaskFromFirstMessage(room.id, said, store.createGroupTask(room.id)!.threadId)!.title,
    ];
    expect(titles).toEqual(["see the docs today", "see the docs today"]);

    // copy the thread's link, paste it over a word, send, read the bubble
    const threads = [{ botId: bot.id, botName: bot.name, threadId: task.threadId, title: titles[0]! }];
    const { token } = threadTokenFromPaste(copiedThreadUrl(threads[0]!), threads, bot.id)!;
    expect(token).toBe("#see the docs today");
    const sent = serializeThreadRefs(`compare with ${token} one`, threads, bot.id);
    expect(splitThreadRefsForDisplay(sent, threads, bot.id)).toEqual([
      { text: "compare with " },
      { text: "see the docs today", ref: expect.objectContaining({ threadId: task.threadId }) },
      { text: " one" },
    ]);
  });

  it("returns the task it named, so a caller knows which title it may replace", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const task = store.createTask(bot.id)!;
    const titled = store.titleTaskFromFirstMessage(bot.id, "Audit the payroll", task.threadId);
    expect(titled?.threadId).toBe(task.threadId);
    expect(titled?.title).toBe("Audit the payroll");
    // nothing more to name once the row carries a title
    expect(store.titleTaskFromFirstMessage(bot.id, "a second message", task.threadId)).toBeNull();
  });

  it("names a task from the first line as typed; nothing in the words is stripped", async () => {
    const { store, titleFromMessage } = await freshStore();
    const bot = store.createBot();
    const task = store.createTask(bot.id)!;
    expect(store.titleTaskFromFirstMessage(bot.id, "Compare monthly sales\nKeep the chart", task.threadId)?.title).toBe("Compare monthly sales");
    const typed = "<data-context>{bad}</data-context>";
    expect(titleFromMessage(`${typed}\nKeep this visible`)).toBe(typed);
  });

  it("cannot be re-armed by restoring the sentinel title after the first attempt", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const task = store.createTask(bot.id)!;
    store.titleTaskFromFirstMessage(bot.id, "Audit the payroll", task.threadId);
    // a person renames the row back to a sentinel: the first message
    // already had its naming attempt, so a later message cannot retitle it
    store.renameTask(bot.id, task.threadId, "New thread");
    expect(store.titleTaskFromFirstMessage(bot.id, "a follow-up message", task.threadId)).toBeNull();
    expect(store.activeTask(bot.id)!.title).toBe("New thread");
  });

  it("swaps a machine-made title for a generated one, exactly once", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const task = store.createTask(bot.id)!;
    const snippet = store.titleTaskFromFirstMessage(bot.id, "Audit the payroll", task.threadId)!.title;
    // a person's rename wins over anything generated later
    store.renameTask(bot.id, task.threadId, "Payroll audit");
    expect(store.retitleTask(bot.id, task.threadId, snippet, "Payroll checks")).toBeNull();
    expect(store.activeTask(bot.id)!.title).toBe("Payroll audit");
    // and where nothing intervened, the generated title lands once — a
    // second answer aimed at the same snippet finds nothing to replace
    const other = store.createTask(bot.id)!;
    const otherSnippet = store.titleTaskFromFirstMessage(bot.id, "Draft the announcement", other.threadId)!.title;
    expect(store.retitleTask(bot.id, other.threadId, otherSnippet, "Draft announcement")).toMatchObject({ threadId: other.threadId });
    expect(store.retitleTask(bot.id, other.threadId, otherSnippet, "A second opinion")).toBeNull();
    expect(store.taskByThread(bot.id, other.threadId)!.title).toBe("Draft announcement");
  });

  it("lets Regenerate title replace a chosen name, unless it was renamed while the title was generating", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const task = store.createTask(bot.id)!;
    store.renameTask(bot.id, task.threadId, "Payroll audit");
    // asked for explicitly, so the title it started from may be a person's
    expect(store.retitleTask(bot.id, task.threadId, "Payroll audit", "Quarterly payroll export")).toMatchObject({ title: "Quarterly payroll export" });
    // a rename that lands mid-flight stands; the late answer is dropped
    store.renameTask(bot.id, task.threadId, "Export checks");
    expect(store.retitleTask(bot.id, task.threadId, "Quarterly payroll export", "Payroll export review")).toBeNull();
    expect(store.taskByThread(bot.id, task.threadId)!.title).toBe("Export checks");
  });

  it("reads a usable title out of a model reply", async () => {
    const { titleFromLlm } = await import("./store.ts");
    expect(titleFromLlm('"Fix login timeout."\n')).toBe("Fix login timeout");
    expect(titleFromLlm("Fix the login\nthat is the whole answer")).toBe("Fix the login");
    expect(titleFromLlm("Fix   the\tlogin")).toBe("Fix the login");
    expect(titleFromLlm("\u201CFix login timeout\u201D")).toBe("Fix login timeout");
    expect(titleFromLlm("## Fix login")).toBe("Fix login");
    expect(titleFromLlm('"## Deploy app"')).toBe("Deploy app");
    expect(titleFromLlm("# Room deploy plan")).toBe("Room deploy plan");
    expect(titleFromLlm("- Fix the login flow")).toBe("Fix the login flow");
    expect(titleFromLlm("**Deploy the app**")).toBe("Deploy the app");
    expect(titleFromLlm("")).toBeNull();
    expect(titleFromLlm("   \n  ")).toBeNull();
    expect(titleFromLlm(`${"word".repeat(13)}`)).toBeNull();
  });

  it("deletes a task with its transcript and replaces the last one with fresh context", async () => {
    const { store, UNTITLED_THREAD } = await freshStore();
    const bot = store.createBot();
    const first = bot.threadId;
    const second = store.createTask(bot.id)!;
    store.appendMessage(second.threadId, { role: "user", kind: "text", text: "secret" });

    expect(store.deleteTask(bot.id, second.threadId)).toBeTruthy();
    expect(store.tasks(bot.id)).toHaveLength(1);
    // deleting the ACTIVE task falls back to one that still exists
    expect(store.bot(bot.id)!.threadId).toBe(first);
    expect(store.messagesFor(second.threadId)).toHaveLength(0);

    store.appendMessage(first, { role: "user", kind: "text", text: "Finished work" });
    store.setResumeCursor(bot.id, "claude", "old-session");
    store.patchTask(bot.id, first, {
      title: "Finished work", rewound: true, pinnedMessageId: "old-pin", unread: true,
      modelSelection: { instanceId: "codex", model: "thread-only-override" },
    });
    expect(store.deleteTask(bot.id, first)).toBeTruthy();
    expect(store.tasks(bot.id)).toHaveLength(1);
    const replacement = store.activeTask(bot.id)!;
    expect(replacement.threadId).not.toBe(first);
    expect(replacement).toMatchObject({
      title: UNTITLED_THREAD, resumeCursors: {},
      busy: false, unread: false, activity: "idle",
    });
    // Fresh context follows the bot's model; the old thread's own is gone.
    expect(replacement.modelSelection).toBeUndefined();
    expect(store.projectBotForTask(bot.id, replacement.threadId)?.modelSelection).toEqual(bot.modelSelection);
    expect(replacement.pinnedMessageId).toBeUndefined();
    expect(replacement.rewound).toBeUndefined();
    expect(bot.resumeCursors).toEqual({});
    expect(bot.pinnedMessageId).toBeUndefined();
    expect(bot.unread).toBe(false);
    expect(store.messagesFor(first)).toHaveLength(0);
    expect(store.messagesFor(replacement.threadId)).toHaveLength(0);
    expect(store.deleteTask(bot.id, first)).toBeNull();
    const { Store } = await import("./store.ts");
    const reloaded = new Store(() => ({ instanceId: "claude", model: "m" }));
    expect(reloaded.bot(bot.id)?.threadId).toBe(replacement.threadId);
    expect(reloaded.tasks(bot.id)).toHaveLength(1);
    expect(reloaded.messagesFor(replacement.threadId)).toHaveLength(0);
  });

  it("deleting the open thread opens the newest-active thread, not the newest-created one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { store } = await freshStore();
      vi.setSystemTime(1_000);
      const bot = store.createBot();
      const first = bot.threadId;
      vi.setSystemTime(2_000);
      const second = store.createTask(bot.id)!.threadId;
      vi.setSystemTime(3_000);
      store.createTask(bot.id);
      vi.setSystemTime(4_000);
      store.appendMessage(first, { role: "user", kind: "text", text: "back to the first one" });
      vi.setSystemTime(5_000);
      store.appendMessage(second, { role: "user", kind: "text", text: "and the second" });
      store.switchTask(bot.id, second);

      store.deleteTask(bot.id, second);

      expect(store.bot(bot.id)!.threadId).toBe(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deleting the open thread prefers a pinned thread and passes over archived, closed, snoozed and bot-opened ones", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { store } = await freshStore();
      vi.setSystemTime(1_000);
      const bot = store.createBot();
      const pinned = bot.threadId;
      store.patchTask(bot.id, pinned, { pinned: true });
      vi.setSystemTime(2_000);
      const plain = store.createTask(bot.id, "Plain")!.threadId;
      vi.setSystemTime(3_000);
      store.patchTask(bot.id, store.createTask(bot.id, "Archived")!.threadId, { archivedAt: 3_000 });
      vi.setSystemTime(4_000);
      store.setTaskClosedBy(bot.id, store.createTask(bot.id, "Closed")!.threadId, { botId: bot.id, name: bot.name, at: 4_000 });
      vi.setSystemTime(5_000);
      store.createTask(bot.id, "Opened by a bot", true, undefined, { botId: "other", name: "Other", at: 5_000 });
      vi.setSystemTime(5_500);
      store.patchTask(bot.id, store.createTask(bot.id, "Snoozed")!.threadId, { snoozedUntil: 0 });
      vi.setSystemTime(6_000);
      const open = store.createTask(bot.id, "Open")!.threadId;

      store.deleteTask(bot.id, open);
      expect(store.bot(bot.id)!.threadId).toBe(pinned);

      store.patchTask(bot.id, pinned, { pinned: undefined });
      store.switchTask(bot.id, pinned);
      store.deleteTask(bot.id, pinned);
      expect(store.bot(bot.id)!.threadId).toBe(plain);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes a task's event logs along with its transcript", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const first = bot.threadId;
    const second = store.createTask(bot.id)!;
    const { EVENTS_DIR, NATIVE_DIR } = await import("./config.ts");
    for (const dir of [EVENTS_DIR, NATIVE_DIR]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${first}.ndjson`), "{}\n");
      writeFileSync(join(dir, `${second.threadId}.ndjson`), "{}\n");
    }

    expect(store.deleteTask(bot.id, second.threadId)).toBeTruthy();

    for (const dir of [EVENTS_DIR, NATIVE_DIR]) {
      expect(existsSync(join(dir, `${second.threadId}.ndjson`))).toBe(false);
      // the surviving task keeps its logs
      expect(existsSync(join(dir, `${first}.ndjson`))).toBe(true);
    }
  });

  it("deleting a bot removes every member thread's event logs", async () => {
    const { store } = await freshStore();
    const bot = store.createBot();
    const original = bot.threadId;
    const extra = store.createTask(bot.id)!;
    const { EVENTS_DIR, NATIVE_DIR } = await import("./config.ts");
    for (const dir of [EVENTS_DIR, NATIVE_DIR]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${original}.ndjson`), "{}\n");
      writeFileSync(join(dir, `${extra.threadId}.ndjson`), "{}\n");
    }

    expect(store.deleteBot(bot.id)).toBe(true);

    for (const dir of [EVENTS_DIR, NATIVE_DIR]) {
      for (const threadId of [original, extra.threadId]) {
        expect(existsSync(join(dir, `${threadId}.ndjson`))).toBe(false);
      }
    }
  });

  it("adopts a pre-tasks bot's endless thread as its first task", async () => {
    const { store, UNTITLED_TASK } = await freshStore();
    const bot = store.createBot();
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "Plan the offsite" });
    // simulate a record saved before tasks existed
    const legacy = store.bot(bot.id)!;
    delete (legacy as { tasks?: unknown }).tasks;
    // patchBot persists, so what lands on disk is the pre-tasks shape
    store.patchBot(bot.id, { resumeCursors: { claude: "old-session" } });

    const { Store } = await import("./store.ts");
    const reloaded = new Store(() => ({ instanceId: "claude", model: "m" }));
    const migrated = reloaded.tasks(bot.id);
    expect(migrated).toHaveLength(1);
    expect(migrated[0]).toMatchObject({ threadId: bot.threadId, resumeCursors: { claude: "old-session" } });
    // and it is named from the conversation rather than left blank
    expect(migrated[0]!.title).not.toBe(UNTITLED_TASK);
  });
});
