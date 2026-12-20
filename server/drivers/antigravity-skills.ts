import { constants, closeSync, fstatSync, lstatSync, openSync, type Stats } from "node:fs";
import { lstat, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { SendTurnInput } from "../contracts.ts";
import { readAtRestSync } from "../encryption/content-at-rest.ts";
import { SKILL_FOLDER_LIMITS, skillFilePathProblem, writeSkillFolder, type SkillFolderFile } from "../skills/skill-folder.ts";

class SkillFolderLimitError extends Error {}

async function readSkillFolder(directory: string) {
  if (!(await lstat(directory)).isDirectory()) return;
  directory = await realpath(directory);
  const files: SkillFolderFile[] = [];
  let bytes = 0;
  async function walk(folder: string, prefix = "") {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (skillFilePathProblem(path, entry.isDirectory())) continue;
      const full = join(folder, entry.name);
      if (await realpath(full) !== full) continue;
      if (entry.isDirectory()) {
        await walk(full, path + "/");
      } else if (entry.isFile()) {
        const fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const info = fstatSync(fd);
          if (!info.isFile() || info.size > SKILL_FOLDER_LIMITS.fileBytes) continue;
          const content = readAtRestSync(full, fd);
          bytes += content.length;
          if (files.length >= SKILL_FOLDER_LIMITS.files || bytes > SKILL_FOLDER_LIMITS.bytes) {
            throw new SkillFolderLimitError();
          }
          files.push({ path, content, executable: Boolean(info.mode & 0o100) });
        } finally { closeSync(fd); }
      }
    }
  }
  await walk(directory);
  const mainFile = files.find(({ path }) => path === "SKILL.md");
  if (mainFile) return { content: mainFile.content, supporting: files.filter((file) => file !== mainFile) };
}

/** Native reads are scoped to the session project. Keep the ACP reader
 * available through the private workspace for read-only projects. */
export async function stageAntigravitySkills(turn: SendTurnInput, cwd: string) {
  const setup = turn.antigravitySkills;
  if (!setup?.sources.length) return;
  const stageIn = async (directory: string) => mkdtemp(join(await realpath(directory), ".sagax-skills-"));
  const root = await stageIn(cwd).catch(() => stageIn(setup.workspace));
  const close = () => rm(root, { recursive: true, force: true });
  try {
    const paths = new Map<string, string>();
    const files = new Map<string, Stats>();
    const index: string[] = [];
    for (const [number, source] of setup.sources.entries()) {
      // A skill can be removed between resolving the inventory and dispatch.
      const content = await readSkillFolder(dirname(source.file)).catch((error) => {
        if (error instanceof SkillFolderLimitError) {
          console.warn(`[antigravity] Skipped skill ${JSON.stringify(source.name)} because its folder exceeds the skill folder limits.`);
          index.push(`- ${source.name}: unavailable because its folder exceeds the skill folder limits.`);
        } else if (error?.code !== "ENOENT") {
          throw error;
        }
      });
      if (!content) continue;
      const destination = join(root, String(number));
      writeSkillFolder(destination, content.content, content.supporting);
      const staged = join(destination, "SKILL.md");
      for (const file of [staged, ...content.supporting.map(({ path }) => join(destination, path))]) {
        files.set(file, lstatSync(file));
      }
      paths.set(source.file, staged);
      if (source.path) paths.set(source.path, staged);
      index.push(`- ${source.name}: ${JSON.stringify(staged)}`);
    }
    const rewrite = (text: string) => {
      for (const [source, staged] of paths) {
        text = text.replaceAll(JSON.stringify(source), () => JSON.stringify(staged)).replaceAll(source, () => staged);
      }
      return text;
    };
    const staged: SendTurnInput = { ...turn };
    for (const field of ["text", "system", "systemStable", "systemVolatile", "recoveryText"] as const) {
      if (staged[field] !== undefined) staged[field] = rewrite(staged[field]);
    }
    for (const field of ["systemStableSections", "systemVolatileSections"] as const) {
      staged[field] = staged[field]?.map((section) => ({ ...section, text: rewrite(section.text) }));
    }
    if (index.length) {
      const note = "\n\nSkill files for this turn (read the matching skill before using it):\n" + index.join("\n");
      staged.system = (staged.system ?? "") + note;
      staged.systemVolatile = (staged.systemVolatile ?? "") + note;
      if (staged.systemVolatileSections) {
        staged.systemVolatileSections.push({ id: "skill-files", text: note });
      }
    }
    return { turn: staged, root, files, close };
  } catch (error) {
    await close();
    throw error;
  }
}
