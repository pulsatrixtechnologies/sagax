// An organization client that was closed during a department plan (#11180).
import { rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { TeamComputers } from "../../server/computer/team-computers.ts";
import { DATA_DIR } from "../../server/config.ts";
import { createUserPreferenceStore } from "../../server/people/user-preferences.ts";
import { Store } from "../../server/store.ts";
import { createDepartmentAdapter } from "../../server/team/department-adapter.ts";
import { projectDepartments } from "../../server/team/department-plan.ts";
import { PERSONAL_SECTIONS_KEY } from "../../shared/personal-sections";
import { SIDEBAR_COLLAPSED_SECTIONS_KEY, SIDEBAR_SECTION_ORDER_KEY } from "../../shared/user-preferences";
import { startPreferenceSync } from "./user-preferences-sync";

const plan = { renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Design", "Studio"], revision: "" };
const fail = (message: string): never => { throw new Error(message); };
beforeEach(() => { rmSync(DATA_DIR, { recursive: true, force: true }); });

it("gives an organization client that was closed the plan's layout, and its undo", async () => {
  const owner = "pr_00000000-0000-4000-8000-000000000001";
  const preferences = createUserPreferenceStore(DATA_DIR);
  const store = new Store(() => ({ instanceId: "fixture", model: "small" }));
  const chief = store.createBot({ ownerUserId: owner });
  const prefs = {
    [SIDEBAR_COLLAPSED_SECTIONS_KEY]: JSON.stringify(["section:Work"]),
    "sagax.sectionParents.v1": JSON.stringify({ parents: { Design: "Work" } }),
    [PERSONAL_SECTIONS_KEY]: JSON.stringify({ sections: ["Work", "Empty", "Design"].map(name => ({ name, items: [] })) }),
    [SIDEBAR_SECTION_ORDER_KEY]: JSON.stringify(["section:Work", "section:Empty", "section:Design"]) };
  preferences.merge(owner, prefs, []);
  const device = new Map(Object.entries(prefs));
  const storage = { getItem: (key: string) => device.get(key) ?? null, setItem: (key: string, value: string) => { device.set(key, value); }, removeItem: (key: string) => { device.delete(key); } };
  const reopen = () => startPreferenceSync({ storage, setInterval: () => 0, fetch: (async () => Response.json(preferences.get(owner))) as typeof fetch });
  const adapter = createDepartmentAdapter({ preferences, store, computers: new TeamComputers(join(DATA_DIR, "team-computers.json"), "5c57ceec-f5aa-4d79-a9c7-0e1f93875e70"), owner: () => owner, teams: () => [], settled: vi.fn() });
  const before = adapter.read(chief);
  adapter.write(chief, projectDepartments(before, plan, fail), plan.renameTeams);
  await reopen();
  expect(JSON.parse(device.get("sagax.sectionParents.v1")!)).toEqual({ parents: { Design: "Studio" } });
  expect(JSON.parse(device.get(SIDEBAR_COLLAPSED_SECTIONS_KEY)!)).toEqual(["section:Studio"]);
  adapter.write(chief, before, []);
  await reopen();
  expect(Object.fromEntries(device)).toMatchObject(prefs);
});
