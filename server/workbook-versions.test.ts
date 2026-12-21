import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { workbookVersions } from "./workbook-versions.ts";

function budget() {
  const dir = mkdtempSync(join(tmpdir(), "budget-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const open = () => workbookVersions(join(dir, "budget.json"), { thread: "budget" });
  open().create([{ sheet: "Budget", data: [[3, 4, { formula: "=A1*B1" }]] }], human);
  return open;
}

const human = { kind: "human", id: "editor" } as const;
const bot = { kind: "bot", id: "assistant" } as const;
const quantity = { sheet: "Budget", row: 0, column: 0, value: 5 };

it("reopens the same recalculated budget for both editors and keeps prior versions", () => {
  const open = budget();
  const person = open();
  const assistant = open();
  const base = assistant.read();
  expect(base.values[0].data[0]).toEqual([3, 4, 12]);
  expect(person.edit(base.version, human, [quantity]).ok).toBe(true);
  expect(assistant.read().values[0].data[0]).toEqual([5, 4, 20]);
  expect(open().read().values[0].data[0]).toEqual([5, 4, 20]);

  // The bot started at the same revision and changed a different input.
  expect(assistant.edit(base.version, bot, [{ ...quantity, column: 1, value: 6 }]).ok).toBe(true);
  for (const editor of [person, assistant, open()]) {
    const latest = editor.read();
    expect(latest.values[0].data[0]).toEqual([5, 6, 30]);
    expect(latest.author).toEqual(bot);
    expect(editor.read(base.version + 1).author).toEqual(human);
    expect(editor.read(base.version)).toEqual(base);
  }
});

it("returns overlapping cells without committing any part of a stale batch", () => {
  const open = budget();
  const base = open().read().version;
  open().edit(base, bot, [quantity]);
  const conflict = open().edit(base, human, [
    { ...quantity, column: 1, value: 9 },
    { ...quantity, value: 7 },
  ]);
  expect(conflict).toMatchObject({ ok: false, conflicts: [{ sheet: "Budget", row: 0, column: 0 }] });
  expect(open().read().version).toBe(base + 1);
  expect(open().read().values[0].data[0]).toEqual([5, 4, 20]);
});

it("preserves typed dates, text and edited formulas across reads", () => {
  const open = budget();
  const date = new Date("2026-01-01T00:00:00Z");
  open().edit(1, bot, [
    { ...quantity, value: date },
    { ...quantity, column: 1, value: date.toISOString() },
    { ...quantity, column: 2, value: { formula: "=6*7" } },
  ]);
  expect(open().read().values[0].data[0]).toEqual([date, date.toISOString(), 42]);
  expect(() => open().read(3)).toThrow();
  expect(() => open().edit(2, human, [{ ...quantity, row: -1 }])).toThrow();
  expect(open().read().version).toBe(2);
});
