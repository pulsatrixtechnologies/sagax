// Where a project's conversation starts (M-20261216-012, plan lot P4): the
// project's place is the place the thread was opened with (Auto stays
// Auto), its folder pins at the first turn only when it lives on this
// server, and its computer is the machine when the person's words name none.
// Only the project person's thread gets any of it.
import { rmSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { Store } from "../store.ts";
import type { BotProjectContent } from "../../shared/wire-projects.ts";
import { projectComputerKey, projectStartFolder, projectStartPlace, turnProject } from "./project-turn.ts";

const content = (place?: BotProjectContent["place"]): BotProjectContent => ({ ...(place ? { place } : {}), updatedAt: 1 });
const bot = (place?: BotProjectContent["place"]) => ({
  projects: [{ id: "p-nimbus", name: "Nimbus", project: content(place) }, { id: "f-plain", name: "Plain" }],
  tasks: [
    { threadId: "t-ada", projectId: "p-nimbus", ownerPrincipalId: "ada" },
    { threadId: "t-old", projectId: "p-nimbus" },
    { threadId: "t-alex", projectId: "p-nimbus", ownerPrincipalId: "alex" },
    { threadId: "t-plain", projectId: "f-plain", ownerPrincipalId: "ada" },
    { threadId: "t-none", ownerPrincipalId: "ada" },
  ],
});

describe("a turn's project", () => {
  it("is the folder's project for the project person's thread only", () => {
    const record = bot({ where: "cloud" });
    expect(turnProject(record, "t-ada", "Ada")?.id).toBe("p-nimbus");
    expect(turnProject(record, "t-old", "ada")?.id).toBe("p-nimbus");
    expect(turnProject(record, "t-alex", "ada")).toBeUndefined();
    expect(turnProject(record, "t-plain", "ada")).toBeUndefined();
    expect(turnProject(record, "t-none", "ada")).toBeUndefined();
  });

  it("starts on the project's place, and Auto stays Auto", () => {
    expect(projectStartPlace(turnProject(bot({ where: "cloud" }), "t-ada", "ada"))).toBe("cloud");
    expect(projectStartPlace(turnProject(bot({ where: "this_computer", device: "ada-mac" }), "t-ada", "ada"))).toBe("this_computer");
    expect(projectStartPlace(turnProject(bot({ where: "local_vm" }), "t-ada", "ada"))).toBe("local_vm");
    expect(projectStartPlace(turnProject(bot({ where: "auto" }), "t-ada", "ada"))).toBeNull();
    expect(projectStartPlace(turnProject(bot(), "t-ada", "ada"))).toBeNull();
  });

  it("takes its folder at the first turn only when the folder lives on this server", () => {
    expect(projectStartFolder(turnProject(bot({ where: "cloud", folder: "/srv/nimbus" }), "t-ada", "ada"))).toBe("/srv/nimbus");
    expect(projectStartFolder(turnProject(bot({ where: "this_computer", folder: "/home/ada/nimbus" }), "t-ada", "ada"))).toBe("/home/ada/nimbus");
    expect(projectStartFolder(turnProject(bot({ where: "this_computer", device: "ada-mac", folder: "/Users/ada/nimbus" }), "t-ada", "ada"))).toBeUndefined();
    expect(projectStartFolder(turnProject(bot({ where: "local_vm", folder: "/home/vm/nimbus" }), "t-ada", "ada"))).toBeUndefined();
  });

  it("names the project's computer when it is one of the person's, never another", () => {
    const mine = [{ key: "ada-mac" }, { key: "ada-pc" }];
    expect(projectComputerKey(turnProject(bot({ where: "this_computer", device: "ada-pc" }), "t-ada", "ada"), mine)).toBe("ada-pc");
    expect(projectComputerKey(turnProject(bot({ where: "this_computer", device: "someone-else" }), "t-ada", "ada"), mine)).toBeNull();
    expect(projectComputerKey(turnProject(bot({ where: "cloud" }), "t-ada", "ada"), mine)).toBeNull();
    expect(projectComputerKey(turnProject(bot({ where: "this_computer", device: "ada-pc" }), "t-alex", "ada"), mine)).toBeNull();
  });
});

describe("the store pins a project's folder at the first turn", () => {
  beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
  const selection = (): ModelSelection => ({ instanceId: "claude", model: "default" });

  it("before the bot's own folder, and never moves a conversation that already ran", () => {
    const store = new Store(selection);
    const record = store.createBot({ cwd: "/srv/bot-folder" }, { seedMessages: false });
    const project = store.createProject(record.id, "Nimbus")!;
    const fresh = store.createTask(record.id, "Fresh", false, project.id)!;
    expect(store.pinTaskCwd(record.id, fresh.threadId, undefined, { projectFolder: "/srv/nimbus" })).toBe("/srv/nimbus");
    // pinned once: a later project folder does not move it
    expect(store.pinTaskCwd(record.id, fresh.threadId, undefined, { projectFolder: "/srv/elsewhere" })).toBe("/srv/nimbus");
    const plain = store.createTask(record.id, "Plain", false)!;
    expect(store.pinTaskCwd(record.id, plain.threadId)).toBe("/srv/bot-folder");
  });

  // D-20261216-058 B: a project's conversation is marked on the thread, so the
  // one-conversation rule (shared/single-stream.ts) leaves it with its project.
  it("marks a thread made in or moved to a project, and unmarks it when it leaves", () => {
    const store = new Store(selection);
    const record = store.createBot({}, { seedMessages: false });
    const project = store.createProject(record.id, "Nimbus")!;
    store.patchProject(record.id, project.id, { project: { place: { where: "auto" } } });
    const plain = store.createProject(record.id, "Reading")!;
    const inProject = store.createTask(record.id, "In Nimbus", false, project.id)!;
    expect(inProject.inProject).toBe(true);
    const inFolder = store.createTask(record.id, "In Reading", false, plain.id)!;
    expect(inFolder.inProject).toBeUndefined();
    store.patchTask(record.id, inFolder.threadId, { projectId: project.id });
    expect(store.taskByThread(record.id, inFolder.threadId)?.inProject).toBe(true);
    store.patchTask(record.id, inFolder.threadId, { projectId: undefined });
    expect(store.taskByThread(record.id, inFolder.threadId)?.inProject).toBeUndefined();
    store.deleteProject(record.id, project.id);
    expect(store.taskByThread(record.id, inProject.threadId)).toMatchObject({ title: "In Nimbus" });
    expect(store.taskByThread(record.id, inProject.threadId)?.inProject).toBeUndefined();
  });
});
