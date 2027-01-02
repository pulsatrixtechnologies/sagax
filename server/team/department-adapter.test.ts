import { SectionChannels } from "../rooms/section-channels.ts";
import { join } from "node:path";
import en from "../../src/locales/en.json" with { type: "json" };
import { rmSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { RemoteHostTeams } from "../remote-support/remote-host-teams.ts";
import { renamePublishedTeam, readPublishedTeam, writePublishedTeam } from "../pages/published-teams.ts";
import { DATA_DIR } from "../config.ts";
import { Store } from "../store.ts";
import { TeamComputers } from "../computer/team-computers.ts";
import { readSectionContext, writeSectionContext } from "../rooms/section-context.ts";
import { createUserPreferenceStore } from "../people/user-preferences.ts";
import { PERSONAL_SECTIONS_KEY } from "../../shared/personal-sections.ts";
import { SIDEBAR_COLLAPSED_SECTIONS_KEY, SIDEBAR_SECTION_ORDER_KEY } from "../../shared/user-preferences.ts";
import { departmentLayoutEdited, readDepartmentPlans, recordDepartmentPlan, reportDepartmentLayout } from "../rooms/section-context.ts";
import { createDepartmentAdapter, setupTeamNames } from "./department-adapter.ts";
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
  const published = { packageId: "demo", lastRelease: "1.0.0", keys: { bots: {}, rooms: {}, routines: {} } };
  writePublishedTeam("Empty", published);
  writePublishedTeam("Work", { ...published, packageId: "work" });
  const before = store.soloDepartments(computers());
  const next = projectDepartments(before, plan, fail);
  store.saveSoloDepartments(next, plan.renameTeams, computers());
  const reopened = new Store(selection);
  expect(readPublishedTeam("Empty")).toBeNull();
  expect(readPublishedTeam("Studio")?.packageId).toBe("work");
  expect(reopened.sections).toEqual(["Design", "Studio"]);
  expect(reopened.group(room.id)?.section).toBe("Studio");
  expect(revision(reopened.soloDepartments(computers()))).toBe(revision(next));
  reopened.saveSoloDepartments(before, [{ from: "Studio", to: "Work" }], computers());
  expect(readPublishedTeam("Empty")).toEqual(published);
  expect(readPublishedTeam("Work")?.packageId).toBe("work");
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
  const prefs = {
    [SIDEBAR_COLLAPSED_SECTIONS_KEY]: JSON.stringify(["section:Work", "section:Empty"]),
    "sagax.sectionParents.v1": JSON.stringify({ parents: { Empty: "Work", Design: "Empty" } }),
    [PERSONAL_SECTIONS_KEY]: JSON.stringify({ sections: ["Work", "Empty", "Design"].map(name => ({ name, items: [] })) }),
    [SIDEBAR_SECTION_ORDER_KEY]: JSON.stringify(["section:Work", "builtin:bots", "section:Empty", "section:Design"]) };
  for (const id of [owner, other]) preferences.merge(id, prefs, []);
  const adapter = createDepartmentAdapter({ preferences, store, computers: computers(), owner: () => owner, teams: () => [], settled: vi.fn() });
  const before = adapter.read(chief);
  const next = projectDepartments(before, plan, fail);
  adapter.write(chief, next, plan.renameTeams);
  expect(adapter.read(chief)).toEqual(next);
  expect(revision(adapter.read(chief))).toBe(revision(next));
  expect(JSON.parse(preferences.get(owner).preferences["sagax.sectionParents.v1"]!)).toEqual({ parents: { Design: "Studio" } });
  expect(next.collapsed).toEqual(["section:Studio"]);
  expect(next.order).toEqual(["section:Design", "builtin:bots", "section:Studio"]);
  expect(preferences.get(other).preferences).toMatchObject(prefs);
  adapter.write(chief, before, []);
  expect(preferences.get(owner).preferences).toMatchObject(prefs);
  preferences.merge(owner, { [SIDEBAR_SECTION_ORDER_KEY]: "invalid" }, []);
  expect(adapter.read(chief).order).toEqual([]);
});

it("keeps solo plans in order for clients that were closed, across a restart and a later edit", () => {
  const store = new Store(selection);
  store.createBot({ section: "Work" });
  recordDepartmentPlan({ ...plan, revision: "one" }, 5);
  recordDepartmentPlan({ ...plan, revision: "two", undoDepartments: true }, 5);
  writeSectionContext("Work", "A later edit of the same file");
  expect(readDepartmentPlans().map(entry => [entry.at, entry.plan.revision])).toEqual([[5, "one"], [6, "two"]]);
  expect(readDepartmentPlans()[0].sections).toEqual(["Work"]);
  for (let i = 0; i < 30; i++) recordDepartmentPlan({ ...plan, revision: String(i) }, 5);
  expect(readDepartmentPlans()).toHaveLength(20);
  expect(readDepartmentPlans().at(-1)?.plan.revision).toBe("29");
  // The oldest one kept says another came before it.
  expect(readDepartmentPlans()[0].previous).toBe(readDepartmentPlans()[0].at - 1);
});

it("treats a folder that holds only deleted bots and rooms as empty", () => {
  const owner = "pr_00000000-0000-4000-8000-000000000001";
  const preferences = createUserPreferenceStore(DATA_DIR);
  const store = new Store(selection);
  const chief = store.createBot({ ownerUserId: owner });
  preferences.merge(owner, { [PERSONAL_SECTIONS_KEY]: JSON.stringify({ sections: [
    { name: "Gone", items: ["bot:deleted", "group:deleted"] }, { name: "Live", items: ["bot:" + chief.id, "bot:deleted-too"] }] }) }, []);
  const adapter = createDepartmentAdapter({ preferences, store, computers: computers(), owner: () => owner, teams: () => [], settled: vi.fn() });
  expect(adapter.read(chief).rows).toEqual([{ name: "Gone", items: [] }, { name: "Live", items: ["bot:" + chief.id] }]);
});

it("can still undo a department plan after another team plan", () => {
  const store = new Store(selection);
  const chief = store.createBot({ section: "Work" });
  store.setPrimaryBot(chief.id);
  const request = (requestId: string, extra: object = {}) => ({ version: 1 as const, requestId, botId: chief.id, threadId: chief.threadId,
    reason: "Setup", createdAt: 1, requesterRevision: "", operations: [], newTeams: [], ...extra });
  const undo = { before: store.soloDepartments(computers()), revision: "after", owner: "", renames: [] };
  store.applyTeamSetup(request("departments", { departments: plan }), undo);
  store.applyTeamSetup(request("models"));
  expect(store.bot(chief.id)?.lastTeamSetupReceipt).toMatchObject({ requestId: "models", undo: { revision: "after" } });
  store.applyTeamSetup(request("undo", { departments: { ...plan, undoDepartments: true } }));
  expect(store.bot(chief.id)?.lastTeamSetupReceipt?.undo).toBeUndefined();
});

it("reads a solo device's hand changes as changed departments, until each device puts them back", () => {
  const store = new Store(selection);
  const chief = store.createBot({ section: "Work" });
  const adapter = createDepartmentAdapter({ store, computers: computers(), owner: () => "", teams: () => [], settled: vi.fn() });
  recordDepartmentPlan(plan, 5);
  const left = revision(adapter.read(chief));
  reportDepartmentLayout({ at: 4, device: "late", edited: true });
  expect(revision(adapter.read(chief))).toBe(left);
  reportDepartmentLayout({ at: 5, device: "one", edited: true });
  reportDepartmentLayout({ at: 5, device: "two", edited: true });
  reportDepartmentLayout({ at: 5, device: "one", edited: false });
  expect(revision(adapter.read(chief))).not.toBe(left);
  reportDepartmentLayout({ at: 5, device: "two", edited: false });
  expect(revision(adapter.read(chief))).toBe(left);
  reportDepartmentLayout({ at: 5, device: "one", edited: true });
  recordDepartmentPlan(plan, 6);
  expect(departmentLayoutEdited()).toBe(false);
});

it("renames around the proposing turn only, never around other active work", () => {
  const store = new Store(selection);
  const chief = store.createBot({ section: "Work" });
  store.setPrimaryBot(chief.id);
  const ada = store.createBot({ section: "Work" });
  const room = store.createGroup("Room", [chief.id, ada.id], false, "Work");
  const other = store.createGroup("Other room", [chief.id, ada.id], false, "Work");
  const adapter = createDepartmentAdapter({ store, computers: computers(), owner: () => "", teams: () => [], settled: vi.fn() });
  const rename = (from: string, to: string, threadId?: string) => {
    const renames = [{ from, to }];
    const next = projectDepartments(adapter.read(chief), { renameTeams: renames, deleteEmptyTeams: [], sectionOrder: [], revision: "" }, fail);
    adapter.write(chief, next, renames, threadId ? { botId: chief.id, threadId } : undefined);
  };
  const sections = () => [chief.id, ada.id].map(id => store.bot(id)?.section).concat(store.group(room.id)?.section);

  store.setTaskActivity(chief.id, chief.threadId, "working");
  expect(() => rename("Work", "Studio")).toThrow(en["approval.departments.busy"]);
  store.setTaskActivity(ada.id, ada.threadId, "working");
  expect(() => rename("Work", "Studio", chief.threadId)).toThrow(en["approval.departments.busy"]);
  store.setTaskActivity(ada.id, ada.threadId, "idle");
  rename("Work", "Studio", chief.threadId);
  expect(sections()).toEqual(["Studio", "Studio", "Studio"]);
  store.setTaskActivity(chief.id, chief.threadId, "idle");

  // The same from a room: its own turn, never a teammate's or another room's.
  store.patchGroup(room.id, { busyBotId: ada.id });
  expect(() => rename("Studio", "Atelier", room.threadId)).toThrow(en["approval.departments.roomBusy"]);
  store.patchGroup(room.id, { busyBotId: chief.id });
  store.patchGroup(other.id, { busyBotId: chief.id });
  expect(() => rename("Studio", "Atelier", room.threadId)).toThrow(en["approval.departments.roomBusy"]);
  expect(sections()).toEqual(["Studio", "Studio", "Studio"]);
  store.patchGroup(other.id, { busyBotId: null });
  rename("Studio", "Atelier", room.threadId);
  expect(sections()).toEqual(["Atelier", "Atelier", "Atelier"]);
});

it("renames only the owner's team with its folder and reverses both on undo", () => {
  const owner = "pr_00000000-0000-4000-8000-000000000001";
  const other = "pr_00000000-0000-4000-8000-000000000002";
  const preferences = createUserPreferenceStore(DATA_DIR);
  const store = new Store(selection);
  const channels = new SectionChannels({ path: join(DATA_DIR, "section-channels.json") });
  const team = channels.ensure("Work", owner);
  const chief = store.createBot({ ownerUserId: owner, section: "Work", sectionId: team.id });
  const peer = store.createBot({ ownerUserId: other, section: "Work", sectionId: channels.ensure("Work", other).id });
  const teams = (id: string) => setupTeamNames(store, channels, id);
  const adapter = createDepartmentAdapter({ preferences, store, channels, computers: computers(), owner: () => owner, teams, settled: vi.fn() });
  const before = adapter.read(chief);
  const next = projectDepartments(before, { ...plan, deleteEmptyTeams: [], sectionOrder: [] }, fail);
  adapter.write(chief, next, plan.renameTeams);
  expect(teams(owner)).toEqual(["", "Studio"]);
  expect(chief).toMatchObject({ section: "Studio", sectionId: team.id });
  expect(channels.byNameForOwner("Studio", owner)?.id).toBe(team.id);
  expect(peer.section).toBe("Work");
  expect(teams(other)).toEqual(["", "Work"]);
  adapter.write(chief, before, [{ from: "Studio", to: "Work" }]);
  expect(teams(owner)).toEqual(["", "Work"]);
  expect(chief.section).toBe("Work");
  expect(channels.byNameForOwner("Work", owner)?.id).toBe(team.id);

  const merge = vi.spyOn(preferences, "merge").mockImplementationOnce(() => { throw new Error("write failed"); });
  expect(() => adapter.write(chief, next, plan.renameTeams)).toThrow("write failed");
  merge.mockRestore();
  expect(channels.byNameForOwner("Work", owner)?.id).toBe(team.id);
  expect(chief.section).toBe("Work");

  channels.ensure("Studio", owner);
  expect(() => adapter.write(chief, next, plan.renameTeams)).toThrow("Another team already uses this name.");
  expect(chief.section).toBe("Work");
  expect(adapter.read(chief).rows).toEqual(before.rows);
});

function organization() {
  const owner = "pr_00000000-0000-4000-8000-000000000001";
  const preferences = createUserPreferenceStore(DATA_DIR);
  const store = new Store(selection);
  const channels = new SectionChannels({ path: join(DATA_DIR, "section-channels.json") });
  const team = channels.ensure("Work", owner);
  const chief = store.createBot({ ownerUserId: owner, section: "Work", sectionId: team.id });
  const teams = (id: string) => setupTeamNames(store, channels, id);
  const remoteHostTeams = new RemoteHostTeams(join(DATA_DIR, "hosts.json"));
  const adapter = createDepartmentAdapter({ preferences, store, channels, computers: computers(), owner: () => owner,
    teams, settled: vi.fn(), remoteHostTeams, renamePublishedTeam });
  const read = () => adapter.read(chief);
  const apply = (renameTeams = plan.renameTeams, threadId?: string) => adapter.write(chief,
    projectDepartments(read(), { renameTeams, deleteEmptyTeams: [], sectionOrder: [], revision: "" }, fail),
    renameTeams, threadId ? { botId: chief.id, threadId } : undefined);
  return { owner, preferences, store, channels, chief, team, adapter, read, apply, remoteHostTeams };
}

it("rejoins a detached folder, undoes that join and accepts a released folder-only receipt", () => {
  const { owner, preferences, chief, adapter, read, apply } = organization();
  const released = { ...read(), rows: read().rows.map(({ name, items }) => ({ name, items })) };
  preferences.merge(owner, { [PERSONAL_SECTIONS_KEY]: JSON.stringify({ sections: [{ name: "Studio", items: ["bot:" + chief.id] }] }) }, []);
  const detached = read();
  const back = [{ from: "Studio", to: "Work" }];
  apply(back);
  expect(read().rows[0]?.name).toBe("Work");
  adapter.write(chief, detached, plan.renameTeams);
  expect(chief.section).toBe("Work");
  expect(read().rows).toEqual(detached.rows);
  adapter.write(chief, released, back);
  expect(read().rows[0]?.name).toBe("Work");
  expect(chief.section).toBe("Work");
});

it("exempts only the proposing room and its own speaker", () => {
  const { store, chief, apply } = organization();
  const room = store.createGroup("Room", [chief.id], false, "Work");
  store.patchGroup(room.id, { busyBotId: chief.id });
  expect(() => apply(plan.renameTeams, chief.threadId)).toThrow(en["approval.departments.busy"]);
  apply(plan.renameTeams, room.threadId);
  expect(store.group(room.id)?.section).toBe("Studio");
});

it("moves only the owner's placements and published record before a single saved-state event", () => {
  const { store, owner, channels, team, remoteHostTeams, apply, read, preferences } = organization();
  const host = "h_" + "a".repeat(32);
  remoteHostTeams.assign(owner, host, "Work");
  remoteHostTeams.assign("other", host, "Work");
  writePublishedTeam("Work", { packageId: "demo", lastRelease: "1.0.0", keys: { bots: {}, rooms: {}, routines: {} } });
  const seen: string[][] = [];
  store.onChange(event => {
    if (event.type === "sections") seen.push([channels.list()[0]!.name, read().rows[0]!.name, remoteHostTeams.forPrincipal(owner).get(host)!.section]);
  });
  apply();
  expect(seen).toEqual([["Studio", "Studio", "Studio"]]);
  expect(readPublishedTeam(team.id)?.packageId).toBe("demo");
  expect(remoteHostTeams.forPrincipal("other").get(host)?.section).toBe("Work");
  apply([{ from: "Studio", to: "Work" }]);
  expect(seen[1]).toEqual(["Work", "Work", "Work"]);
  vi.spyOn(preferences, "merge").mockImplementationOnce(() => { throw new Error("write failed"); });
  expect(() => apply()).toThrow("write failed");
  expect(seen.slice(2)).toEqual([["Work", "Work", "Work"]]);
  expect(readPublishedTeam(team.id)?.packageId).toBe("demo");
});

it.each([false, true])("continues rollback and reports the remaining name (French %s)", french => {
  const { channels, owner, preferences, adapter, read, chief } = organization();
  const ops = channels.ensure("Ops", owner);
  const folder = { sections: ["Work", "Ops"].map(name => ({ name, items: [] })) };
  preferences.merge(owner, { [PERSONAL_SECTIONS_KEY]: JSON.stringify(folder) }, []);
  const rename = channels.renameById.bind(channels);
  vi.spyOn(channels, "renameById").mockImplementation((id, name) => {
    if (id === ops.id && name === "Ops") throw new Error("disk full");
    return rename(id, name);
  });
  vi.spyOn(preferences, "merge").mockImplementationOnce(() => { throw new Error("preferences failed"); });
  const renameTeams = [...plan.renameTeams, { from: "Ops", to: "Desk" }];
  const next = projectDepartments(read(), { renameTeams, deleteEmptyTeams: [], sectionOrder: [], revision: "" }, fail);
  expect(() => adapter.write(chief, next, renameTeams, undefined, french)).toThrow(
    french ? /preferences failed.*Impossible de rétablir.*Desk.*Ops/ : /preferences failed.*Could not restore.*Desk.*Ops/);
  expect(channels.byNameForOwner("Work", owner)).toBeTruthy();
  expect(chief.section).toBe("Work");
  expect(channels.byNameForOwner("Desk", owner)?.id).toBe(ops.id);
});

it("restores the stored bot and room after a mid-turn rename fails", () => {
  const store = new Store(selection);
  const chief = store.createBot({ section: "Work" });
  store.setPrimaryBot(chief.id);
  const room = store.createGroup("Room", [chief.id], false, "Work");
  store.setTaskActivity(chief.id, chief.threadId, "working");
  const team = computers();
  const before = store.soloDepartments(team);
  const next = projectDepartments(before, { ...plan, deleteEmptyTeams: [], sectionOrder: [] }, fail);
  vi.spyOn(team, "renameSection").mockImplementationOnce(() => { throw new Error("Save failed"); });
  expect(() => store.saveSoloDepartments(next, plan.renameTeams, team, { botId: chief.id, threadId: chief.threadId })).toThrow("Save failed");
  expect(store.soloDepartments(team)).toEqual(before);
  const reopened = new Store(selection);
  expect(reopened.bot(chief.id)?.section).toBe("Work");
  expect(reopened.group(room.id)?.section).toBe("Work");
  expect(reopened.soloDepartments(team)).toEqual(before);
});
