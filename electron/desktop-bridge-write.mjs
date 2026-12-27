import fs from "node:fs/promises";
import path from "node:path";
import { assertOutsideProtected } from "./shared-computer-access.mjs";

const WRITE_MAX = 1024 * 1024;

export async function writeDesktopFile(target, operation, protectedRoots) {
  await assertOutsideProtected(protectedRoots, target);
  const data = Buffer.from(operation.content ?? "", operation.encoding === "base64" ? "base64" : "utf8");
  if (data.length > WRITE_MAX) throw new Error("Files are limited to 1 MiB per write");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await assertOutsideProtected(protectedRoots, target);
  try {
    await fs.writeFile(target, data, { flag: operation.exclusive === true ? "wx" : "w" });
  } catch (error) {
    // An exclusive open reports EEXIST for folders too. Only files and links get siblings.
    if (operation.exclusive && error.code === "EEXIST" && (await fs.lstat(target)).isDirectory()) {
      throw new Error("The destination is a folder.", { cause: error });
    }
    throw error;
  }
  return data.length;
}
