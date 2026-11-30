// A read can hand back fewer bytes than asked: a fuse or network mount, a
// pipe, a read cut short by a signal. Parsed anyway, a ZIP header or a central
// directory built from a short read is wrong bytes, and the archive is refused
// or, worse, read as a file it is not (the class upstream OpenMausBot fixed in
// #7896). This file runs the reader against a `readSync` that never returns
// more than 7 bytes, so the tests fail the moment a slice is taken once.
import { mkdtempSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const readSync = ((...args: unknown[]) => {
    const [fd, buffer, offset, length, position] = args as [number, Buffer, number, number | undefined, number];
    const asked = typeof length === "number" ? Math.min(length, 7) : length;
    return (actual.readSync as (...rest: unknown[]) => number)(fd, buffer, offset, asked, position);
  }) as typeof actual.readSync;
  return { ...actual, readSync, default: { ...actual, readSync } };
});

const { ZipReader, ZipWriter } = await import("./zip.ts");

const LIMITS = { maxEntries: 64, maxTotalBytes: 16 * 1024 * 1024, maxEntryBytes: 4 * 1024 * 1024 };

/** One archive of `files`, deflated where that saves bytes, on disk. */
async function writeArchive(files: Record<string, string>): Promise<string> {
  const chunks: Buffer[] = [];
  const writer = new ZipWriter((chunk) => { chunks.push(chunk); });
  for (const [name, text] of Object.entries(files)) await writer.add(name, text);
  await writer.finish();
  const file = join(mkdtempSync(join(tmpdir(), "sagax-zip-short-")), "pack.zip");
  writeFileSync(file, Buffer.concat(chunks));
  return file;
}

describe("a reader that returns seven bytes at a time", () => {
  it("reads the whole central directory and every file in it", async () => {
    const long = "Ada wrote a long note.\n".repeat(400);
    const file = await writeArchive({
      "notes/one.md": long,
      "notes/two.md": "second note",
      "data.json": JSON.stringify({ ok: true, steps: [1, 2, 3] }),
    });
    const reader = ZipReader.open(file, LIMITS);
    try {
      expect([...reader.entries.keys()].sort()).toEqual(["data.json", "notes/one.md", "notes/two.md"]);
      expect(reader.text("notes/one.md")).toBe(long);
      expect(reader.text("notes/two.md")).toBe("second note");
      expect(reader.json("data.json")).toEqual({ ok: true, steps: [1, 2, 3] });
    } finally {
      reader.close();
    }
  });

  it("refuses an archive whose directory is really missing", async () => {
    const file = await writeArchive({ "notes/one.md": "x".repeat(5000) });
    truncateSync(file, readFileSync(file).length - 40);
    expect(() => ZipReader.open(file, LIMITS)).toThrow(/damaged|not a zip/i);
  });
});
