// A project's instructions and files (M-20261216-012, plan lot P2): kept in
// the bot's folder under projects/<id>/, the instructions under a rule set's
// budget, the files listed by name, everything gone with the project, and
// workspace_read of projects/ for the project person's turn only. The bot
// reaches them through sagax_settings, by the page's own routes.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { flushMemoryJournal, resetMemoryJournalState } from "../memory/memory-journal.ts";
import { ensureWorkspace, workspaceDir } from "../workspace/workspace.ts";
import { WorkspacePathError } from "../workspace/workspace-files.ts";
import { settingSpec } from "../../shared/settings-actions.ts";
import { applyProjectPatch, parseFolderProject } from "../threads/folder-project.ts";
import type { BotProjectContent } from "../../shared/wire-projects.ts";
import {
  PROJECT_INSTRUCTIONS_MAX_BYTES,
  authorizeProjectRead,
  deleteProjectFile,
  inProjectsFolder,
  isProjectsPath,
  listProjectFiles,
  mayReadProjects,
  projectFileName,
  readProjectInstructions,
  removeProjectContent,
  writeProjectFile,
  writeProjectInstructions,
} from "./project-content.ts";

let counter = 0;
let BOT = "";
const NIMBUS = "p-nimbus";

beforeEach(() => {
  BOT = `project-content-${process.pid}-${counter++}`;
  closeMessageDb();
  rmSync(join(DATA_DIR, "workspaces"), { recursive: true, force: true });
  resetMemoryJournalState();
  ensureWorkspace(BOT);
});

afterEach(async () => {
  await flushMemoryJournal(BOT);
  resetMemoryJournalState();
});

describe("a project's instructions", () => {
  it("are saved in projects/<id>/INSTRUCTIONS.md and read back with their size against the budget", () => {
    expect(readProjectInstructions(BOT, NIMBUS)).toMatchObject({ text: "", bytes: 0, over: false, maxBytes: PROJECT_INSTRUCTIONS_MAX_BYTES });
    const saved = writeProjectInstructions(BOT, NIMBUS, "# Nimbus\n- Answer in French.\n");
    expect(saved).toEqual({ ok: true, summary: { bytes: 29, updatedAt: expect.any(Number) } });
    expect(existsSync(join(workspaceDir(BOT), "projects", NIMBUS, "INSTRUCTIONS.md"))).toBe(true);
    expect(readProjectInstructions(BOT, NIMBUS)).toMatchObject({ text: "# Nimbus\n- Answer in French.\n", bytes: 29, lines: 2, over: false });
  });

  it("are refused over the byte budget (413) and removed by an empty text", () => {
    const over = writeProjectInstructions(BOT, NIMBUS, "x".repeat(PROJECT_INSTRUCTIONS_MAX_BYTES + 1));
    expect(over).toMatchObject({ ok: false, status: 413, code: "over-budget" });
    expect(readProjectInstructions(BOT, NIMBUS).text).toBe("");
    writeProjectInstructions(BOT, NIMBUS, "Keep it short.");
    expect(writeProjectInstructions(BOT, NIMBUS, "   ")).toEqual({ ok: true, summary: null });
    expect(readProjectInstructions(BOT, NIMBUS).text).toBe("");
  });

  it("never names a path outside the project", () => {
    expect(() => readProjectInstructions(BOT, "../../etc")).toThrow(WorkspacePathError);
  });
});

describe("a project's files", () => {
  it("are written under projects/<id>/files/, listed by name, and deleted one by one", () => {
    expect(writeProjectFile(BOT, NIMBUS, "brief.pdf", Buffer.from("%PDF-1.4"), false)).toEqual({ ok: true, summary: null });
    expect(writeProjectFile(BOT, NIMBUS, "notes.md", Buffer.from("# Notes"), false).ok).toBe(true);
    expect(writeProjectFile(BOT, NIMBUS, "notes.md", Buffer.from("# Again"), false)).toMatchObject({ ok: false, status: 409 });
    expect(listProjectFiles(BOT, NIMBUS).map((file) => [file.name, file.path, file.bytes])).toEqual([
      ["brief.pdf", `projects/${NIMBUS}/files/brief.pdf`, 8],
      ["notes.md", `projects/${NIMBUS}/files/notes.md`, 7],
    ]);
    expect(deleteProjectFile(BOT, NIMBUS, "brief.pdf").ok).toBe(true);
    expect(listProjectFiles(BOT, NIMBUS).map((file) => file.name)).toEqual(["notes.md"]);
  });

  it("take one plain file name, never a path", () => {
    expect(projectFileName("brief.pdf")).toBe("brief.pdf");
    for (const name of ["../x", "a/b.md", ".hidden", "", 3]) expect(projectFileName(name)).toBeNull();
  });

  it("leave with the project: projects/<id>/ is removed whole", () => {
    writeProjectInstructions(BOT, NIMBUS, "Rules.");
    writeProjectFile(BOT, NIMBUS, "brief.pdf", Buffer.from("%PDF"), false);
    removeProjectContent(BOT, NIMBUS);
    expect(existsSync(join(workspaceDir(BOT), "projects", NIMBUS))).toBe(false);
  });
});

describe("the project summary on the folder record", () => {
  it("counts files and instructions, and a folder that only carries content is a project", () => {
    const folder: { project?: BotProjectContent } = {};
    applyProjectPatch({ files: 2 }, folder);
    expect(folder.project).toMatchObject({ files: 2 });
    applyProjectPatch({ instructions: { bytes: 12, updatedAt: 1 } }, folder);
    expect(folder.project).toMatchObject({ files: 2, instructions: { bytes: 12, updatedAt: 1 } });
    applyProjectPatch({ files: null, instructions: null }, folder);
    expect(folder).not.toHaveProperty("project");
  });

  it("keeps a project made with Auto: { where: auto } and nothing else", () => {
    expect(parseFolderProject({ place: { where: "auto" } })).toEqual({ ok: true, patch: { place: { where: "auto" } } });
    expect(parseFolderProject({ place: { where: "auto", folder: "/srv/x" } })).toMatchObject({ ok: false });
    const folder: { project?: BotProjectContent } = {};
    applyProjectPatch({ place: { where: "auto" } }, folder);
    expect(folder.project).toMatchObject({ place: { where: "auto" } });
  });
});

describe("workspace_read of projects/", () => {
  it("opens for the project person's turn and is absent to anyone else", () => {
    expect(() => authorizeProjectRead(`projects/${NIMBUS}/INSTRUCTIONS.md`, ["Ada", "ada"], "ada")).not.toThrow();
    expect(() => authorizeProjectRead(`projects/${NIMBUS}/INSTRUCTIONS.md`, ["", "ada"], "ada")).not.toThrow();
    expect(() => authorizeProjectRead(`projects/${NIMBUS}/INSTRUCTIONS.md`, ["alex", "alex"], "ada")).toThrow(/no such file/);
    // the person's turn in another person's thread reads nothing either
    expect(() => authorizeProjectRead(`projects/${NIMBUS}/INSTRUCTIONS.md`, ["ada", "alex"], "ada")).toThrow(/no such file/);
    expect(() => authorizeProjectRead(`projects/${NIMBUS}/files/brief.pdf`, ["", ""], "ada")).toThrow(/no such file/);
    // a disk that ignores case opens Projects/ as projects/
    expect(() => authorizeProjectRead(`Projects/${NIMBUS}/INSTRUCTIONS.md`, ["alex"], "ada")).toThrow(/no such file/);
    expect(isProjectsPath(" ./PROJECTS")).toBe(true);
    // APFS folds the long s: projectſ/ opens projects/
    expect(isProjectsPath(`projectſ/${NIMBUS}/INSTRUCTIONS.md`)).toBe(true);
    expect(() => authorizeProjectRead(`PROJECTſ/${NIMBUS}/INSTRUCTIONS.md`, ["alex"], "ada")).toThrow(/no such file/);
    expect(isProjectsPath("projects-old/a.md")).toBe(false);
    expect(() => authorizeProjectRead("docs/guide.md", ["alex"], "ada")).not.toThrow();
  });
});

describe("a host path under a workspace's projects/ (chat links, attach_file, ask_bot and delegate_bot files)", () => {
  it("is projects/ of that real workspace or under it, whatever its case, and nothing beside or above it", () => {
    const ws = workspaceDir(BOT);
    expect(inProjectsFolder(ws, join(ws, "projects"))).toBe(true);
    expect(inProjectsFolder(ws, join(ws, "projects", NIMBUS, "files", "brief.md"))).toBe(true);
    expect(inProjectsFolder(ws, join(ws, "Projects", NIMBUS, "INSTRUCTIONS.md"))).toBe(true);
    expect(inProjectsFolder(ws, join(ws, "projectſ", NIMBUS, "files", "brief.md"))).toBe(true);
    expect(inProjectsFolder(ws, ws)).toBe(false);
    expect(inProjectsFolder(ws, join(ws, "projects-old", "a.md"))).toBe(false);
    expect(inProjectsFolder(ws, join(ws, "docs", "projects", "a.md"))).toBe(false);
    expect(inProjectsFolder(ws, join(ws, "..", "projects", "a.md"))).toBe(false);
    expect(inProjectsFolder(ws, join(workspaceDir(`${BOT}-other`), "projects", "a.md"))).toBe(false);
  });

  it("opens to the project person only: every reader named is them, and someone is named", () => {
    expect(mayReadProjects(["Ada", "", undefined, " ada "], "ada")).toBe(true);
    expect(mayReadProjects(["ada", "alex"], "ada")).toBe(false);
    expect(mayReadProjects(["", undefined], "ada")).toBe(false);
    expect(mayReadProjects(["ada"], "")).toBe(false);
  });
});

describe("sagax_settings reaches a project by the page's routes", () => {
  const ids = { target: "b-ada" };
  it("project.instructions reads the content route and writes the instructions route", () => {
    const spec = settingSpec("project.instructions")!;
    expect(spec.read!(ids, { project: NIMBUS })).toMatchObject({ path: `/api/bots/b-ada/projects/${NIMBUS}/content`, field: "instructions" });
    expect(spec.write(ids, { project: NIMBUS, text: "Be brief." })).toEqual({ method: "PUT", path: `/api/bots/b-ada/projects/${NIMBUS}/instructions`, body: { text: "Be brief." } });
    expect(typeof spec.write(ids, { text: "no id" })).toBe("string");
  });

  it("project.description and project.place patch the folder's project", () => {
    expect(settingSpec("project.description")!.write(ids, { project: NIMBUS, description: "Site" }))
      .toEqual({ method: "PATCH", path: `/api/bots/b-ada/projects/${NIMBUS}`, body: { project: { description: "Site" } } });
    expect(settingSpec("project.place")!.write(ids, { project: NIMBUS, place: { where: "cloud" } }))
      .toEqual({ method: "PATCH", path: `/api/bots/b-ada/projects/${NIMBUS}`, body: { project: { place: { where: "cloud" } } } });
    expect(settingSpec("bot.projects")!.read!(ids).shape!([{ id: "a", name: "Plain" }, { id: "b", name: "Nimbus", project: { updatedAt: 1 } }]))
      .toEqual([{ id: "b", name: "Nimbus", project: { updatedAt: 1 } }]);
  });
});
