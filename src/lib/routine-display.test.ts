import { describe, expect, it } from "vitest";

import { setLocale } from "./i18n";
import type { RoutineRun } from "./routines";
import { routineAutoPauseChoices, routineAutoPausedText, routineAutoPauseOption, routineResultText, routineRunBrief, routineRunLabel, routineRunError, routineRunPreview, routineRunProblems, routineRunsOn, routineRunSummary, routineRunTone, routineWeekRunsText, scheduleRepeatsEventDate } from "./routine-display";

describe("a routine's details (#1516)", () => {
  it("says one run in the singular", () => {
    setLocale("fr");
    try {
      expect(routineWeekRunsText({ ok: 1, total: 1 })).toBe("1 exécution sur 1 réussie cette semaine");
      expect(routineWeekRunsText({ ok: 2, total: 3 })).toBe("2 exécutions sur 3 réussies cette semaine");
    } finally {
      setLocale("en");
    }
    expect(routineWeekRunsText({ ok: 0, total: 1 })).toBe("0 of 1 run OK this week");
  });

  it("does not repeat a one-time event's date under its date", () => {
    expect(scheduleRepeatsEventDate({ type: "once", at: 5 }, 5)).toBe(true);
    expect(scheduleRepeatsEventDate({ type: "once", at: 5 }, 9)).toBe(false);
    expect(scheduleRepeatsEventDate({ type: "daily" }, 5)).toBe(false);
  });
});

describe("where a routine runs", () => {
  it("on My Cloud, every routine runs on schedule even when the person's computer is off", () => {
    expect(routineRunsOn({ roomGoal: false, cloudHome: true })).toEqual({
      label: "My Cloud", hint: "Runs on schedule, even when your computer is off.",
    });
    expect(routineRunsOn({ roomGoal: false, runOn: "cloud", cloudHome: true })).toEqual({
      label: "Cloud computer", hint: "Runs the whole job on the bot's cloud computer, even when your computer is off.",
    });
    expect(routineRunsOn({ roomGoal: false, computer: "cloud", cloudHome: true })).toEqual({
      label: "The bot's cloud computer", hint: "Runs on schedule, even when your computer is off.",
    });
    expect(routineRunsOn({ roomGoal: true, cloudHome: true })).toEqual({
      label: "My Cloud, with the whole group", hint: "Runs on schedule, even when your computer is off.",
    });
    // A Cloud home has no Local VM or this computer: a copied bot's setting reads as My Cloud.
    expect(routineRunsOn({ roomGoal: false, computer: "vm", cloudHome: true }).label).toBe("My Cloud");
  });

  it("on a desktop, a routine starts while Sagax is open there", () => {
    expect(routineRunsOn({ roomGoal: false, cloudHome: false })).toEqual({
      label: "This computer", hint: "Starts while Sagax is open here.",
    });
    expect(routineRunsOn({ roomGoal: false, runOn: "cloud", cloudHome: false })).toEqual({
      label: "Cloud computer", hint: "Runs the whole job on the bot's cloud computer while Sagax is open.",
    });
    expect(routineRunsOn({ roomGoal: false, computer: "vm", cloudHome: false }).label).toBe("The bot's virtual machine");
    expect(routineRunsOn({ roomGoal: true, cloudHome: false }).label).toBe("This computer, with the whole group");
  });

  it("never names Boat or a cloud runner", () => {
    for (const cloudHome of [true, false]) {
      for (const input of [{ runOn: "cloud" }, { computer: "cloud" }, {}]) {
        const { label, hint } = routineRunsOn({ roomGoal: false, cloudHome, ...input });
        expect(`${label} ${hint}`).not.toMatch(/boat|runner|VM\b/i);
      }
    }
  });
});

describe("a routine run's tone", () => {
  it("uses the active tone for current and older team waits", () => {
    expect(routineRunTone({ status: "waiting", waitingOn: "teammates" })).toBe("text-accent");
    expect(routineRunTone({ status: "waiting", attention: "Waiting for delegated work to finish" })).toBe("text-accent");
  });

  it("keeps the warning tone when the run needs the person", () => {
    expect(routineRunTone({ status: "waiting" })).toBe("text-warning");
    expect(routineRunTone({ status: "waiting", attention: "Approve the digest?" })).toBe("text-warning");
  });
});

describe("a failed run's error", () => {
  it("keeps the engine's own words, and turns a bare stop code into a sentence", () => {
    const words = "Grok refused this turn: the usage balance of the Grok account it runs on is used up.";
    expect(routineRunError(words)).toBe(words);
    expect(routineRunError(undefined)).toBeUndefined();
    // runs recorded before 2026-10-08 kept only the code (production, "Failed: rpc_error")
    expect(routineRunError("rpc_error")).toMatch(/^The bot's engine stopped this run with an internal error/);
    expect(routineRunError("auth_required")).toMatch(/sign-in, key or credit/);
    expect(routineRunError("shutdown_timeout")).toBe("The bot's engine stopped this run (shutdown_timeout). Open the run's steps for the details.");
  });
});

describe("auto-pause words and choices (2026-10-26)", () => {
  it("offers Never first, then the counts, keeping a routine's own other count", () => {
    expect(routineAutoPauseChoices(5)).toEqual([0, 1, 2, 3, 5, 10, 20]);
    expect(routineAutoPauseChoices(7)).toEqual([0, 1, 2, 3, 5, 7, 10, 20]);
    expect(routineAutoPauseOption(0)).toBe("Never");
    expect(routineAutoPauseOption(1)).toBe("After 1 failed run");
    expect(routineAutoPauseOption(5)).toBe("After 5 failed runs in a row");
    expect(routineAutoPausedText(5)).toBe("Paused after 5 failures in a row");
    expect(routineAutoPausedText(1)).toBe("Paused after a failure");
  });
});

// the owner 2026-11-01: "it saturates easily, queues really badly". A queued run
// shows its place: queued runs start oldest first, per bot.
describe("routineQueuePosition (2026-11-01)", () => {
  it("is the run's rank among the queued runs of its bot, oldest first", async () => {
    const { routineQueuePosition } = await import("./routine-display");
    const at = (id: string, botId: string, createdAt: number, status = "queued") => ({ id, botId, createdAt, status }) as never;
    const runs = [at("c", "atlas", 3), at("a", "atlas", 1), at("x", "other", 0), at("done", "atlas", 0, "completed"), at("b", "atlas", 2)];
    expect(routineQueuePosition(runs[1]!, runs)).toEqual({ position: 1, count: 3 });
    expect(routineQueuePosition(runs[0]!, runs)).toEqual({ position: 3, count: 3 });
    expect(routineQueuePosition(runs[2]!, runs)).toEqual({ position: 1, count: 1 });
    expect(routineQueuePosition(runs[3]!, runs)).toBeNull();
  });
});

describe("a run's problems as stored before 2026-11-03 (production, a catch-up routine)", () => {
  it("reads a teammate's cut quote as plain text", () => {
    const problems = "Robin's work failed: The turn did not complete (tool_error).\nIts last message, quoted: \"FAIL\\n\\nThe two-message archive plan is **not";
    expect(routineRunProblems({ status: "completed", problems })).toBe("Robin's work failed: The turn did not complete (tool_error).\nIts last message:\nFAIL\n\nThe two-message archive plan is not…");
    expect(routineRunProblems({ status: "failed", problems })).toBe("");
  });
});

// 2026-11-03 (owner report: "the only result is a {").
describe("a run's result in plain words", () => {
  it("reads a JSON final answer into sentences, never a lone brace", () => {
    const text = '{"run_status": "blocked", "reason": "waiting for Nova", "done": ["Sheet 100203 audited"], "todo": "Approve sheet 100203"}';
    const result = routineResultText(text);
    expect(result.text).toBe("Blocked: waiting for Nova\nDone: Sheet 100203 audited\nFor you: Approve sheet 100203");
    expect(result.details).toContain('"reason": "waiting for Nova"');
  });

  it("reads JSON split across lines, after prose and an engine wrapper", () => {
    const text = '<<<UNTRUSTED source="tool">>>\nshadow saved\n{\n  "summary": "Bank watch updated",\n  "blocked": ["Northwind"]\n}';
    expect(routineResultText(text).text).toBe("shadow saved\nBank watch updated\nBlocked: Northwind");
    expect(routineRunPreview({ status: "completed", output: text })).toBe("shadow saved");
    expect(routineRunPreview({ status: "completed", output: "{\n  \"summary\": \"Bank watch updated\"\n}" })).toBe("Bank watch updated");
  });

  it("an unknown or cut structure is a short excerpt with a details control, never a lone brace", () => {
    const known = routineResultText('{\n  "routine": "monday-support-bank-threshold-watch",\n  "count": 3\n}');
    expect(known.text).toBe("routine: monday-support-bank-threshold-watch · count: 3");
    expect(known.details).toContain('"count": 3');
    expect(routineResultText("{").text).toBe("The bot ended with structured data instead of a summary.");
    expect(routineRunPreview({ status: "failed", error: "{" })).not.toBe("{");
    expect(routineResultText('{\n  "routine": "watch",').text).toBe("routine: watch");
  });

  it("keeps prose as written and reads a RUN_STATUS line", () => {
    expect(routineResultText("Billed 3 clients.").text).toBe("Billed 3 clients.");
    expect(routineResultText("RUN_STATUS: partial: CW refused one write\nBilled 2 of 3.").text).toBe("Partly done: CW refused one write\nBilled 2 of 3.");
    expect(routineRunSummary({ status: "blocked", handedTo: [{ botId: "m", threadId: "t", name: "Nova", status: "queued" }] }).text).toBe("Blocked: waiting for Nova");
  });
});

// 2026-11-02: a run a limit sent on to another model (another engine's, or
// its conversation's own after Sagax's quick model was refused) never waited
// for a reset; its status never says it did.
describe("a run another model took over after a limit", () => {
  const run = { id: "run-1", routineId: "routine-1", routineName: "New email", botId: "bot-1", status: "completed", retried: "usage_limit", limitTakeovers: 1 } as RoutineRun;

  it("says it went on on another model, in English and Quebec French", () => {
    expect(routineRunLabel(run)).toBe("Continued on another model after a limit · Completed");
    expect(routineRunLabel(run)).not.toMatch(/reset/i);
    setLocale("fr");
    try {
      expect(routineRunLabel(run)).toBe("Poursuivie sur un autre modèle après une limite · Terminée");
    } finally {
      setLocale("en");
    }
  });

  it("keeps the reset wording for a run that did wait for one", () => {
    expect(routineRunLabel({ ...run, limitTakeovers: undefined })).toBe("Ran after the usage limit reset · Completed");
  });
});

// #3581: a card stored before the server wrote `brief` shows the same brief
describe("routineRunBrief", () => {
  it("reads the server's brief, else the same function over the stored report", () => {
    const summary = "Read 14 messages.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n3 messages need you.";
    expect(routineRunBrief({ summary })).toBe("3 messages need you.");
    expect(routineRunBrief({ summary, brief: "Written by the server." })).toBe("Written by the server.");
    expect(routineRunBrief({})).toBe("");
  });
});
