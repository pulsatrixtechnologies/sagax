import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_DIR } from "../config.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { botSkillFolder } from "./skill-person-edit.ts";
import { installSkill } from "./skills.ts";
import { readSkillFolder } from "./skill-upload.ts";

function skill(name: string): string {
  return `---\nname: ${name}\ndescription: Notes for ${name}.\n---\n\n# ${name}\n`;
}

describe("import a folder and its companion files without a zip", () => {
  it("keeps the companion bytes", () => {
    const text = skill("field-note");
    const item = readSkillFolder({
      name: "field-note",
      files: [
        { path: "SKILL.md", data: Buffer.from(text) },
        { path: "notes/pencil.txt", data: Buffer.from("bring a pencil") },
      ],
    }, []);
    expect(item.kind).toBe("folder");
    expect(item.errors).toEqual([]);
    expect(item.skills[0]?.files).toEqual([
      { path: "SKILL.md", content: text },
      { path: "notes/pencil.txt", content: "bring a pencil" },
    ]);
    expect(item.skills[0]?.companionFiles).toEqual(["notes/pencil.txt"]);
  });

  it("keeps an icon PNG through install", () => {
    const bot = `skill-folder-png-${process.pid}`;
    const drop = () => {
      rmSync(join(DATA_DIR, "skill-state", bot), { recursive: true, force: true });
      rmSync(workspaceDir(bot), { recursive: true, force: true });
    };
    drop();
    try {
      const text = skill("field-note");
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
      const item = readSkillFolder({
        name: "field-note",
        files: [
          { path: "SKILL.md", data: Buffer.from(text) },
          { path: "assets/icon.png", data: png },
        ],
      }, []);
      expect(item.errors).toEqual([]);
      expect(item.skills[0]?.companionFiles).toEqual(["assets/icon.png"]);
      const installed = installSkill(bot, "upload:field-note", item.skills[0]!.files);
      expect(installed).not.toHaveProperty("error");
      const folder = botSkillFolder(bot, "field-note");
      expect(folder).toBeTruthy();
      expect(readFileSync(join(folder!, "assets", "icon.png")).equals(png)).toBe(true);
    } finally {
      drop();
    }
  });

  it("refuses a folder with no SKILL.md, an unsafe path, a link, a nested skill, a file that is too large, a duplicate, or an existing name", () => {
    const text = skill("field-note");
    const noSkill = readSkillFolder({ name: "loose", files: [{ path: "readme.txt", data: Buffer.from("hi") }] }, []);
    expect(noSkill.skills).toEqual([]);
    expect(noSkill.errors[0]?.code).toBe("no-skill");
    const unsafe = readSkillFolder({ name: "field-note", files: [{ path: "../SKILL.md", data: Buffer.from(text) }] }, []);
    expect(unsafe.errors[0]?.code).toBe("unsafe-path");
    const link = readSkillFolder({
      name: "field-note",
      files: [
        { path: "SKILL.md", data: Buffer.from(text) },
        { path: "notes.txt", data: Buffer.from("x"), link: true },
      ],
    }, []);
    expect(link.errors[0]?.code).toBe("unsafe-path");
    expect(link.skills).toEqual([]);
    const nested = readSkillFolder({
      name: "field-note",
      files: [
        { path: "SKILL.md", data: Buffer.from(text) },
        { path: "inner/SKILL.md", data: Buffer.from(skill("inner-note")) },
      ],
    }, []);
    expect(nested.errors[0]?.code).toBe("nested");
    const huge = readSkillFolder({
      name: "field-note",
      files: [
        { path: "SKILL.md", data: Buffer.from(text) },
        { path: "notes.txt", data: Buffer.alloc(3 * 1024 * 1024) },
      ],
    }, []);
    expect(huge.errors[0]?.code).toBe("too-large");
    const duplicate = readSkillFolder({
      name: "field-note",
      files: [
        { path: "SKILL.md", data: Buffer.from(text) },
        { path: "notes.txt", data: Buffer.from("a") },
        { path: "Notes.txt", data: Buffer.from("b") },
      ],
    }, []);
    expect(duplicate.errors[0]?.code).toBe("duplicate");
    const exists = readSkillFolder({ name: "field-note", files: [{ path: "SKILL.md", data: Buffer.from(text) }] }, ["field-note"]);
    expect(exists.errors[0]?.code).toBe("exists");
    expect(exists.skills).toEqual([]);
  });
});
