import { describe, expect, it } from "vitest";

import {
  cleanSummaryModel,
  compactionLine,
  compactionWriter,
  followUpCarrier,
  followUpOnBotPrompt,
  smallTaskModel,
  summaryChoiceOnList,
  visibleSummaryRows,
  type SummaryListRow,
} from "./summary-choice";

const rows: SummaryListRow[] = [
  { instanceId: "cloud", model: "demo-chat", local: false, list: "providers" },
  { instanceId: "desk", model: "nimbus-local", local: true, list: "providers" },
  { instanceId: "cloud", model: "demo-brief", local: false, list: "providers" },
];

describe("the summary model on the one provider list", () => {
  it("puts local models first and refuses a second picker or a choice off the list", () => {
    expect(visibleSummaryRows(rows).map((row) => row.model)).toEqual(["nimbus-local", "demo-chat", "demo-brief"]);
    expect(summaryChoiceOnList(rows, { instanceId: "desk", model: "nimbus-local" })).toEqual({
      choice: { instanceId: "desk", model: "nimbus-local" },
      refused: null,
    });
    expect(summaryChoiceOnList(rows, { instanceId: "cloud", model: "not-on-the-list" }).refused).toBe("off-list");
    expect(summaryChoiceOnList(rows, { instanceId: "cloud", model: "not-on-the-list" }).choice).toBeNull();
    const second = [...rows, { instanceId: "other", model: "side", local: false, list: "modes" }];
    expect(summaryChoiceOnList(second, { instanceId: "desk", model: "nimbus-local" })).toEqual({ choice: null, refused: "second-picker" });
    expect(cleanSummaryModel({ instanceId: " desk ", model: " nimbus-local " })).toEqual({ instanceId: "desk", model: "nimbus-local" });
    expect(cleanSummaryModel({ instanceId: "", model: "nimbus-local" })).toBeNull();
    expect(cleanSummaryModel("nimbus-local")).toBeNull();
  });
});

describe("titles and follow-up suggestions reuse the summary model", () => {
  const bot = { instanceId: "cloud", model: "demo-chat" };

  it("stays on the bot's own model until a summary model is chosen", () => {
    expect(smallTaskModel(null, bot)).toEqual({ ...bot, source: "bot" });
    expect(followUpCarrier(null, true)).toBe("bot");
    expect(followUpOnBotPrompt(null, true)).toBe(true);
    expect(smallTaskModel({ instanceId: "desk", model: "nimbus-local" }, bot)).toEqual({
      instanceId: "desk",
      model: "nimbus-local",
      source: "summary",
    });
    expect(followUpCarrier({ instanceId: "desk", model: "nimbus-local" }, true)).toBe("summary");
    expect(followUpOnBotPrompt({ instanceId: "desk", model: "nimbus-local" }, true)).toBe(false);
    expect(followUpCarrier({ instanceId: "desk", model: "nimbus-local" }, false)).toBe("off");
  });
});

describe("the idle summary switch", () => {
  const summary = { instanceId: "desk", model: "nimbus-local" };
  const bot = { instanceId: "cloud", model: "demo-chat", explicit: false };
  const note = "After a long pause, the summary uses the model chosen for summaries.";

  it("uses the summary model after a long pause, and an explicit bot choice wins", () => {
    expect(compactionWriter({ idle: true, summary, bot })).toEqual({
      writer: { instanceId: "desk", model: "nimbus-local", source: "summary" },
      note,
    });
    expect(compactionWriter({ idle: true, summary, bot: { ...bot, explicit: true } })).toEqual({ writer: null, note: null });
    expect(compactionWriter({ idle: true, summary: null, bot })).toEqual({ writer: null, note: null });
    expect(compactionWriter({ idle: false, summary, bot: { ...bot, explicit: true } }).writer).toEqual({
      instanceId: "desk",
      model: "nimbus-local",
      source: "summary",
    });
    expect(compactionWriter({ idle: false, summary, bot: { ...bot, explicit: true } }).note).toBeNull();
    const line = "engine session not resumed (thread quiet for hours); new session from the summary";
    expect(compactionLine(line, note)).toBe(`${line} ${note}`);
    expect(compactionLine(compactionLine(line, note), note)).toBe(`${line} ${note}`);
    expect(compactionLine(line, null)).toBe(line);
  });
});
