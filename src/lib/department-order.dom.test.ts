// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { applyDepartmentOrder, loadSectionOrder, saveSectionOrder, loadCollapsedSections, saveCollapsedSections } from "./sidebar-preferences";
import { readSectionParents, writeSectionParents } from "./section-tree";

afterEach(() => localStorage.clear());

const plan = { revision: "first", renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Studio", "Design"] };
const undo = { revision: "second", undoDepartments: true, renameTeams: [{ from: "Studio", to: "Work" }], deleteEmptyTeams: [], sectionOrder: ["Work", "Empty", "Design"] };

it("keeps renamed children and promotes grandchildren, then restores the tree", () => {
  const before = { parents: { Work: "Root", Empty: "Work", Design: "Empty" } };
  writeSectionParents(before);
  saveCollapsedSections(["section:Work", "section:Empty"]);
  applyDepartmentOrder(plan, [...plan.sectionOrder, "Root"]);
  expect(loadCollapsedSections()).toEqual(["section:Studio"]);
  expect(readSectionParents().parents).toEqual({ Studio: "Root", Design: "Studio" });
  applyDepartmentOrder(undo, [...undo.sectionOrder, "Root"]);
  expect(readSectionParents()).toEqual(before);
  expect(loadCollapsedSections()).toEqual(["section:Work", "section:Empty"]);
});

it("restores the device order when two windows receive both frames", () => {
  const before = ["section:Design", "builtin:bots", "section:Work"];
  saveSectionOrder(before);
  const reorder = { revision: "first", renameTeams: [], deleteEmptyTeams: [], sectionOrder: ["Work", "Design"] };
  for (let i = 0; i < 2; i++) applyDepartmentOrder(reorder, reorder.sectionOrder);
  expect(loadSectionOrder()).toEqual(["section:Work", "builtin:bots", "section:Design"]);
  for (let i = 0; i < 2; i++) applyDepartmentOrder({ ...reorder, revision: "second", undoDepartments: true }, reorder.sectionOrder);
  expect(loadSectionOrder()).toEqual(before);
});
