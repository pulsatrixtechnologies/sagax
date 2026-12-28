import { join } from "node:path";
import { rmSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { DATA_DIR } from "../config.ts";
import { Store } from "../store.ts";
import { TeamComputers } from "../computer/team-computers.ts";
import { readSectionContext, writeSectionContext } from "../rooms/section-context.ts";
import { createUserPreferenceStore } from "../people/user-preferences.ts";
import { PERSONAL_SECTIONS_KEY } from "../../shared/personal-sections.ts";
import { SIDEBAR_SECTION_ORDER_KEY } from "../../shared/user-preferences.ts";
import { createDepartmentAdapter } from "./department-adapter.ts";
import { projectDepartments, revision } from "./department-plan.ts";

const selection = () => ({ instanceId: "fixture", model: "small" });
const plan = { renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Design", "Studio"], revision: "" };
const fail = (message: string): never => { throw new Error(message); };
const computers = () => new TeamComputers(join(DATA_DIR, "team-computers.json"), "5c57ceec-f5aa-4d79-a9c7-0e1f93875e70");
beforeEach(() => { rmSync(DATA_DIR, { recursive: true, force: true }); });

it("restores briefs, grants, room membership and order after a restart", () => {
  const store = new Store(selection);
  const chief = store.createBot({ section: "Work" });
  store.setPrimaryBot(chief.id);
  const room = store.createGroup("Room", [chief.id], false, "Work");
  writeSectionContext("Empty", "Keep this brief");
  store.createBot({ section: "Design" });
  store.patchBot(chief.id, { managedSections: ["Empty"] });
  const before = store.soloDepartments(computers());
  const next = projectDepartments(before, plan, fail);
  store.saveSoloDepartments(next, plan.renameTeams, computers());
  const reopened = new Store(selection);
  expect(reopened.sections).toEqual(["Design", "Studio"]);
  expect(reopened.group(room.id)?.section).toBe("Studio");
  expect(revision(reopened.soloDepartments(computers()))).toBe(revision(next));
  reopened.saveSoloDepartments(before, [{ from: "Studio", to: "Work" }], computers());
  expect(reopened.bot(chief.id)?.managedSections).toEqual(["Empty"]);
  expect(readSectionContext("Empty")?.text).toBe("Keep this brief");
  expect(reopened.soloDepartments(computers())).toEqual(before);
});

it("keeps the other person's same-named folders and automatic slots intact", () => {
  const owner = "pr_00000000-0000-4000-8000-000000000001";
  const other = "pr_00000000-0000-4000-8000-000000000002";
  const preferences = createUserPreferenceStore(DATA_DIR);
  const store = new Store(selection);
  const chief = store.createBot({ ownerUserId: owner });
  const prefs = { [PERSONAL_SECTIONS_KEY]: JSON.stringify({ sections: ["Work", "Empty", "Design"].map(name => ({ name, items: [] })) }),
    [SIDEBAR_SECTION_ORDER_KEY]: JSON.stringify(["section:Work", "builtin:bots", "section:Empty", "section:Design"]) };
  for (const id of [owner, other]) preferences.merge(id, prefs, []);
  const adapter = createDepartmentAdapter({ preferences, store, computers: computers(), owner: () => owner, teams: () => [], settled: vi.fn() });
  const before = adapter.read(chief);
  const next = projectDepartments(before, plan, fail);
  adapter.write(chief, next, plan.renameTeams);
  expect(adapter.read(chief)).toEqual(next);
  expect(next.order).toEqual(["section:Design", "builtin:bots", "section:Studio"]);
  expect(preferences.get(other).preferences).toMatchObject(prefs);
  adapter.write(chief, before, []);
  expect(preferences.get(owner).preferences).toMatchObject(prefs);
  preferences.merge(owner, { [SIDEBAR_SECTION_ORDER_KEY]: "invalid" }, []);
  expect(adapter.read(chief).order).toEqual([]);
});
