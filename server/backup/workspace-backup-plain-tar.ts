// Backups contain plain tar. The reader detects gzip and zstd by signature.
// Brotli requires a filename extension, so both tar readers get unnamed streams.
import { closeSync, openSync, readSync } from "node:fs";

/** Refuse a staged archive whose first bytes are gzip or zstd. Call before tar.list. */
export function refuseCompressedArchive(path: string): void {
  const fd = openSync(path, "r");
  const signature = Buffer.alloc(4);
  try { readSync(fd, signature, 0, 4, 0); } finally { closeSync(fd); }
  if ((signature[0] === 0x1f && signature[1] === 0x8b) || signature.equals(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]))) {
    throw new Error("Compressed payloads are not supported in this workspace backup version.");
  }
}
