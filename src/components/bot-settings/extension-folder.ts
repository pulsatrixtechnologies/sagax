import { t } from "@/lib/i18n";
import { EXTENSION_MAX_DEPTH, EXTENSION_MAX_PATH, EXTENSION_MAX_SKILLS, safeExtensionLabel, safeExtensionSegment } from "../../../shared/extension-folder";
import { base64, SKILL_MD_MAX_BYTES, SKILL_UPLOAD_TOTAL_MAX_BYTES, type Picked } from "./SkillUpload";

export interface ExtensionFolder {
  name: string;
  info: string[];
  commands: Array<{ name: string; text: string }>;
  skipped: string[];
  upload: Picked;
  limitError?: string;
}

// Count directories too, including empty trees. Keep counting skipped paths after the document limit.
const MAX_ENTRIES = 50_000;

export async function readExtension(root: FileSystemEntry | null): Promise<ExtensionFolder> {
  if (!root?.isDirectory) throw new Error(t("extension.dropFolder"));
  if (!safeExtensionSegment(root.name)) throw new Error(t("extension.invalidPath"));
  const files: NonNullable<Picked["files"]> = [];
  const commands: ExtensionFolder["commands"] = [];
  const skipped: string[] = [];
  const info: string[] = [];
  let name = root.name;
  let limitError: string | undefined;
  let total = 0;
  let remaining = MAX_ENTRIES;
  let hasManifest = false;

  async function read(entry: FileSystemEntry) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    total += file.size;
    if (file.size > SKILL_MD_MAX_BYTES || total > SKILL_UPLOAD_TOTAL_MAX_BYTES) {
      throw new Error(t("extension.size", { file: entry.name }));
    }
    return file;
  }

  async function visit(directory: FileSystemDirectoryEntry, prefix: string, depth: number) {
    if (depth > EXTENSION_MAX_DEPTH) throw new Error(t("extension.depth", { count: EXTENSION_MAX_DEPTH }));
    const reader = directory.createReader();
    for (;;) {
      const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!entries.length) return;
      for (const entry of entries) {
        if (--remaining < 0) throw new Error(t("extension.entries", { count: MAX_ENTRIES }));
        const path = prefix + entry.name;
        if (!safeExtensionSegment(entry.name) || path.length > EXTENSION_MAX_PATH) throw new Error(t("extension.invalidPath"));
        if (entry.isDirectory) {
          await visit(entry as FileSystemDirectoryEntry, path + "/", depth + 1);
          continue;
        }
        const command = /^commands\/(.+)\.md$/i.exec(path);
        if (command) {
          commands.push({ name: "/" + command[1], text: await (await read(entry)).text() });
          continue;
        }
        if (/^SKILL\.md$/i.test(entry.name)) {
          if (files.length >= EXTENSION_MAX_SKILLS) {
            limitError ??= t("extension.skillsLimit", { count: EXTENSION_MAX_SKILLS });
            skipped.push(path);
            continue;
          }
          files.push({ path, data: await base64(await read(entry)) });
          continue;
        }
        if (!hasManifest && /^(?:\.[^/]+-plugin\/)?plugin\.json$/i.test(path)) {
          const file = await read(entry);
          const meta = await file.text().then(text => JSON.parse(text)).catch(() => null);
          if (meta && typeof meta === "object" && !Array.isArray(meta)) {
            hasManifest = true;
            if (safeExtensionLabel(meta.name)) name = meta.name;
            const author = meta.author?.name ?? meta.author;
            if (safeExtensionLabel(meta.version)) info.push(t("extension.version", { version: meta.version }));
            if (safeExtensionLabel(author)) info.push(author);
            continue;
          }
        }
        skipped.push(path);
      }
    }
  }
  await visit(root as FileSystemDirectoryEntry, "", 0);
  return { name, info, commands, skipped, limitError, upload: { name: root.name, files } };
}
