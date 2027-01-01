// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { applyDepartmentPlans, watchDepartmentLayout } from "./department-plans";
import { loadSectionOrder, saveSectionOrder, loadCollapsedSections, saveCollapsedSections } from "./sidebar-preferences";
import type { DepartmentLayoutReport } from "../../shared/team-setup";
import { readSectionParents, writeSectionParents } from "./section-tree";

afterEach(() => localStorage.clear());

const plan = { revision: "first", renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Studio", "Design"] };
const undo = { revision: "second", undoDepartments: true, restoreTeams: ["Empty"], renameTeams: [{ from: "Studio", to: "Work" }], deleteEmptyTeams: [], sectionOrder: ["Work", "Empty", "Design"] };
const applied = { at: 1, plan, sections: [...plan.sectionOrder, "Root"] };
const undone = { at: 2, plan: undo, sections: [...undo.sectionOrder, "Root"] };
const before = { parents: { Work: "Root", Empty: "Work", Design: "Empty" } };
const order = ["section:Design", "builtin:bots", "section:Work", "section:Empty", "section:Root"];
function layout() {
  writeSectionParents(before);
  saveCollapsedSections(["section:Work", "section:Empty"]);
  saveSectionOrder(order);
}

it("keeps renamed children and promotes grandchildren, then restores the tree", () => {
  layout();
  applyDepartmentPlans([applied]);
  expect(loadCollapsedSections()).toEqual(["section:Studio"]);
  expect(readSectionParents().parents).toEqual({ Studio: "Root", Design: "Studio" });
  applyDepartmentPlans([applied, undone]);
  expect(readSectionParents()).toEqual(before);
  expect(loadCollapsedSections()).toEqual(["section:Work", "section:Empty"]);
});

it("restores the device order when two windows receive both frames", () => {
  const custom = ["section:Design", "builtin:bots", "section:Work"];
  saveSectionOrder(custom);
  const reorder = { revision: "first", renameTeams: [], deleteEmptyTeams: [], sectionOrder: ["Work", "Design"] };
  const first = { at: 1, plan: reorder, sections: reorder.sectionOrder };
  for (let i = 0; i < 2; i++) applyDepartmentPlans([first]);
  expect(loadSectionOrder()).toEqual(["section:Work", "builtin:bots", "section:Design"]);
  const second = { at: 2, plan: { ...reorder, revision: "second", undoDepartments: true }, sections: reorder.sectionOrder };
  for (let i = 0; i < 2; i++) applyDepartmentPlans([first, second]);
  expect(loadSectionOrder()).toEqual(custom);
});

it("leaves a device closed during a plan and its undo exactly as it was", () => {
  layout();
  applyDepartmentPlans([applied, undone]);
  expect(readSectionParents()).toEqual(before);
  expect(loadCollapsedSections()).toEqual(["section:Work", "section:Empty"]);
  expect(loadSectionOrder()).toEqual(order);
});

it("replays every plan a closed device missed, once and in order", () => {
  layout();
  const later = { at: 3, plan: { revision: "third", renameTeams: [{ from: "Studio", to: "Atelier" }], deleteEmptyTeams: [], sectionOrder: [] }, sections: ["Atelier", "Design", "Root"] };
  applyDepartmentPlans([applied, later]);
  expect(readSectionParents().parents).toEqual({ Atelier: "Root", Design: "Atelier" });
  expect(loadCollapsedSections()).toEqual(["section:Atelier"]);
  saveCollapsedSections([]);
  // Another window still holds the snapshot from before the second plan.
  applyDepartmentPlans([applied]);
  applyDepartmentPlans([applied, later]);
  expect(loadCollapsedSections()).toEqual([]);
});

const handEdits: Array<[string, () => void]> = [
  ["nesting", () => writeSectionParents({ parents: { ...readSectionParents().parents, Root: "Design" } })],
  ["reordering", () => saveSectionOrder([...loadSectionOrder()].reverse())],
];

it.each(handEdits)("says %s by hand after a plan, and keeps it if an undo still arrives", async (_name, edit) => {
  layout();
  const reports: DepartmentLayoutReport[] = [];
  const stop = watchDepartmentLayout(async report => { reports.push(report); });
  applyDepartmentPlans([applied]);
  await new Promise(resolve => setTimeout(resolve));
  expect(reports).toEqual([]);
  edit();
  const tree = readSectionParents().parents;
  const mine = loadSectionOrder();
  await vi.waitFor(() => expect(reports).toMatchObject([{ at: 1, edited: true }]));
  // Applied from elsewhere before the server heard it: only the names follow.
  applyDepartmentPlans([applied, undone]);
  const renamed = (name: string) => name === "Studio" ? "Work" : name;
  expect(readSectionParents().parents).toEqual(Object.fromEntries(Object.entries(tree).map(([a, b]) => [renamed(a), renamed(b)])));
  expect(loadSectionOrder()).toEqual(mine.map(key => key === "section:Studio" ? "section:Work" : key));
  stop();
});

it("takes the report back when the person puts the departments back", async () => {
  layout();
  applyDepartmentPlans([applied]);
  const send = vi.fn(async (_report: DepartmentLayoutReport) => {});
  const stop = watchDepartmentLayout(send);
  const was = loadSectionOrder();
  saveSectionOrder([...was].reverse());
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  saveSectionOrder(was);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]![0]).toEqual({ ...send.mock.calls[0]![0], edited: false });
  stop();
});

it("does not call folding a change, and an undo keeps what is folded", async () => {
  layout();
  applyDepartmentPlans([applied]);
  const send = vi.fn(async () => {});
  const stop = watchDepartmentLayout(send);
  saveCollapsedSections(["section:Design"]);
  await new Promise(resolve => setTimeout(resolve));
  expect(send).not.toHaveBeenCalled();
  applyDepartmentPlans([applied, undone]);
  expect(readSectionParents()).toEqual(before);
  expect(loadSectionOrder()).toEqual(order);
  // Design as folded by hand, Work as unfolded, Empty as it was when removed.
  expect(loadCollapsedSections()).toEqual(["section:Design", "section:Empty"]);
  stop();
});

it("compares a reopened device with its own layout after the plans it missed", async () => {
  layout();
  const send = vi.fn(async () => {});
  applyDepartmentPlans([applied]);
  let stop = watchDepartmentLayout(send);
  await new Promise(resolve => setTimeout(resolve));
  expect(send).not.toHaveBeenCalled();
  stop();
  // Changed while the server was unreachable, then opened again.
  saveSectionOrder([...loadSectionOrder()].reverse());
  stop = watchDepartmentLayout(send);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ at: 1, edited: true })));
  stop();
});

it("takes the departments as they are when the server dropped plans it missed", () => {
  layout();
  // "Work" was renamed twice; only the second rename is still listed.
  const kept = { at: 9, previous: 8, sections: ["Atelier", "Design", "Root"],
    plan: { revision: "x", renameTeams: [{ from: "Studio", to: "Atelier" }], deleteEmptyTeams: [], sectionOrder: [] } };
  applyDepartmentPlans([kept]);
  expect(loadSectionOrder()).toEqual(["section:Atelier", "builtin:bots", "section:Design", "section:Root"]);
  expect(readSectionParents().parents).toEqual({});
  expect(loadCollapsedSections()).toEqual([]);
  // A device that applied the plan just before has no gap.
  localStorage.clear();
  writeSectionParents({ parents: { Design: "Studio" } });
  localStorage.setItem("sagax.departmentOrderUndo.v1", JSON.stringify({ at: 8 }));
  applyDepartmentPlans([kept]);
  expect(readSectionParents().parents).toEqual({ Design: "Atelier" });
});

it("discards obsolete parent names when the first of 21 missed plans has expired", () => {
  layout();
  const history = Array.from({ length: 21 }, (_, i) => ({
    at: i + 1, previous: i, sections: ["Studio", "Design", "Root"],
    plan: i ? { ...plan, renameTeams: [], deleteEmptyTeams: [] } : plan,
  }));
  applyDepartmentPlans(history.slice(-20));
  expect(readSectionParents().parents).toEqual({});
  expect(loadSectionOrder()).toEqual(["section:Studio", "builtin:bots", "section:Design", "section:Root"]);
  expect(loadCollapsedSections()).toEqual([]);
});
