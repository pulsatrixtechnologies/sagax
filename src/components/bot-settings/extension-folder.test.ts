// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { readExtension } from "./extension-folder";
import { setLocale } from "@/lib/i18n";

function folder(name: string, ...children: unknown[]) {
  return { name, isDirectory: true, createReader() {
    let batch = children;
    return { readEntries(done: (entries: unknown[]) => void) { const entries = batch; batch = []; done(entries); } };
  } } as unknown as FileSystemDirectoryEntry;
}

function file(name: string, content = "demo") {
  return { name, file: vi.fn((done: (file: File) => void) => done(new File([content], name))) };
}

it("rejects unsafe segments and excessive depth before opening files", async () => {
  const skill = file("SKILL.md");
  for (const name of ["..", ".", "a/b", "a\\b", "a\u202e", "x".repeat(513)]) {
    await expect(readExtension(folder("demo", folder(name, skill)))).rejects.toThrow();
  }
  let deep = folder("inner", skill);
  for (let i = 0; i < 17; i++) deep = folder("outer", deep);
  await expect(readExtension(deep)).rejects.toThrow();
  expect(skill.file).not.toHaveBeenCalled();
});

it("counts directories and ignored files against the traversal budget", async () => {
  const last = file("SKILL.md");
  const entry = file("unused");
  await expect(readExtension(folder("demo", folder("sub"), ...Array(50000).fill(entry), last))).rejects.toThrow();
  expect(entry.file).not.toHaveBeenCalled();
  expect(last.file).not.toHaveBeenCalled();
});

// Preserve the specific limit and the no-read assertion while keeping the review available.
it("stops reading at 200 documents and lists the remaining paths with a specific message", async () => {
  setLocale("en");
  const last = file("SKILL.md");
  const entries = Array.from({ length: 200 }, (_, i) => folder(String(i), file("SKILL.md")));
  const review = await readExtension(folder("demo", ...entries, last, file("later.txt")));
  expect(review.limitError).toMatch(/200/);
  expect(review.upload.files).toHaveLength(200);
  expect(review.skipped).toEqual(["SKILL.md", "later.txt"]);
  expect(last.file).not.toHaveBeenCalled();
});

it("bounds document, command and manifest bytes before reading content", async () => {
  for (const name of ["SKILL.md", "plugin.json", "outline.md"]) {
    const entry = file(name, "x".repeat(256 * 1024 + 1));
    await expect(readExtension(folder("demo", name === "outline.md" ? folder("commands", entry) : entry))).rejects.toThrow();
  }
});

it("counts command bytes toward the whole folder limit", async () => {
  const entry = file("outline.md", "x".repeat(256 * 1024));
  await expect(readExtension(folder("demo", folder("commands", ...Array(41).fill(entry))))).rejects.toThrow();
});

it("keeps untrusted metadata out of the heading", async () => {
  const review = await readExtension(folder("demo", file("plugin.json", JSON.stringify({
    name: "bad\u202etitle", version: "x".repeat(5000), author: "two\nlines",
  }))));
  expect(review.name).toBe("demo");
  expect(review.info).toEqual([]);
});
