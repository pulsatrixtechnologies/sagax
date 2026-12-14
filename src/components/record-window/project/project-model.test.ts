import { describe, expect, it, vi } from "vitest";
import { projectConsole } from "@/lib/record-project-fixtures";
import { readProjectRows } from "./project-detail";
import { parseProjectBudget, parseProjectPhases, parseProjectSchedule, parseProjectTickets, projectTree } from "./project-model";

const now = Date.parse("2026-12-04T15:00:00Z");
const { sections } = projectConsole("en", now);

describe("project detail", () => {
  it("keeps the source figures and billing method", () => {
    const budget = parseProjectBudget(sections.view);
    expect(budget).toMatchObject({ progress: "52%", share: 52, billing: "Fixed fee" });
    expect(budget?.hours.map(({ value }) => value)).toEqual(["60 h", "31 h", "29 h"]);
    expect(budget?.money.map(({ value }) => value)).toEqual(["$2,408.32", "$1,250.24", "$4,250.00", "$2,440.16"]);
    expect(parseProjectBudget({ view: { money: [{ label: "Actual cost", value: "0.00" }], share: 102.5 } }))
      .toMatchObject({ money: [{ value: "0.00" }], share: 100 });
  });

  it("keeps phase order, nested phases, ungrouped tickets and task completion", () => {
    const phases = parseProjectPhases(sections.phases);
    const tickets = parseProjectTickets(sections.tickets);
    const other = { ...tickets[0]!, id: "42", phase: "missing" };
    const tree = projectTree(phases, [...tickets, other]);
    expect(tree.roots.map(({ phase }) => phase.id)).toEqual(["10", "12"]);
    expect(tree.roots[0]?.children[0]?.phase.id).toBe("11");
    expect(tree.grouped.get("10")?.[0]).toMatchObject({ assigned: ["Ada River", "Robin Vale"], tasks: [{ done: true }, { done: false }] });
    expect(tree.grouped.get(undefined)).toEqual([other]);
    expect(projectTree(phases.map((phase) => ({ ...phase, parent: phase.id })), []).roots).toHaveLength(3);
  });

  it("caps tasks and retains the number omitted", () => {
    const row = sections.tickets.lines[0]!;
    const tasks = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: "Verify access", done: false }));
    const [ticket] = parseProjectTickets({ lines: [{ ...row, tasks, tasks_total: 40 }] });
    expect(ticket?.tasks).toHaveLength(25);
    expect(ticket?.tasksOmitted).toBe(15);
  });

  it("paginates in order and caps the project list", async () => {
    const read = vi.fn(async (page: number) => ({
      lines: Array.from({ length: 50 }, (_, i) => ({ ...sections.phases.lines[0]!, id: String(i + 50 * (page - 1)) })),
      total: 163, next: page + 1,
    }));
    const result = await readProjectRows(read, parseProjectPhases);
    expect(read.mock.calls).toEqual([[1], [2]]);
    expect(result.rows.map(({ id }) => Number(id))).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(result).toMatchObject({ omitted: 63, truncated: false });
  });

  it("rejects stale cursors and invalid schedules", async () => {
    await expect(readProjectRows(async () => ({ lines: [], next: 1 }), parseProjectPhases)).rejects.toThrow("Invalid project page");
    expect(parseProjectSchedule({ lines: [{ id: "1", start: "soon" }, ...sections.schedule.lines] }))
      .toMatchObject([{ id: "5", who: "Ada River" }, { id: "6", who: "Robin Vale" }]);
  });

  it("omits opaque identifiers used as names", () => {
    expect(parseProjectPhases({ lines: [{ id: "12", name: "a3b1c908-4b26-4a3e-95f0-48ad96b4a849" }] })).toEqual([]);
  });
});
