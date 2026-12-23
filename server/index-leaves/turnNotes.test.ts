// The two notes the server writes by itself once a turn ends, the day's line and the procedure: an ordinary turn leaves
// both, what a confined turn said or did leaves none of its words [D-20261222-022].
import { rmSync } from "node:fs";
import { afterEach, expect, it } from "vitest";

import type { RuntimeEvent } from "../contracts.ts";
import { readMemoryTopic, workspaceDir, memoryLogPath } from "../workspace/workspace.ts";
import { readMemoryDoc } from "../memory/memory-store.ts";
import { writeDailyLogLine } from "./dailyLogLine.ts";
import { writeProcedureNote } from "./procedureNote.ts";

const BOT = "turn-notes-bot";
afterEach(() => rmSync(workspaceDir(BOT), { recursive: true, force: true }));

function ends(confinedTurn: boolean, held = false) {
  const bot = { id: BOT, name: "Nimbus", memoryUpkeep: true };
  const store = {
    messagesFor: () => [{ id: "m", role: "bot", kind: "text", text: "I moved the parcels to the blue door.", turnId: "turn-1", at: 1, ...(confinedTurn ? { confinedTurn: true } : {}) }],
    botByThread: () => bot, bot: () => bot, isConfidentialThread: () => false, groupByThread: () => undefined, taskByThread: () => undefined,
  } as never;
  const event = (more: Record<string, unknown>) => ({ threadId: "t", turnId: "turn-1", createdAt: "", eventId: "e", provider: "p", ...more }) as unknown as RuntimeEvent;
  const done = event({ type: "turn.completed", ok: true });
  writeDailyLogLine({ store, roomFeedsBot: () => true, turnFailureCause: () => undefined }, done);
  for (const one of [event({ type: "item.completed", itemType: "tool", ok: true }), done]) writeProcedureNote({ store, botmailConfined: () => held }, one);
  return { day: readMemoryDoc(BOT, memoryLogPath(new Date())).text, procedures: readMemoryTopic(BOT, "procedures.md") ?? "" };
}

it("an ordinary turn leaves its line and its note", () => {
  const { day, procedures } = ends(false);
  expect(day).toContain("blue door");
  expect(procedures).toContain("A task finished");
});

it("a confined turn leaves neither its words nor a note, once its run is over too", () => {
  const { day, procedures } = ends(true);
  expect(day).not.toContain("blue door");
  expect(procedures).toBe("");
});

it("nor does a turn that goes on while a confined one holds the conversation leave a note", () => {
  expect(ends(false, true).procedures).toBe("");
});
