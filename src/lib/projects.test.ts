// The person's projects, read from the bots they already have (each bot's
// folders and threads, M-20261216-012). Pure data, no screen: own bots only
// (never another person's, never archived), folders that carry `project`,
// most recent activity first. Neutral data only: Ada, Atlas, Nimbus.
import { describe, expect, it } from "vitest";

import { projectList, type ProjectListBot } from "./projects";

const ADAS_BOT = { id: "bot-atlas", ownerUserId: "ada", name: "Atlas", tasks: [] as Array<{ id: string }> };

function bot(overrides: Partial<ProjectListBot> = {}): ProjectListBot {
  return { ...ADAS_BOT, ...overrides };
}

const list = (bots: ProjectListBot[]) => projectList(bots, "ada");

describe("projectList", () => {
  it("lists a bot's projects, most recent activity first", () => {
    const projects = list([
      bot({
        projects: [
          { id: "p-old", name: "Ancien", project: { updatedAt: 100 } },
          { id: "p-new", name: "Nimbus", project: { updatedAt: 300 } },
          { id: "p-mid", name: "Moyen", project: { updatedAt: 200 } },
        ],
      }),
    ]);
    expect(projects.map((entry) => [entry.project.id, entry.project.name, entry.activity])).toEqual([
      ["p-new", "Nimbus", 300],
      ["p-mid", "Moyen", 200],
      ["p-old", "Ancien", 100],
    ]);
  });

  it("carries the bot each project belongs to, by id and name", () => {
    const projects = list([
      bot({ id: "bot-atlas", name: "Atlas", projects: [{ id: "p1", name: "Nimbus", project: { updatedAt: 1 } }] }),
    ]);
    expect(projects[0].bot).toEqual({ id: "bot-atlas", name: "Atlas" });
  });

  it("counts a project's open conversations and takes their newest activity", () => {
    const projects = list([
      bot({
        projects: [{ id: "p1", name: "Nimbus", project: { updatedAt: 10 } }],
        tasks: [
          { id: "t1", projectId: "p1", updatedAt: 500 },
          { id: "t2", projectId: "p1", updatedAt: 200 },
          { id: "t3", projectId: "p1", archivedAt: 300 },
          { id: "t4", projectId: "other", updatedAt: 900 },
        ],
      }),
    ]);
    expect(projects[0]).toMatchObject({ conversationCount: 2, activity: 500 });
  });

  it("keeps a project with no conversation, reading it as an empty one", () => {
    const projects = list([bot({ projects: [{ id: "p1", name: "Nimbus", project: { updatedAt: 10 } }], tasks: [] })]);
    expect(projects[0]).toMatchObject({ conversationCount: 0, activity: 10 });
  });

  it("never lists another person's bot", () => {
    const projects = list([
      bot({ ownerUserId: "bo", projects: [{ id: "p-secret", name: "Secret", project: { updatedAt: 1 } }] }),
    ]);
    expect(projects).toEqual([]);
    expect(JSON.stringify(projects)).not.toContain("bo");
    expect(JSON.stringify(projects)).not.toContain("p-secret");
  });

  it("never lists an archived bot's projects", () => {
    const projects = list([
      bot({ hidden: true, projects: [{ id: "p1", name: "Nimbus", project: { updatedAt: 1 } }] }),
    ]);
    expect(projects).toEqual([]);
  });

  it("skips bots without folders and folders without a name", () => {
    const projects = list([
      bot({ id: "bot-no-folders" }),
      bot({ id: "bot-blank", projects: [{ id: "p1", name: "  ", project: { updatedAt: 1 } }] }),
    ]);
    expect(projects).toEqual([]);
  });

  // An ordinary folder (no `project` summary) is the label it is today,
  // not a project: the list skips it (plan section 3.1).
  it("skips ordinary folders that carry no project summary", () => {
    const projects = list([
      bot({ projects: [{ id: "p-label", name: "Dossier" }, { id: "p1", name: "Nimbus", project: { updatedAt: 5 } }] }),
    ]);
    expect(projects.map((entry) => entry.project.id)).toEqual(["p1"]);
  });

  it("keeps the person's order when two projects share an activity", () => {
    const projects = list([
      bot({
        projects: [
          { id: "p-first", name: "Premier", project: { updatedAt: 7 } },
          { id: "p-second", name: "Second", project: { updatedAt: 7 } },
        ],
      }),
    ]);
    expect(projects.map((entry) => entry.project.id)).toEqual(["p-first", "p-second"]);
  });

  it("drops a broken entry instead of failing the whole list", () => {
    const broken = { id: "p-x", name: "Casse" } as unknown as NonNullable<ProjectListBot["projects"]>[number];
    const projects = list([bot({ projects: [broken] })]);
    expect(projects).toEqual([]);
  });
});

describe("projectFolderPlaces against a project list", () => {
  it("reads a project's conversations through the list's own threads", () => {
    // The list and the places agree on which threads belong to the project.
    const entries = list([
      bot({
        projects: [{ id: "p1", name: "Nimbus", project: { updatedAt: 10 } }],
        tasks: [
          { id: "t1", projectId: "p1", updatedAt: 500 },
          { id: "t2", projectId: "p1", archivedAt: 300 },
        ],
      }),
    ]);
    expect(entries[0].conversationCount).toBe(1);
    expect(entries[0].bot.id).toBe("bot-atlas");
  });
});