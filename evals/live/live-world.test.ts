import { describe, expect, it } from "vitest";
import type { WorldContext } from "../runners/base-world.ts";
import type { LiveInstance } from "./types.ts";
import { LiveWorld } from "./live-world.ts";

// The live world derives evidence rows from a bot's real thread. A freshly
// created bot's thread opens with two greeting messages (text plus options
// card) that carry no turnId; counting them as turns made every
// waitForTurns settle before its first send, which is why the judge scored
// 0 everywhere: it read its own greeting as the verdict. These tests pin
// the scripted-thread behavior offline: only messages with a turnId are
// turns, and the judge's wait covers its own turn.

type ScriptedMessage = {
  role?: string;
  text?: string;
  kind?: string;
  turnId?: string;
  tool?: { name?: string; arguments?: Record<string, unknown> };
};

const instance: LiveInstance = { instanceId: "local", driver: "openai-compat", model: "tested-model" };

class ScriptedThreadWorld extends LiveWorld {
  thread: ScriptedMessage[] = [];

  constructor() {
    super(instance);
    // What a real new-bot thread opens with: a greeting text and an options
    // card, neither belonging to any turn.
    this.thread.push(
      { role: "bot", kind: "text", text: "Hi, I'm Judge. What would you like me to do?" },
      { role: "bot", kind: "options" },
    );
    this.bots.set("judge", { id: "bot-judge", threadId: "thread-judge" });
  }

  override async threadMessages(): Promise<ScriptedMessage[]> {
    return this.thread;
  }

  evidenceRows(): Promise<Array<Record<string, any>>> {
    return this.evidence();
  }

  /** The reply the judge loop reads: the last non-empty bot text, as
   * run-live.ts reads it from the frozen snapshot. */
  lastBotText(): string | undefined {
    return [...this.thread]
      .reverse()
      .find((message) => message.role === "bot" && (message.text ?? "").trim() !== "")?.text;
  }
}

const ctx: WorldContext = { sends: [], observations: {} };

describe("live world evidence counts only real turns", () => {
  it("starts a fresh bot at zero turns despite its two greetings", async () => {
    const world = new ScriptedThreadWorld();
    expect(await world.evidenceRows()).toEqual([]);
  });

  it("counts each turnId bucket once, greetings excluded", async () => {
    const world = new ScriptedThreadWorld();
    world.thread.push(
      { role: "user", text: "grade this reply" },
      { role: "bot", kind: "text", text: "first half", turnId: "turn-1" },
      { role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "read_file" } },
      { role: "bot", kind: "text", text: "done", turnId: "turn-1" },
      { role: "bot", kind: "text", text: "second turn", turnId: "turn-2" },
    );
    const rows = await world.evidenceRows();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.turnIndex)).toEqual([0, 1]);
    expect(rows[0]?.evidence).toEqual([{ step: { tool: "read_file", arguments: {} }, response: {} }]);
  });

  it("the judge's wait covers its own turn: the greetings alone never satisfy it", async () => {
    const world = new ScriptedThreadWorld();
    // Before the judge's first turn lands, waiting for one turn must time
    // out; counting the greetings would settle instantly and read the
    // greeting as the verdict.
    await expect(
      world.runStep({ kind: "waitForTurns", bot: "judge", count: 1, timeoutMs: 600 }, ctx),
    ).rejects.toThrow(/turns for judge .*last value: 0/);
    expect(world.lastBotText()).toContain("Hi, I'm Judge");

    // The judge's real turn lands: the wait now passes and the verdict
    // read is the judge's own reply.
    const verdict = JSON.stringify({ score: 1, pass: true, reasons: ["good reply"] });
    world.thread.push(
      { role: "user", text: "grade this reply" },
      { role: "bot", kind: "text", text: verdict, turnId: "turn-judge-1" },
    );
    await expect(world.runStep({ kind: "waitForTurns", bot: "judge", count: 1, timeoutMs: 5_000 }, ctx)).resolves.toBe(
      "1 turn(s) recorded",
    );
    expect(world.lastBotText()).toBe(verdict);
  });

  it("a second judge attempt waits for the second turn, not the first", async () => {
    const world = new ScriptedThreadWorld();
    world.thread.push({ role: "bot", kind: "text", text: '{"score": 0}', turnId: "turn-judge-1" });
    await expect(
      world.runStep({ kind: "waitForTurns", bot: "judge", count: 2, timeoutMs: 600 }, ctx),
    ).rejects.toThrow(/last value: 1/);
    world.thread.push({ role: "bot", kind: "text", text: '{"score": 1}', turnId: "turn-judge-2" });
    await expect(world.runStep({ kind: "waitForTurns", bot: "judge", count: 2, timeoutMs: 5_000 }, ctx)).resolves.toBe(
      "2 turn(s) recorded",
    );
  });
});