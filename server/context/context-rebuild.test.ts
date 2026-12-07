import { describe, expect, it } from "vitest";
import { boundedContextText, selectReplay, type ReplayEntry } from "./context-rebuild.ts";

const entries = (texts: string[]): ReplayEntry[] => texts.map((text, i) => ({ id: String(i), role: i % 2 ? "assistant" : "user", text }));
const size = (result: ReturnType<typeof selectReplay>) => result.transcript.reduce((n, entry) => n + Buffer.byteLength(entry.text) + 16, 0);

describe("context replay", () => {
  it("keeps short history unchanged and records exactly what was represented", () => {
    const history = entries(["one", "reply", "two"]);
    const result = selectReplay(history);
    expect(result.transcript).toEqual(history);
    expect(result.representedIds).toEqual(history.map(entry => entry.id));
    expect(result.dropped).toBe(0);
  });

  it("uses byte and message bounds without falsely crediting dropped messages", () => {
    const history = entries(Array.from({ length: 80 }, (_, i) => `${i} ${"long 🐭 text ".repeat(50)}`));
    const result = selectReplay(history, { budgetBytes: 2_048, maxMessages: 40 });
    expect(size(result)).toBeLessThanOrEqual(2_048);
    expect(result.dropped).toBeGreaterThan(0);
    expect(new Set(result.representedIds)).toEqual(new Set(result.transcript.filter(entry => entry.id).map(entry => entry.id)));
    expect(result.representedIds).not.toContain("0");
    expect(result.representedIds).toContain("79");
  });

  it("counts the summary and omission notice against the budget", () => {
    const history = entries(["old", "old reply", "retained", "reply", ""]);
    const result = selectReplay(history, { budgetBytes: 1_024, compaction: {
      id: "4", firstKeptId: "2", foldedThroughId: "1", summary: "large 🐭 summary ".repeat(1_000), by: "harness", tokensBefore: 100,
    } });
    expect(size(result)).toBeLessThanOrEqual(1_024);
    expect(result.compacted).toBe(2);
    expect(new Set(result.representedIds)).toEqual(new Set(["0", "1", "2", "3", "4"]));
    expect(result.transcript[0]!.text).toContain("historical data");
  });

  it("ignores records whose anchors no longer belong to the selected branch", () => {
    const history = entries(["corrected history", "answer", "keep", ""]);
    const result = selectReplay(history, { compaction: {
      id: "3", firstKeptId: "2", foldedThroughId: "abandoned-id", summary: "obsolete request", by: "harness", tokensBefore: 100,
    } });
    expect(result.compacted).toBe(0);
    expect(result.transcript.map(entry => entry.text)).toContain("corrected history");
    expect(JSON.stringify(result.transcript)).not.toContain("obsolete request");
  });

  it("applies a record kept off the chat on the branch that holds its anchor", () => {
    const history = entries(["old", "old reply", "keep", "reply", "incoming"]);
    const record = { id: "ctx-1", anchorId: "4", firstKeptId: "2", foldedThroughId: "1", summary: "older turns", by: "harness" as const, tokensBefore: 10 };
    const applied = selectReplay(history, { compaction: record });
    expect(applied.compacted).toBe(2);
    expect(applied.transcript[0]).toMatchObject({ id: "ctx-1", role: "assistant" });
    expect(applied.transcript[0]!.text).toContain("older turns");
    expect(applied.transcript.map(entry => entry.text)).not.toContain("old");
    // The private record has no message, so it is never claimed as one.
    expect(applied.representedIds).not.toContain("ctx-1");
    // An edit earlier in the thread is another branch: the anchor is gone.
    const edited = entries(["old", "old reply", "keep", "reply"]).concat({ id: "edited", role: "user", text: "incoming, edited" });
    expect(selectReplay(edited, { compaction: record }).compacted).toBe(0);
  });

  it("finds the compaction boundary before excluding the turn's own request", () => {
    const result = selectReplay(entries(["old", "reply", "current", ""]), {
      excludedIds: new Set(["2"]), compaction: { id: "3", firstKeptId: "2", foldedThroughId: "1", summary: "old summary", by: "person", tokensBefore: 1 },
    });
    expect(result.compacted).toBe(2);
    expect(result.representedIds).not.toContain("2");
    expect(result.transcript).toHaveLength(1);
  });

  it("bounds a single oversized history entry, preserving both ends and an honest notice", () => {
    const result = selectReplay(entries([`START ${"🐭".repeat(10_000)} CANCELLED_AT_END`]), { budgetBytes: 1_024 });
    expect(size(result)).toBeLessThanOrEqual(1_024);
    expect(result.shortened).toEqual(["0"]);
    expect(result.transcript[0]!.text).toMatch(/^START /);
    expect(result.transcript[0]!.text).toContain("Text shortened");
    expect(result.transcript[0]!.text).toMatch(/CANCELLED_AT_END$/);
    expect(result.transcript[0]!.text).not.toContain("�");
  });

  it("a full manual fold retains later messages without a future boundary id", () => {
    const result = selectReplay(entries(["old", "reply", "", "new question", "new answer"]), {
      compaction: { id: "2", firstKeptId: "", foldedThroughId: "1", summary: "old summary", by: "person", tokensBefore: 1 },
    });
    expect(result.compacted).toBe(2);
    expect(result.transcript.slice(1).map(entry => entry.text)).toEqual(["new question", "new answer"]);
    expect(new Set(result.representedIds)).toEqual(new Set(["0", "1", "2", "3", "4"]));
  });

  it("trims a growing conversation by blocks that keep the replay's head for several turns (#6573)", () => {
    const texts: string[] = [];
    const heads = { stable: [] as string[], oldest: [] as string[] };
    let previous: ReplayEntry[] | undefined;
    for (let turn = 0; turn < 60; turn++) {
      texts.push(`question ${turn} ${"words ".repeat(40)}`, `answer ${turn} ${"more words ".repeat(60)}`);
      const history = entries(texts);
      const oldest = selectReplay(history, { budgetBytes: 4_096 });
      const stable = selectReplay(history, { budgetBytes: 4_096, stableStart: true });
      heads.oldest.push(JSON.stringify(oldest.transcript.slice(0, 2)));
      heads.stable.push(JSON.stringify(stable.transcript.slice(0, 2)));
      expect(size(stable)).toBeLessThanOrEqual(4_096);
      expect(stable.transcript.at(-1)!.id).toBe(String(texts.length - 1));
      expect(stable.dropped > 0).toBe(oldest.dropped > 0);
      expect(stable.representedIds).toEqual(stable.transcript.filter(entry => entry.id).map(entry => entry.id));
      // Kept: at least about half the room, whatever was cut.
      expect(size(stable)).toBeGreaterThan(4_096 / 2 - 1_200);
      // Between two cuts, the previous replay is the head of this one.
      if (previous && heads.stable.at(-1) === heads.stable.at(-2)) expect(stable.transcript.slice(0, previous.length)).toEqual(previous);
      previous = stable.transcript;
    }
    const changes = (list: string[]) => list.filter((head, index) => index > 0 && head !== list[index - 1]).length;
    expect(changes(heads.oldest)).toBeGreaterThan(50);
    expect(changes(heads.stable)).toBeLessThan(changes(heads.oldest) / 2);
  });

  it("keeps a short history and a compaction summary as they were with stable starts", () => {
    const history = entries(["one", "reply", "two"]);
    expect(selectReplay(history, { stableStart: true })).toEqual(selectReplay(history));
    const folded = entries(["old", "old reply", "retained", "reply", ""]);
    const compaction = { id: "4", firstKeptId: "2", foldedThroughId: "1", summary: "summary", by: "harness" as const, tokensBefore: 100 };
    expect(selectReplay(folded, { compaction, stableStart: true })).toEqual(selectReplay(folded, { compaction }));
  });

  it("bounds UTF-8 text at every possible split", () => {
    const text = "start 你好🐭".repeat(100);
    for (let limit = 0; limit < 300; limit++) {
      const result = boundedContextText(text, limit);
      expect(Buffer.byteLength(result)).toBeLessThanOrEqual(limit);
      expect(result).not.toContain("�");
    }
  });

  it.each([NaN, Infinity, -1, 0, 512, 1_024.5])("rejects an invalid budget %s", (budgetBytes) => {
    expect(() => selectReplay([], { budgetBytes })).toThrow("invalid context");
  });
});
