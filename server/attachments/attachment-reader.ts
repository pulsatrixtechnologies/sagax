import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, type Stats } from "node:fs";
import { open } from "node:fs/promises";
import { dirname } from "node:path";
import { atRestInfoSync, atRestStream, describeHandle, readAtRestSync } from "../encryption/content-at-rest.ts";

const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function missing() {
  return Object.assign(new Error("No such attachment"), { code: "ENOENT" });
}

export function checkDirectory(path: string) {
  if (!lstatSync(path).isDirectory()) throw missing();
}

export function attachmentStat(path: string) {
  checkDirectory(dirname(path));
  const stat = lstatSync(path);
  if (!stat.isFile()) throw missing();
  return stat;
}

// Windows lacks O_NOFOLLOW. Check the opened file against the directory entry too.
function verify(before: Stats, opened: Stats) {
  if (!opened.isFile() || before.dev !== opened.dev || before.ino !== opened.ino) throw missing();
}

function withFile<T>(path: string, read: (path: string, fd: number) => T): T {
  const before = attachmentStat(path);
  const fd = openSync(path, flags);
  try {
    verify(before, fstatSync(fd));
    return read(path, fd);
  } finally {
    closeSync(fd);
  }
}

export function readStoredAttachment(path: string) {
  return withFile(path, readAtRestSync);
}

export function storedAttachmentSize(path: string) {
  const info = withFile(path, atRestInfoSync);
  if (!info) throw missing();
  return info.size;
}

export async function openAttachment(path: string) {
  const before = attachmentStat(path);
  const handle = await open(path, flags);
  try {
    verify(before, await handle.stat());
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function digestFile(path: string): Promise<string> {
  const handle = await openAttachment(path);
  try {
    const file = await describeHandle(handle, path);
    const hash = createHash("sha256");
    if (file.size) {
      for await (const chunk of atRestStream(handle, file, 0, file.size - 1, false)) hash.update(chunk);
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}
