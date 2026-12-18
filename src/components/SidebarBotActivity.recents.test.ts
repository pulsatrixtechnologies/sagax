// Interface presets, lot D2 (M-20261217-036): every bot's conversations,
// newest first, grouped by day, as a layout's recents list draws them
// (Claude's column, lot D3a). Pinned threads live in Pinned
// (crossBotPinnedThreads), so they are left out here; a hidden bot's threads
// never show, like everywhere else across bots.
import { describe, expect, it } from "vitest";
import type { Bot, Task } from "@/state/store";
import { recentThreadsByDay } from "./SidebarBotActivity";

const task = (threadId: string, title: string, extra: Partial<Task> = {}): Task => ({ threadId, title, createdAt: 0, ...extra }) as Task;
const bot = (id: string, name: string, tasks: Task[], extra: Partial<Bot> = {}): Bot => ({ id, name, threadId: tasks[0]?.threadId ?? `${id}0`, tasks, ...extra }) as unknown as Bot;
// local noon on given days of December 2026: day boundaries are the person's own
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 0, 0).getTime();
const rows = (days: ReturnType<typeof recentThreadsByDay>) => days.map((day) => day.entries.map((entry) => `${entry.kind === "bot" ? entry.botId : "?"}:${entry.task.threadId}`));

describe("recentThreadsByDay", () => {
  it("orders every bot's threads newest first and groups them by local day", () => {
    const ada = bot("ada", "Ada", [task("a1", "Report", { updatedAt: at(17, 9) }), task("a2", "Backups", { updatedAt: at(15) })]);
    const nimbus = bot("nimbus", "Nimbus", [task("n1", "Invoices", { updatedAt: at(17, 11) }), task("n2", "Printers", { updatedAt: at(16, 23) })]);
    const days = recentThreadsByDay([ada, nimbus], {});
    expect(days.map((day) => new Date(day.at).getDate())).toEqual([17, 16, 15]);
    expect(rows(days)).toEqual([["nimbus:n1", "ada:a1"], ["nimbus:n2"], ["ada:a2"]]);
    expect(days[0]!.entries[0]).toMatchObject({ kind: "bot", botId: "nimbus", botName: "Nimbus" });
  });

  it("falls back to when a thread was created, and keeps a thread without stamps last", () => {
    const ada = bot("ada", "Ada", [task("a1", "Fresh", { createdAt: at(17) }), task("a2", "No stamp"), task("a3", "Older", { updatedAt: at(16) })]);
    expect(rows(recentThreadsByDay([ada], {})).flat()).toEqual(["ada:a1", "ada:a3", "ada:a2"]);
  });

  it("leaves pinned threads to Pinned, and a hidden bot out entirely", () => {
    const ada = bot("ada", "Ada", [task("a1", "Pinned", { pinned: true, updatedAt: at(17) }), task("a2", "Kept", { updatedAt: at(16) })]);
    const hidden = bot("ghost", "Ghost", [task("g1", "Away", { updatedAt: at(17) })], { hidden: true });
    expect(rows(recentThreadsByDay([ada, hidden], {})).flat()).toEqual(["ada:a2"]);
  });

  it("lists the person's own conversations only: no routine run, no results thread, no archived thread", () => {
    const ada = bot("ada", "Ada", [
      task("a1", "Mine", { updatedAt: at(17) }),
      task("a2", "Run", { routineRunId: "run-1", updatedAt: at(17) }),
      task("a3", "Results", { routineResults: true, updatedAt: at(17) } as Partial<Task>),
      task("a4", "Put away", { archivedAt: at(16), updatedAt: at(16) }),
    ]);
    expect(rows(recentThreadsByDay([ada], {})).flat()).toEqual(["ada:a1"]);
  });

  // Hides threads a bot closed when the person hides settled threads (#7159).
  // Lot D3a (#8339) settles the D2 review note: the recents fold what the
  // bot's own list folds by default, without its six-row cap. A thread a bot
  // closed and a paused (snoozed) thread stay out, whatever the person's
  // settled choice, until they need the person again (unread, waiting on
  // them, working, a queued send) or are the bot's open thread; View all
  // (the palette) still finds them.
  it("folds threads a bot closed and paused threads until they need the person, as the bot's own list does (#7159)", () => {
    const closedBy = { botId: "ada", name: "Ada", at: at(17) };
    const ada = bot("ada", "Ada", [
      task("a1", "Open", { updatedAt: at(17) }),
      task("a2", "Closed", { closedBy, updatedAt: at(17) }),
      task("a3", "Paused", { snoozedUntil: 0, updatedAt: at(17) }),
      task("a4", "Closed, then answered", { closedBy, unread: true, updatedAt: at(16) }),
      task("a5", "Paused, now waiting", { snoozedUntil: 0, activity: "waiting-on-you", updatedAt: at(16) }),
    ]);
    expect(rows(recentThreadsByDay([ada], {}, { hideSettled: false })).flat()).toEqual(["ada:a1", "ada:a4", "ada:a5"]);
    expect(rows(recentThreadsByDay([ada], {}, { hideSettled: true })).flat()).toEqual(["ada:a1", "ada:a4", "ada:a5"]);
    expect(rows(recentThreadsByDay([{ ...ada, threadId: "a2" }], {})).flat()).toContain("ada:a2");
  });

  it("marks a thread with a queued send", () => {
    const ada = bot("ada", "Ada", [task("a1", "Busy", { updatedAt: at(17) })]);
    expect(recentThreadsByDay([ada], { a1: [{}] })[0]!.entries[0]!.task.queued).toBe(true);
  });
});
