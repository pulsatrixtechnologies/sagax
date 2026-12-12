import { readFully } from "../zip.ts";

export const TAG_BYTES = 16;

export function readBackupMetadata(fd: number, size: number, magic: Buffer, headerBytes: number) {
  const header = Buffer.alloc(headerBytes);
  const tag = Buffer.alloc(TAG_BYTES);
  if (!readFully(fd, header, header.length, 0) || !header.subarray(0, magic.length).equals(magic) ||
    !readFully(fd, tag, tag.length, size - TAG_BYTES)) {
    throw new Error("This is not a supported encrypted workspace backup.");
  }
  return { header, tag };
}
