import { describe, expect, it } from "vitest";
import {
  evaluateRoutinePrecheck,
  loadRoutinePrecheck,
  parseRoutinePrecheck,
  runRoutinePrecheck,
  RoutinePrecheckError,
  routinePrecheckSchema,
  storedRoutinePrecheck,
} from "./routine-precheck.ts";
import { decideWatch, snapshotOf } from "./routine-watch.ts";

const now = Date.parse("2026-10-20T12:00:00Z");

describe("routine pre-check validation", () => {
  it("accepts the condition kinds", () => {
    expect(parseRoutinePrecheck({ kind: "condition", test: "elapsed_since_report", minMinutes: 60 }))
      .toEqual({ kind: "condition", test: "elapsed_since_report", minMinutes: 60 });
    expect(parseRoutinePrecheck({ kind: "condition", test: "every_nth", every: 3 })).toMatchObject({ test: "every_nth" });
  });

  it.each([
    null,
    "always",
    { kind: "script", command: "echo hi" },
    { kind: "condition", test: "unknown" },
    { kind: "condition", test: "elapsed_since_report" },
    { kind: "condition", test: "elapsed_since_report", minMinutes: 0 },
    { kind: "condition", test: "elapsed_since_report", minMinutes: 1.5 },
    { kind: "condition", test: "elapsed_since_report", minMinutes: 60, extra: true },
    { kind: "condition", test: "every_nth", every: 1 },
    { kind: "other", test: "every_nth", every: 2 },
  ])("rejects %j", (value) => {
    expect(() => parseRoutinePrecheck(value)).toThrow(RoutinePrecheckError);
    expect(loadRoutinePrecheck(value)).toBeUndefined();
  });
});

describe("routine pre-check evaluation", () => {
  it("elapsed_since_report wakes with no report, sleeps within the window, wakes after it", () => {
    const check = parseRoutinePrecheck({ kind: "condition", test: "elapsed_since_report", minMinutes: 30 });
    expect(evaluateRoutinePrecheck(check, { now, quietRunsSinceReport: 0 })).toEqual({ wake: true });
    const quiet = evaluateRoutinePrecheck(check, { now, lastReportAt: now - 10 * 60_000, quietRunsSinceReport: 0 });
    expect(quiet.wake).toBe(false);
    expect(evaluateRoutinePrecheck(check, { now, lastReportAt: now - 30 * 60_000, quietRunsSinceReport: 0 })).toEqual({ wake: true });
  });

  it("every_nth wakes on the nth occurrence", () => {
    const check = parseRoutinePrecheck({ kind: "condition", test: "every_nth", every: 3 });
    expect(evaluateRoutinePrecheck(check, { now, quietRunsSinceReport: 0 }).wake).toBe(false);
    expect(evaluateRoutinePrecheck(check, { now, quietRunsSinceReport: 1 }).wake).toBe(false);
    expect(evaluateRoutinePrecheck(check, { now, quietRunsSinceReport: 2 }).wake).toBe(true);
  });

  it("throws on a pre-check it cannot read", () => {
    expect(() => evaluateRoutinePrecheck({ kind: "condition", test: "nope" } as never, { now, quietRunsSinceReport: 0 }))
      .toThrow(RoutinePrecheckError);
  });

  it("rejects on an error, a timeout or a malformed answer", async () => {
    await expect(runRoutinePrecheck(() => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(runRoutinePrecheck(() => new Promise(() => {}), 20)).rejects.toThrow(/did not answer/);
    await expect(runRoutinePrecheck(() => ({}) as never)).rejects.toThrow(/no answer/);
    await expect(runRoutinePrecheck(() => ({ wake: false, reason: "x".repeat(500) })))
      .resolves.toMatchObject({ wake: false, reason: "x".repeat(200) });
  });
});

describe("routine watch pre-check validation (2026-10-26)", () => {
  it("accepts a file, a command and a read tool watch", () => {
    expect(parseRoutinePrecheck({ kind: "watch", source: { type: "files", path: "reports", recursive: true } }))
      .toMatchObject({ kind: "watch", source: { type: "files", path: "reports" } });
    expect(parseRoutinePrecheck({
      kind: "watch", source: { type: "command", command: "git status --short" },
      condition: { test: "exit_code", op: "ne", value: 0 }, wakeOn: "match",
    })).toMatchObject({ wakeOn: "match" });
    expect(parseRoutinePrecheck({
      kind: "watch", source: { type: "tool", tool: "tracker__search_issues", args: { state: "open" } },
      track: { items: "$.issues", key: "id", fields: ["status", "priority"] },
      condition: { test: "json_path", path: "$.issues.length", op: "gt", value: 0 },
      firstRun: "wake", whenAsleep: "wake",
    })).toMatchObject({ track: { key: "id" } });
    expect(parseRoutinePrecheck({ kind: "watch", source: { type: "tool", tool: "memory_recall" } }).kind).toBe("watch");
  });

  it.each([
    [{ kind: "watch", source: { type: "tool", tool: "mail__send_message" } }, /read tools only/],
    [{ kind: "watch", source: { type: "tool", tool: "tracker__update_issue" } }, /read tools only/],
    [{ kind: "watch", source: { type: "tool", tool: "tracker__write" } }, /read tools only/],
    [{ kind: "watch", source: { type: "tool", tool: "mail__create_draft" } }, /read tools only/],
    [{ kind: "watch", source: { type: "tool", tool: "payments__list_and_refund" } }, /read tools only/],
    [{ kind: "watch", source: { type: "command", command: "ls" }, wakeOn: "match" }, /needs a condition/],
    [{ kind: "watch", source: { type: "files", path: "a" }, condition: { test: "exit_code", op: "eq", value: 0 } }, /only for a command/],
    [{ kind: "watch", source: { type: "files", path: "a" }, track: { key: "id" } }, /file by file/],
    [{ kind: "watch", source: { type: "command", command: "" } }, /valid pre-check/],
    [{ kind: "watch", source: { type: "command", command: "x".repeat(3_000) } }, /valid pre-check/],
    [{ kind: "watch", source: { type: "command", command: "ls" }, extra: 1 }, /valid pre-check/],
    [{ kind: "watch", source: { type: "command", command: "ls" }, condition: { test: "json_path", path: "$.a", op: "gt" } }, /value to compare/],
  ])("rejects %j", (value, reason) => {
    expect(() => parseRoutinePrecheck(value)).toThrow(reason);
    expect(loadRoutinePrecheck(value)).toBeUndefined();
  });

  it("evaluateRoutinePrecheck refuses a watch (it needs the wired reader)", () => {
    const watch = parseRoutinePrecheck({ kind: "watch", source: { type: "command", command: "ls" } });
    expect(() => evaluateRoutinePrecheck(watch, { now, quietRunsSinceReport: 0 })).toThrow(RoutinePrecheckError);
  });

  it("keeps a woken watch's note, bounded", async () => {
    await expect(runRoutinePrecheck(() => ({ wake: true, note: "n".repeat(10_000) })))
      .resolves.toMatchObject({ wake: true, note: "n".repeat(4_000) });
    await expect(runRoutinePrecheck(() => ({ wake: true }))).resolves.toEqual({ wake: true });
  });
});

describe("#4250 (S5): the code checks the previous release does not know", () => {
  it.each(["flow_watch", "heartbeat"] as const)("%s is written as a file watch any release reads, that never wakes, and read back as its code check", (check) => {
    const stored = storedRoutinePrecheck({ kind: "code", check });
    // the previous release reads it as an ordinary watch (its schema has no such code check)
    expect(stored).toMatchObject({ kind: "watch", source: { type: "files" }, wakeOn: "match" });
    expect(routinePrecheckSchema.safeParse(stored).success).toBe(true);
    // a file nothing creates: its condition never holds, so no turn ever starts
    const missing = snapshotOf(stored as never, { kind: "files", exists: false, entries: [], truncated: false });
    expect(decideWatch(stored as never, null, missing, 1).verdict.wake).toBe(false);
    expect(decideWatch(stored as never, decideWatch(stored as never, null, missing, 1).state, missing, 2).verdict.wake).toBe(false);
    // this release reads its own check back, also after a JSON round trip
    expect(loadRoutinePrecheck(JSON.parse(JSON.stringify(stored)))).toEqual({ kind: "code", check });
  });

  it("the checks the previous release knows, and a person's own file watch, are written as they are", () => {
    expect(storedRoutinePrecheck({ kind: "code", check: "daily_brief" })).toEqual({ kind: "code", check: "daily_brief" });
    const own = { kind: "watch" as const, source: { type: "files" as const, path: ".sagax-code-check/heartbeat" }, wakeOn: "change" as const };
    expect(loadRoutinePrecheck(own)).toMatchObject({ kind: "watch" });
  });
});

describe("#6254: watch validation error messages", () => {
  it("rejects a watch source without type field, naming the expected shape", () => {
    // Issue form 2: source as a string "tool" instead of {type:"tool", ...}
    expect(() => parseRoutinePrecheck({
      kind: "watch",
      source: "tool",
      wakeOn: "match",
    })).toThrow(/Choose a valid watch.*source is invalid/);
  });

  it("rejects a watch with source.kind instead of source.type, naming the expected shape", () => {
    // Issue form 3: source with "kind" field instead of "type"
    expect(() => parseRoutinePrecheck({
      kind: "watch",
      source: { kind: "tool", tool: "tracker__search" },
      wakeOn: "match",
    })).toThrow(/Choose a valid watch.*source.*is invalid/);
  });

  it("rejects a watch with condition as a bare string, naming the expected shape", () => {
    // Issue form 1: condition as a JMESPath string, not an object
    expect(() => parseRoutinePrecheck({
      kind: "watch",
      source: { type: "tool", tool: "tracker__search" },
      wakeOn: "match",
      condition: "$.items.length gt 0",
    })).toThrow(/Choose a valid watch.*condition is invalid/);
  });

  it("error messages mention the expected shapes for files, command, and tool sources", () => {
    // A missing 'type' field in the source should mention all three valid source types
    expect(() => parseRoutinePrecheck({
      kind: "watch",
      source: {},
      wakeOn: "match",
      condition: { test: "json_path", path: "$.items", op: "exists" },
    })).toThrow(/Choose a valid watch.*source is invalid/);
  });

  it("names the field at fault, never an omitted condition", () => {
    let message = "";
    try {
      parseRoutinePrecheck({ kind: "watch", source: { type: "tool", tool: "tracker__search" }, track: { key: 5 } });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/Choose a valid watch: track is invalid \(track\.key\)/);
    expect(message).not.toMatch(/condition is invalid/);
  });

  it("keeps a watch's own reason when the whole watch is refused", () => {
    expect(() => parseRoutinePrecheck({ kind: "watch", source: { type: "tool", tool: "mail__send_message" } }))
      .toThrow(/^Choose a valid pre-check for this routine: .*read tools only/);
  });

  it("rejects an invalid tool source (missing tool name)", () => {
    expect(() => parseRoutinePrecheck({
      kind: "watch",
      source: { type: "tool", args: { foo: "bar" } },
      wakeOn: "match",
      condition: { test: "json_path", path: "$.items", op: "exists" },
    })).toThrow(/Choose a valid watch.*source.*is invalid/);
  });

  it("rejects a tool source with too-long args", () => {
    const hugeArgs = { data: "x".repeat(5000) };
    expect(() => parseRoutinePrecheck({
      kind: "watch",
      source: { type: "tool", tool: "tracker__search", args: hugeArgs },
      wakeOn: "match",
      condition: { test: "json_path", path: "$.items", op: "exists" },
    })).toThrow(/Choose a valid watch.*source.*is invalid/);
  });
});
