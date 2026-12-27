// #10561: a skill folder created by hand (a failed import, a restored
// workspace) has no registry entry, so it blocks any import of the same name
// with no way out for the person. The bot's owner must recover it: re-import
// through the standard pipeline, or archive it aside — no administrator.
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { archiveOrphanSkillDir, listBotOrphanSkillDirs, reimportOrphanSkillDir } from "./skill-orphans.ts";
import { installSkill, listSkills } from "./skills.ts";
import { workspaceDir } from "../workspace/workspace.ts";

const SKILL = (name: string, description = "A skill the person wrote by hand.") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nDo the thing.\n`;

let bot: string;
let skillsRoot: string;

const orphanDir = (name: string) => join(skillsRoot, name);
const makeOrphan = (name: string, text = SKILL(name)) => {
  mkdirSync(orphanDir(name), { recursive: true });
  writeFileSync(join(orphanDir(name), "SKILL.md"), text, "utf8");
};

beforeEach(() => {
  bot = `orphan-bot-${randomBytes(6).toString("hex")}`;
  skillsRoot = join(workspaceDir(bot), "skills");
});

afterEach(() => {
  // leave nothing under the shared DATA_DIR scratch
  rmSync(join(DATA_DIR, "workspaces", bot), { recursive: true, force: true });
  rmSync(join(DATA_DIR, "skill-state", bot), { recursive: true, force: true });
});

describe("orphaned skill folders (#10561)", () => {
  it("excludes an installed skill from listing and both recovery actions", () => {
    const name = "installed";
    expect(installSkill(bot, "local:test", [{ path: "SKILL.md", content: SKILL(name) }])).toMatchObject({ name });
    expect(listBotOrphanSkillDirs(bot)).toEqual([]);
    expect(reimportOrphanSkillDir(bot, name)).toMatchObject({ notFound: true });
    expect(archiveOrphanSkillDir(bot, name)).toMatchObject({ notFound: true });
    expect(existsSync(join(orphanDir(name), "SKILL.md"))).toBe(true);
  });

  it("refuses recovery when the registry cannot be parsed", () => {
    makeOrphan("notes");
    const state = join(DATA_DIR, "skill-state", bot);
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "skills.json"), "{");
    expect(listBotOrphanSkillDirs(bot)).toEqual([]);
    expect(reimportOrphanSkillDir(bot, "notes")).toMatchObject({ error: expect.stringContaining("could not read skill manifest") });
    expect(archiveOrphanSkillDir(bot, "notes")).toMatchObject({ error: expect.stringContaining("could not read skill manifest") });
    expect(readFileSync(join(orphanDir("notes"), "SKILL.md"), "utf8")).toBe(SKILL("notes"));
  });

  it("never follows a linked skills root", () => {
    const target = join(workspaceDir(bot), "target");
    mkdirSync(target, { recursive: true });
    symlinkSync(target, skillsRoot, "junction");
    makeOrphan("notes");
    expect(listBotOrphanSkillDirs(bot)).toEqual([]);
    expect(reimportOrphanSkillDir(bot, "notes")).toMatchObject({ notFound: true });
    expect(archiveOrphanSkillDir(bot, "notes")).toMatchObject({ notFound: true });
    expect(readFileSync(join(target, "notes", "SKILL.md"), "utf8")).toBe(SKILL("notes"));
  });

  it("restores an oversized SKILL.md in place without changing its contents", () => {
    const text = SKILL("notes").padEnd(256 * 1024 + 1, "x");
    makeOrphan("notes", text);
    expect(reimportOrphanSkillDir(bot, "notes")).toEqual({ error: "SKILL.md is larger than 256KB" });
    expect(readFileSync(join(orphanDir("notes"), "SKILL.md"), "utf8")).toBe(text);
  });

  it("blocks the import until the owner archives the folder", () => {
    makeOrphan("notes-helper");
    const blocked = installSkill(bot, "local:test", [{ path: "SKILL.md", content: SKILL("notes-helper") }]);
    expect(blocked).toHaveProperty("error");

    const archived = archiveOrphanSkillDir(bot, "notes-helper");
    expect(archived).toMatchObject({ archived: true });
    expect(existsSync(orphanDir("notes-helper"))).toBe(false);
    expect(listBotOrphanSkillDirs(bot)).toEqual([]);

    const installed = installSkill(bot, "local:test", [{ path: "SKILL.md", content: SKILL("notes-helper") }]);
    expect(installed).not.toHaveProperty("error");
    expect(listSkills(bot).map((skill) => skill.name)).toContain("notes-helper");
  });

  it("re-imports the folder through the standard pipeline, archived original kept", () => {
    makeOrphan("draft-helper", SKILL("draft-helper", "Recovered from the folder."));
    const orphans = listBotOrphanSkillDirs(bot);
    expect(orphans.map((orphan) => orphan.name)).toEqual(["draft-helper"]);
    expect(orphans[0]).toMatchObject({ hasSkillMd: true, unsafe: false });

    const recovered = reimportOrphanSkillDir(bot, "draft-helper");
    expect(recovered).not.toHaveProperty("error");
    const result = recovered as { skill: { name: string; enabled: boolean }; archivedOriginal: boolean; archivedTo?: string };
    expect(result.skill.name).toBe("draft-helper");
    expect(result.skill.enabled).toBe(false);
    expect(result.archivedOriginal).toBe(true);
    expect(existsSync(result.archivedTo!)).toBe(true);
    expect(listSkills(bot).map((skill) => skill.name)).toContain("draft-helper");
  });

  it("refuses to re-import a folder whose SKILL.md names another skill and leaves it in place", () => {
    makeOrphan("folder-name", SKILL("other-name"));
    const result = reimportOrphanSkillDir(bot, "folder-name");
    expect(result).toHaveProperty("error");
    expect(existsSync(join(orphanDir("folder-name"), "SKILL.md"))).toBe(true);
  });

  it("lists a symlink orphan unsafe and archives it without touching its target", () => {
    const target = join(tmpdir(), `orphan-target-${randomBytes(4).toString("hex")}`);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "keep.txt"), "keep", "utf8");
    mkdirSync(skillsRoot, { recursive: true });
    symlinkSync(target, orphanDir("linked-skill"));

    const orphans = listBotOrphanSkillDirs(bot);
    expect(orphans.map((orphan) => [orphan.name, orphan.unsafe])).toEqual([["linked-skill", true]]);

    const archived = archiveOrphanSkillDir(bot, "linked-skill");
    expect(archived).toMatchObject({ archived: true });
    expect(existsSync(orphanDir("linked-skill"))).toBe(false);
    expect(readFileSync(join(target, "keep.txt"), "utf8")).toBe("keep");
    expect(lstatSync(target).isDirectory()).toBe(true);
  });
});
it("lists the original spelling and recovers under the declared lower-case name", () => {
  makeOrphan("Notes", SKILL("notes"));
  expect(listBotOrphanSkillDirs(bot).map(item => item.name)).toEqual(["Notes"]);
  expect(reimportOrphanSkillDir(bot, "Notes")).toMatchObject({ skill: { name: "notes" } });
  expect(archiveOrphanSkillDir(bot, "Notes")).toMatchObject({ notFound: true });
});

it("points a blocked import to both recovery actions", () => {
  makeOrphan("notes");
  expect(installSkill(bot, "local:test", [{ path: "SKILL.md", content: SKILL("notes") }]))
    .toMatchObject({ error: expect.stringMatching(/Skills.*Import again.*Archive/) });
});

it("restores interrupted recovery once without replacing new files", async () => {
  const { restoreInterruptedSkillRecoveries } = await import("./skill-orphans.ts");
  mkdirSync(skillsRoot, { recursive: true });
  const staged = join(DATA_DIR, "skill-state", bot, "orphan-recovery", "Notes-01234567-1234-4123-8123-012345678901");
  mkdirSync(staged, { recursive: true });
  writeFileSync(join(staged, "SKILL.md"), SKILL("notes"));
  mkdirSync(orphanDir("Notes"));
  restoreInterruptedSkillRecoveries(bot);
  expect(existsSync(staged)).toBe(true);
  rmSync(orphanDir("Notes"), { recursive: true });
  restoreInterruptedSkillRecoveries(bot);
  restoreInterruptedSkillRecoveries(bot);
  expect(readFileSync(join(orphanDir("Notes"), "SKILL.md"), "utf8")).toBe(SKILL("notes"));
  expect(existsSync(staged)).toBe(false);
});
