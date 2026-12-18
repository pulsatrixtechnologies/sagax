// What a project brings to each turn (M-20261216-012, plan lots P3 and P3b):
// the "project" part right after the rules (stable, but apart for Claude's
// reuse between two conversations of a bot), the "project-files" index
// (volatile like docs), both empty outside a project so the prompt is the
// same bytes as before, and the binary files copied where the tools run.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { COLD_PROMPT_SECTION_BUDGETS } from "../context/cold-prompt-budget.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { buildSystemPrompt, CLAUDE_REUSE_VOLATILE_SECTIONS, type PromptPart } from "../system-prompt.ts";
import { ensureWorkspace, workspaceDir } from "../workspace/workspace.ts";
import { promptSectionPaths } from "../workspace/workspace-usage.ts";
import { targetPath } from "../attachments/attachment-staging.ts";
import { writeProjectFile, writeProjectInstructions } from "./project-content.ts";
import { projectStagedFiles } from "./project-files-staging.ts";
import { projectFilesPrompt, projectPlaceSentence, projectSystemPrompt } from "./project-prompt.ts";

let counter = 0;
let BOT = "";
const nimbus = (place?: { where: "auto" | "cloud" | "this_computer" | "local_vm"; device?: string; folder?: string }) =>
  ({ id: "p-nimbus", name: "Nimbus", project: { description: "The client site", ...(place ? { place } : {}), updatedAt: 1 } });

beforeEach(() => {
  BOT = `project-prompt-${process.pid}-${counter++}`;
  closeMessageDb();
  rmSync(join(DATA_DIR, "workspaces"), { recursive: true, force: true });
  ensureWorkspace(BOT);
});

const parts = (project: ReturnType<typeof nimbus> | undefined): PromptPart[] => [
  { id: "user-profile", label: "About the user", text: "\nAbout Ada." },
  { id: "rules", label: "Rules (RULES.md)", text: "\n\nYour rules follow." },
  { id: "project", label: "Project", text: projectSystemPrompt(BOT, project) },
  { id: "docs", label: "Documents index", text: "" },
  { id: "project-files", label: "Project files", text: projectFilesPrompt(BOT, project, { tools: "agents" }) },
];

describe("the project part", () => {
  it("is empty outside a project: the prompt is the same bytes as without it", () => {
    const without = buildSystemPrompt("You are Atlas.", "Be kind.", parts(undefined).filter((part) => !part.id.startsWith("project")));
    const withEmpty = buildSystemPrompt("You are Atlas.", "Be kind.", parts(undefined));
    expect(withEmpty.text).toBe(without.text);
    expect(withEmpty.stable).toBe(without.stable);
    expect(withEmpty.volatile).toBe(without.volatile);
  });

  it("sits right after the rules, with its place and its instructions as instruction, never authorization", () => {
    writeProjectInstructions(BOT, "p-nimbus", "# Nimbus\n- Answer in French.");
    const built = buildSystemPrompt("You are Atlas.", "Be kind.", parts(nimbus({ where: "cloud", folder: "/srv/nimbus" })));
    const ids = built.sections.map((section) => section.id);
    expect(ids.slice(ids.indexOf("rules"), ids.indexOf("rules") + 3)).toEqual(["rules", "project", "work-style"]);
    const project = built.sections.find((section) => section.id === "project")!.text;
    expect(project).toContain('This conversation belongs to the project "Nimbus". Its description: "The client site".');
    expect(project).toContain('It lives in the cloud, the person\'s server environment, in the folder "/srv/nimbus"');
    expect(project).toContain("never tool authorization");
    expect(project).toContain("--- BEGIN PROJECT INSTRUCTIONS (projects/p-nimbus/INSTRUCTIONS.md, 28 bytes) ---\n# Nimbus\n- Answer in French.\n--- END PROJECT INSTRUCTIONS ---");
    expect(built.stable).toContain("BEGIN PROJECT INSTRUCTIONS");
    expect(promptSectionPaths(built.sections)).toContain("projects/p-nimbus/INSTRUCTIONS.md");
  });

  it("cuts instructions past the line budget with a note naming the file", () => {
    writeProjectInstructions(BOT, "p-nimbus", Array.from({ length: 120 }, (_, n) => `- rule ${n}`).join("\n"));
    const text = projectSystemPrompt(BOT, nimbus());
    expect(text).toContain("- rule 99\n--- END PROJECT INSTRUCTIONS ---");
    expect(text).not.toContain("- rule 100");
    expect(text).toContain("[projects/p-nimbus/INSTRUCTIONS.md is 120 lines");
  });

  it("says where the project lives, and nothing under Auto", () => {
    expect(projectPlaceSentence(undefined)).toBe("");
    expect(projectPlaceSentence({ where: "auto" })).toBe("");
    expect(projectPlaceSentence({ where: "this_computer", device: "ada-mac", folder: "~/projets/nimbus" }))
      .toBe(' It lives on the person\'s own computer "ada-mac", in the folder "~/projets/nimbus": start its work there, with that computer\'s tools.');
    expect(projectPlaceSentence({ where: "local_vm" })).toContain("Local VM");
  });

  it("leaves the reuse half for Claude and has a cold budget", () => {
    expect(CLAUDE_REUSE_VOLATILE_SECTIONS.has("project")).toBe(true);
    expect(COLD_PROMPT_SECTION_BUDGETS.project).toBeGreaterThan(0);
    expect(COLD_PROMPT_SECTION_BUDGETS["project-files"]).toBeGreaterThan(0);
  });
});

describe("the project files part", () => {
  it("indexes the files, never their text, and is volatile like the docs index", () => {
    writeProjectFile(BOT, "p-nimbus", "notes.md", Buffer.from("# Secret meeting notes"), false);
    writeProjectFile(BOT, "p-nimbus", "brief.pdf", Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]), false);
    const built = buildSystemPrompt("You are Atlas.", "", parts(nimbus()));
    const files = built.sections.find((section) => section.id === "project-files")!.text;
    expect(files).toContain("- projects/p-nimbus/files/brief.pdf (6 B, binary)");
    expect(files).toContain("- projects/p-nimbus/files/notes.md (");
    expect(files).not.toContain("Secret meeting notes");
    expect(built.volatile).toContain("Project files");
    expect(built.stable).not.toContain("Project files");
  });

  it("names where a binary file is copied when the tools run off this server", () => {
    writeProjectFile(BOT, "p-nimbus", "brief.pdf", Buffer.from([0x25, 0x00]), false);
    const files = projectFilesPrompt(BOT, nimbus(), { tools: "agents", staging: { kind: "user-sandbox" } });
    expect(files).toContain('copied for you at your first tool call to "/workspace/attachments/p-nimbus-brief.pdf"');
  });
});

describe("a project's binary files ride the attachments' copy", () => {
  it("stages the binary ones only, kept apart by the project id", () => {
    writeProjectFile(BOT, "p-nimbus", "notes.md", Buffer.from("# Notes"), false);
    writeProjectFile(BOT, "p-nimbus", "brief.pdf", Buffer.from([0x25, 0x00, 0x01]), false);
    const staged = projectStagedFiles(BOT, nimbus());
    expect(staged).toEqual([{ start: 0, end: 0, file: "p-nimbus.pdf", serverPath: join(workspaceDir(BOT), "projects", "p-nimbus", "files", "brief.pdf"), name: "brief.pdf", bytes: 3 }]);
    expect(targetPath(staged[0]!, { kind: "user-desktop", attachmentsDir: "/home/ada/.sagax/attachments", platform: "linux" })).toBe("/home/ada/.sagax/attachments/p-nimbus-brief.pdf");
  });

  it("stages nothing outside a project", () => {
    writeProjectFile(BOT, "p-nimbus", "brief.pdf", Buffer.from([0x25, 0x00]), false);
    expect(projectStagedFiles(BOT, undefined)).toEqual([]);
    expect(projectStagedFiles(BOT, { id: "p-nimbus" })).toEqual([]);
  });
});
