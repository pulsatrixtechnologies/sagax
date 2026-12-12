// A run whose turn stopped on a step that was refused (the person's no on a card, or a rule's) beside the reply it had
// already written: the reply stands, so the run completes, with the refused step as its problem; it is never told as
// a plain success, and any other failed step still fails the run (upstream #8465).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RoutineManager, type RoutineManagerOptions } from "./routines.ts";
import { routineRefusedStepsProblem } from "./routine-step-failure.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const REFUSED = "Permission denied or expired; the tool was not executed.";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "routine-refused-step-")); dirs.push(dir);
  let now = Date.UTC(2026, 10, 18, 14);
  let serial = 0;
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, botState: () => "ready",
    createTask: vi.fn(() => ({ threadId: `t-${++serial}` })), startTurn: vi.fn(async () => {}),
    engineForRun: () => ({ engine: dir }),
  };
  const manager = new RoutineManager(options);
  const routine = manager.create({ name: "Weekly summary", prompt: "Write the summary, then file it.", botId: "osprey",
    schedule: { type: "cron", expression: "0 15 * * *", timeZone: "UTC" }, autoPauseAfter: 0 });
  const flush = async () => { for (let i = 0; i < 10; i++) { await manager.tick(); await new Promise(resolve => setTimeout(resolve, 0)); } };
  /** One run as the chat driver tells it: the reply, the step beside it that did not run, the bot's last words, the stop. */
  const attempt = async (end: { reply?: boolean; stopReason?: string; refusedAfterReply?: boolean; denials?: string[] }) => {
    now += 60_000;
    manager.runNow(routine.id); await flush();
    const run = manager.listRuns().find(entry => entry.routineId === routine.id && entry.status === "running")!;
    let serialEvent = 0;
    const send = (patch: Record<string, unknown>) => manager.handleRuntimeEvent({
      eventId: `${run.id}-${++serialEvent}`, provider: "fake", threadId: run.threadId!, createdAt: new Date(now).toISOString(), ...patch,
    } as Parameters<typeof manager.handleRuntimeEvent>[0]);
    if (end.reply !== false) send({ type: "item.completed", itemType: "assistant_text", itemId: "reply", text: "Here is the summary." });
    send({ type: "item.started", itemType: "tool", itemId: "call-1", title: "records_file" });
    send({ type: "item.completed", itemType: "tool", itemId: "call-1", ok: false, output: REFUSED });
    if (end.reply !== false) send({ type: "item.completed", itemType: "assistant_text", itemId: "last", text: "The summary is above. I did not file it." });
    send({ type: "turn.completed", ok: false, stopReason: end.stopReason ?? "tool_error",
      ...(end.denials ? { denials: end.denials } : {}), ...(end.refusedAfterReply ? { refusedAfterReply: true } : {}) });
    await flush();
    return manager.listRuns().find(entry => entry.id === run.id)!;
  };
  return { attempt };
}

describe("a routine run whose step was refused beside its reply", () => {
  it("completes with the refused step as its problem, and keeps the reply", async () => {
    const { attempt } = fixture();
    const run = await attempt({ refusedAfterReply: true, denials: ["records_file"] });
    expect(run).toMatchObject({ status: "completed", output: "The summary is above. I did not file it.", denials: ["records_file"] });
    expect(run.problems).toBe("“Records file” was not allowed, so that step did not run");
    expect(run.quiet).toBeUndefined();
    expect(run.error).toBeUndefined();
  });

  it("still fails when the step broke, when no reply stood beside the refusal, or on another stop", async () => {
    const { attempt } = fixture();
    const broke = await attempt({ denials: undefined });
    const refusedOnly = await attempt({ denials: ["records_file"] });
    const silent = await attempt({ refusedAfterReply: true, denials: ["records_file"], reply: false });
    const otherStop = await attempt({ refusedAfterReply: true, denials: ["records_file"], stopReason: "error" });
    expect([broke, refusedOnly, silent, otherStop].map((run) => [run.status, run.problems])).toEqual([
      ["failed", undefined], ["failed", undefined], ["failed", undefined], ["failed", undefined],
    ]);
  });

  it("names each refused step once, in words", () => {
    expect(routineRefusedStepsProblem(["records_file"])).toBe("“Records file” was not allowed, so that step did not run");
    expect(routineRefusedStepsProblem(["records_file", "mail_send", "records_file"]))
      .toBe("“Records file”, “Mail send” were not allowed, so those steps did not run");
  });
});
