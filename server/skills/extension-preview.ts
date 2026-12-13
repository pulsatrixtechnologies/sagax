import { safeExtensionDocument } from "../../shared/extension-folder.ts";
import { readSkillUpload, type SkillUploadFile } from "./skill-upload.ts";

// Only the reviewed documents may be enabled. Never expand a disguised archive.
export function extensionDocuments(files: SkillUploadFile[], existing: string[]) {
  if (files.some(({ name, data }) =>
    !safeExtensionDocument(name) ||
    (data.length >= 4 && data.readUInt32LE(0) === 0x04034b50))) return null;

  const items = readSkillUpload(files, existing);
  for (const [index, item] of items.entries()) {
    for (const skill of item.skills) skill.path = files[index]!.name;
  }
  return items;
}
