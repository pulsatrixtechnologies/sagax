// A bot on Auto during a live call (server/voice/voice-call-auto-model.ts),
// and the line reading the call's brain makes for a bot of a chosen model.
import { describe, expect, it } from "vitest";

import { callLineIsHeavy, callLineReading, chosenBotModel } from "./voice-call-auto-model.ts";

const fast = { instanceId: "one", model: "fast-model", tier: "fast" as const };
const strong = { instanceId: "one", model: "strong-model", tier: "top" as const };
type TaskClass = "coding" | "reasoning" | "general" | "quick" | "long-reading" | "automation";
const pick = (instanceId: string, model: string, taskClass: TaskClass, autoHeavy?: "big" | "risky") =>
  ({ selection: { instanceId, model }, taskClass, ...(autoHeavy ? { autoHeavy } : {}) });

describe("callLineIsHeavy", () => {
  it("keeps on the call's model a line Auto would run on that model", () => {
    expect(callLineIsHeavy(fast, pick("one", "fast-model", "quick"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("one", "fast-model", "coding"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("one", "strong-model", "coding"))).toBe(false);
  });

  it("sends code beside a call on its fast model", () => {
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "coding"))).toBe(true);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "coding"))).toBe(true);
  });

  it("keeps in the conversation a long sentence, a request for writing and a question that needs thought", () => {
    // what Auto reads in them (classifyTask): general, general, reasoning
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "general"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("one", "strong-model", "reasoning"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "long-reading"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("two", "other-strong", "automation"))).toBe(false);
    expect(callLineIsHeavy(fast, pick("two", "other-fast", "quick"))).toBe(false);
  });

  it("sends beside the call the big or risky work Auto gives its Heavy team, whatever the call's model", () => {
    expect(callLineIsHeavy(fast, pick("two", "heavy-lead", "general", "big"))).toBe(true);
    expect(callLineIsHeavy(strong, pick("two", "heavy-lead", "general", "risky"))).toBe(true);
  });

  it("keeps every other line on a call already on a strong model", () => {
    expect(callLineIsHeavy(strong, pick("one", "fast-model", "quick"))).toBe(false);
    expect(callLineIsHeavy(strong, pick("two", "other-strong", "coding"))).toBe(false);
  });
});

// #6841: a bot of a chosen model is answered by the call's brain too, and its
// lines leave the call the same way Auto's do.
describe("the reading of a line said on a call", () => {
  const pinned = { modelSelection: { instanceId: "one", model: "strong-model", auto: undefined } };
  const task = { autoModel: { instanceId: "one", model: "strong-model", engineLabel: "Claude", modelLabel: "Strong", role: "orchestration" as const, tier: "top" as const, reason: "base" as const, at: 1 } };

  it("reads a bot on Auto through Auto's own reading of the line, never a second one", () => {
    const auto = { modelSelection: { instanceId: "one", model: "strong-model", auto: true as const } };
    expect(callLineReading({ bot: auto, task, text: "tell me a joke", auto: () => ({ pick: pick("two", "other-fast", "quick") }) })).toEqual(pick("two", "other-fast", "quick"));
    // Auto reads nothing for it (a guest's turn on a Cloud home): the line stays
    expect(callLineReading({ bot: auto, task, text: "tell me a joke", auto: () => null })).toBeNull();
  });

  it("reads a bot of a chosen model with the same keyword reading, over the model the conversation runs on", () => {
    const read = (text: string) => callLineReading({ bot: pinned, task, text })!;
    expect(read("tell me a joke")).toMatchObject({ selection: { instanceId: "one", model: "strong-model" }, taskClass: "quick" });
    // code: Auto's own reading (classifyTask), so it leaves the call as it does on Auto
    expect(read("fix the bug in the login page code")).toMatchObject({ selection: { instanceId: "one", model: "strong-model" }, taskClass: "coding" });
    expect(callLineIsHeavy(fast, read("fix the bug in the login page code"))).toBe(true);
    // the big work Auto gives its Heavy team, by its own reading (heavyWorthy)
    expect(read("delete every old invoice from the database")).toMatchObject({ autoHeavy: "risky" });
    expect(callLineIsHeavy(fast, read("delete every old invoice from the database"))).toBe(true);
    // an ordinary line stays on the call's model
    expect(callLineIsHeavy(fast, read("tell me a joke"))).toBe(false);
    // over the last turn's pick, which may be another model than the bot's
    const moved = { ...task, autoModel: { ...task.autoModel!, instanceId: "two", model: "other-strong", tier: "top" as const } };
    expect(callLineReading({ bot: pinned, task: moved, text: "fix the login code" })).toMatchObject({ selection: { instanceId: "two", model: "other-strong" } });
  });

  it("takes the model the person chose for the bot before any turn kept one", () => {
    expect(chosenBotModel(pinned, undefined)).toEqual({ instanceId: "one", model: "strong-model", tier: "top" });
    expect(chosenBotModel(pinned, task)).toEqual({ instanceId: "one", model: "strong-model", tier: "top" });
    // a bot with no chosen model has none
    expect(chosenBotModel({ modelSelection: { instanceId: "", model: "" } }, undefined)).toBeUndefined();
    expect(callLineReading({ bot: pinned, task: undefined, text: "fix the login code" })).toMatchObject({ selection: { instanceId: "one", model: "strong-model" }, taskClass: "coding" });
    // nothing of the bot's to read: the line stays with the call's model
    expect(callLineReading({ bot: undefined, task: undefined, text: "fix the login code" })).toBeNull();
  });
});
