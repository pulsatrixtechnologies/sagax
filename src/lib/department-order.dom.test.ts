// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { applyDepartmentPlans, loadSectionOrder, saveSectionOrder, loadCollapsedSections, saveCollapsedSections } from "./sidebar-preferences";
import { readSectionParents, writeSectionParents } from "./section-tree";

afterEach(() => localStorage.clear());

const plan = { revision: "first", renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Studio", "Design"] };
const undo = { revision: "second", undoDepartments: true, renameTeams: [{ from: "Studio", to: "Work" }], deleteEmptyTeams: [], sectionOrder: ["Work", "Empty", "Design"] };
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
